'use strict'

require('dotenv').config()
const express = require('express')
const http = require('http')
const { Server } = require('socket.io')
const mongoose = require('mongoose')
const cors = require('cors')
const axios = require('axios')
const Telemetry = require('./schema')

// ─── Configuration ────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 5000
const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/solar_tracker'
const ML_URL = process.env.ML_URL || 'http://127.0.0.1:8000'

// ─── App Setup ────────────────────────────────────────────────────────────────
const app = express()
const server = http.createServer(app)
const io = new Server(server, {
    cors: { origin: '*', methods: ['GET', 'POST'] }
})

app.use(cors())
app.use(express.json())

// ─── MongoDB ──────────────────────────────────────────────────────────────────
mongoose.connect(MONGO_URI)
    .then(() => console.log('[DB] MongoDB connected →', MONGO_URI))
    .catch(err => console.error('[DB] Connection error:', err))

// ─── In-Memory State ─────────────────────────────────────────────────────────
let currentMode = 'auto'
let manualServos = { servoX: 90, servoY: 90 }
let lastTelemetry = null

// ─── Socket.io ────────────────────────────────────────────────────────────────
io.on('connection', (socket) => {
    console.log('[WS] Client connected →', socket.id)

    // Send cached telemetry on connect
    if (lastTelemetry) socket.emit('telemetry', lastTelemetry)

    // ESP32 data in (via WebSocket in production)
    socket.on('esp32_data', async (data) => {
        const enriched = enrichTelemetry(data)
        lastTelemetry = enriched
        io.emit('telemetry', enriched)          // broadcast to all web clients
        await saveTelemetry(enriched)           // persist to MongoDB
    })

    // Web client → set mode
    socket.on('set_mode', ({ mode }) => {
        currentMode = mode
        console.log('[WS] Mode →', mode)
        io.emit('mode_change', { mode })
    })

    // Web client → manual servo control
    socket.on('manual_control', ({ servoX, servoY }) => {
        if (currentMode === 'manual') {
            manualServos = { servoX, servoY }
            io.emit('servo_command', { servoX, servoY }) // forward to ESP32
        }
    })

    socket.on('disconnect', () => {
        console.log('[WS] Client disconnected →', socket.id)
    })
})

// ─── Helpers ─────────────────────────────────────────────────────────────────
function enrichTelemetry(raw) {
    const power = (raw.voltage || 0) * (raw.current || 0)
    return {
        ...raw,
        power,
        timestamp: raw.timestamp || new Date().toISOString(),
    }
}

async function saveTelemetry(data) {
    try {
        await Telemetry.create({
            azimuth: data.azimuth,
            elevation: data.elevation,
            ldr: data.ldr,
            voltage: data.voltage,
            current: data.current,
            power: data.power,
            mode: data.mode || currentMode,
            timestamp: new Date(data.timestamp),
        })
    } catch (e) {
        console.error('[DB] Save error:', e.message)
    }
}

// ─── REST API ────────────────────────────────────────────────────────────────

// GET /api/v1/telemetry?start=ISO&end=ISO&limit=500
app.get('/api/v1/telemetry', async (req, res) => {
    try {
        const { start, end, limit = 500 } = req.query
        const filter = {}
        if (start || end) {
            filter.timestamp = {}
            if (start) filter.timestamp.$gte = new Date(start)
            if (end) filter.timestamp.$lte = new Date(end)
        }
        const docs = await Telemetry
            .find(filter)
            .sort({ timestamp: 1 })
            .limit(Number(limit))
            .lean()
        res.json(docs)
    } catch (e) {
        res.status(500).json({ error: e.message })
    }
})

// GET /api/v1/stats?start=ISO&end=ISO
app.get('/api/v1/stats', async (req, res) => {
    try {
        const { start, end } = req.query
        const match = {}
        if (start || end) {
            match.timestamp = {}
            if (start) match.timestamp.$gte = new Date(start)
            if (end) match.timestamp.$lte = new Date(end)
        }

        const agg = await Telemetry.aggregate([
            { $match: match },
            {
                $group: {
                    _id: null,
                    totalPower: { $sum: '$power' },
                    avgPower: { $avg: '$power' },
                    maxPower: { $max: '$power' },
                    count: { $sum: 1 },
                    firstTs: { $min: '$timestamp' },
                    lastTs: { $max: '$timestamp' },
                }
            }
        ])

        if (!agg.length) return res.json({ totalEnergy: 0, avgPower: 0, peakPower: 0, uptime: 100 })

        const { totalPower, avgPower, maxPower, count, firstTs, lastTs } = agg[0]
        // Estimate energy: assume 1 reading/sec, convert mW·s → mWh → Wh
        const durationH = (new Date(lastTs) - new Date(firstTs)) / 3600000
        const totalEnergy = durationH > 0 ? (avgPower * durationH / 1000).toFixed(3) : '0.000'

        res.json({
            totalEnergy,
            avgPower: avgPower.toFixed(1),
            peakPower: maxPower.toFixed(1),
            uptime: '—',
            count,
        })
    } catch (e) {
        res.status(500).json({ error: e.message })
    }
})

// GET /api/v1/logs?start=ISO&end=ISO
app.get('/api/v1/logs', async (req, res) => {
    // In production, query a separate Log collection
    res.json([])
})

// POST /api/v1/control  { mode, servoX, servoY }
app.post('/api/v1/control', (req, res) => {
    const { mode, servoX, servoY } = req.body
    if (mode) currentMode = mode
    if (servoX !== undefined && servoY !== undefined) {
        manualServos = { servoX, servoY }
        io.emit('servo_command', { servoX, servoY })
    }
    io.emit('mode_change', { mode: currentMode })
    res.json({ ok: true, mode: currentMode, servoX, servoY })
})

// POST /api/v1/predict — proxy to FastAPI ML service
app.post('/api/v1/predict', async (req, res) => {
    try {
        const { data } = await axios.post(`${ML_URL}/predict`, req.body, { timeout: 5000 })
        res.json(data)
    } catch (err) {
        // Fallback heuristic
        const { timeOfDay = 12, lat = 12 } = req.body
        const hour = Number(timeOfDay)
        const declination = (req.body.seasonalAngle || 0) * (Math.PI / 180)
        const latRad = lat * (Math.PI / 180)
        const hourAngle = (hour - 12) * 15 * (Math.PI / 180)
        const elevation = Math.asin(
            Math.sin(latRad) * Math.sin(declination) +
            Math.cos(latRad) * Math.cos(declination) * Math.cos(hourAngle)
        ) * (180 / Math.PI)
        const azimuth = ((hour - 6) / 12) * 180

        res.json({
            servoX: Math.max(0, Math.min(180, azimuth)),
            servoY: Math.max(0, Math.min(90, elevation)),
            confidence: 0.6,
            method: 'fallback_solar_position',
            message: 'ML service unavailable. Computed from solar position equations.',
        })
    }
})

// ─── ESP32 HTTP fallback (if not using WS) ────────────────────────────────────
// POST /api/v1/esp32/data  { azimuth, elevation, ldr:{...}, voltage, current }
app.post('/api/v1/esp32/data', async (req, res) => {
    const enriched = enrichTelemetry(req.body)
    lastTelemetry = enriched
    io.emit('telemetry', enriched)
    await saveTelemetry(enriched)

    // Respond with current command for ESP32 to apply
    const command = currentMode === 'manual'
        ? { mode: 'manual', ...manualServos }
        : { mode: currentMode }

    res.json({ ok: true, command })
})

// ─── Health ───────────────────────────────────────────────────────────────────
app.get('/health', (_, res) => res.json({ status: 'ok', mode: currentMode }))

// ─── Start ────────────────────────────────────────────────────────────────────
server.listen(PORT, () => {
    console.log(`[Server] Listening on http://localhost:${PORT}`)
})

module.exports = { app, server, io }
