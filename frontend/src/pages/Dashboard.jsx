import React, { useState, useEffect, useRef } from 'react'
import { useSocket } from '../context/SocketContext'
import axios from 'axios'
import {
    Sun, Wifi, WifiOff, Cpu, Zap, Activity,
    ChevronRight, RefreshCw, Thermometer
} from 'lucide-react'
import {
    LineChart, Line, XAxis, YAxis, CartesianGrid,
    Tooltip, ResponsiveContainer, AreaChart, Area
} from 'recharts'
import { format } from 'date-fns'

// ── Circular SVG Gauge ─────────────────────────────────────────────────────────
function AngleGauge({ label, value, min = 0, max = 180, color = '#fdb022', icon: Icon }) {
    const radius = 54
    const circumference = 2 * Math.PI * radius
    const pct = Math.max(0, Math.min(1, (value - min) / (max - min)))
    const dash = pct * circumference * 0.75
    const gap = circumference - dash
    const rotation = -225

    return (
        <div className="flex flex-col items-center gap-2">
            <div className="relative w-36 h-36">
                <svg viewBox="0 0 140 140" className="w-full h-full -rotate-90" style={{ transform: `rotate(${rotation}deg)` }}>
                    {/* Track */}
                    <circle
                        cx="70" cy="70" r={radius}
                        fill="none"
                        stroke="rgba(255,255,255,0.05)"
                        strokeWidth="10"
                        strokeDasharray={`${circumference * 0.75} ${circumference * 0.25}`}
                        strokeLinecap="round"
                    />
                    {/* Fill */}
                    <circle
                        cx="70" cy="70" r={radius}
                        fill="none"
                        stroke={color}
                        strokeWidth="10"
                        strokeDasharray={`${dash} ${gap + circumference * 0.25}`}
                        strokeLinecap="round"
                        className="gauge-arc"
                        style={{ filter: `drop-shadow(0 0 6px ${color}80)` }}
                    />
                </svg>
                {/* Center */}
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                    {Icon && <Icon className="w-4 h-4 mb-1" style={{ color }} />}
                    <span className="text-2xl font-bold text-white font-mono">{Math.round(value)}°</span>
                </div>
            </div>
            <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">{label}</span>
        </div>
    )
}

// ── LDR Heat-Map Grid ──────────────────────────────────────────────────────────
function LDRGrid({ ldr }) {
    const cells = [
        { key: 'topLeft', label: 'TL', val: ldr.topLeft || 0 },
        { key: 'topRight', label: 'TR', val: ldr.topRight || 0 },
        { key: 'bottomLeft', label: 'BL', val: ldr.bottomLeft || 0 },
        { key: 'bottomRight', label: 'BR', val: ldr.bottomRight || 0 },
    ]

    const toColor = (v) => {
        // 0-4095 ADC range → deep blue → orange → white
        const t = Math.max(0, Math.min(1, v / 4095))
        if (t < 0.33) {
            const p = t / 0.33
            return `rgba(30, 64, 175, ${0.3 + p * 0.4})`
        } else if (t < 0.66) {
            const p = (t - 0.33) / 0.33
            return `rgba(${Math.round(30 + p * 220)}, ${Math.round(64 + p * 100)}, 30, ${0.6 + p * 0.2})`
        } else {
            const p = (t - 0.66) / 0.34
            return `rgba(253, ${Math.round(176 + p * 50)}, ${Math.round(34 + p * 100)}, ${0.75 + p * 0.25})`
        }
    }

    const max = Math.max(...cells.map(c => c.val), 1)
    const dominant = cells.reduce((a, b) => a.val > b.val ? a : b).key

    return (
        <div className="flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-2">
                {cells.map(({ key, label, val }) => (
                    <div
                        key={key}
                        className="ldr-cell relative rounded-xl flex flex-col items-center justify-center h-20 border transition-all duration-500"
                        style={{
                            background: toColor(val),
                            borderColor: dominant === key ? '#fdb022' : 'rgba(255,255,255,0.06)',
                            boxShadow: dominant === key ? '0 0 16px rgba(253,176,34,0.4)' : 'none'
                        }}
                    >
                        <span className="text-xs font-bold text-white/70 uppercase tracking-widest">{label}</span>
                        <span className="text-lg font-bold text-white font-mono">{val}</span>
                        <div
                            className="absolute bottom-1.5 left-1/2 -translate-x-1/2 h-1 w-8 rounded-full"
                            style={{ background: `rgba(255,255,255,${val / max * 0.6})`, transition: 'width 0.5s' }}
                        />
                    </div>
                ))}
            </div>
            <div className="flex items-center gap-2 px-1">
                <div className="h-2 flex-1 rounded-full" style={{
                    background: 'linear-gradient(to right, #1e40af33, #f79009, #fdb022, #fff)'
                }} />
                <span className="text-xs text-slate-500 w-6 text-right font-mono">4k</span>
            </div>
        </div>
    )
}

// ── Power Stat Card ────────────────────────────────────────────────────────────
function StatCard({ label, value, unit, icon: Icon, color, change }) {
    return (
        <div className="panel flex items-center gap-4">
            <div
                className="w-12 h-12 rounded-xl flex items-center justify-center flex-shrink-0"
                style={{ background: `${color}20`, border: `1px solid ${color}40` }}
            >
                <Icon className="w-5 h-5" style={{ color }} />
            </div>
            <div className="min-w-0">
                <p className="stat-label">{label}</p>
                <p className="stat-value text-2xl">
                    {typeof value === 'number' ? value.toFixed(value < 10 ? 2 : 1) : value}
                    <span className="text-sm font-normal text-slate-400 ml-1">{unit}</span>
                </p>
                {change !== undefined && (
                    <p className={`text-xs mt-0.5 ${change >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                        {change >= 0 ? '▲' : '▼'} {Math.abs(change).toFixed(1)}% vs prev
                    </p>
                )}
            </div>
        </div>
    )
}

// ── Mode Toggle ────────────────────────────────────────────────────────────────
function ModeToggle({ mode, onModeChange, servoX, servoY, onServoChange }) {
    const modes = [
        { id: 'auto', label: '⚡ Auto' },
        { id: 'manual', label: '🕹 Manual' },
        { id: 'ai', label: '🤖 AI Mode' },
    ]

    return (
        <div className="panel flex flex-col gap-4">
            <p className="panel-title">Tracking Mode</p>

            {/* Mode selector */}
            <div className="flex gap-1.5 bg-night-900/60 rounded-xl p-1">
                {modes.map(m => (
                    <button
                        key={m.id}
                        onClick={() => onModeChange(m.id)}
                        className={`mode-btn ${mode === m.id ? 'selected' : ''}`}
                    >
                        {m.label}
                    </button>
                ))}
            </div>

            {/* Mode description */}
            {mode === 'auto' && (
                <p className="text-xs text-slate-400 bg-night-900/40 rounded-lg p-3">
                    🔄 LDR sensors actively track peak light intensity. Servo moves when delta exceeds deadzone threshold.
                </p>
            )}

            {mode === 'ai' && (
                <p className="text-xs text-slate-400 bg-night-900/40 rounded-lg p-3">
                    🧠 ML model predicts optimal angles using time-of-day, seasonal data, and location. Best for cloudy conditions.
                </p>
            )}

            {/* Manual sliders */}
            {mode === 'manual' && (
                <div className="space-y-4">
                    <div>
                        <div className="flex justify-between text-xs mb-2">
                            <span className="text-slate-400">Azimuth (X)</span>
                            <span className="text-solar-400 font-mono font-bold">{servoX}°</span>
                        </div>
                        <input
                            id="azimuth-slider"
                            type="range" min="0" max="180" step="1"
                            value={servoX}
                            onChange={e => onServoChange('x', Number(e.target.value))}
                            className="w-full accent-solar-400"
                        />
                    </div>
                    <div>
                        <div className="flex justify-between text-xs mb-2">
                            <span className="text-slate-400">Elevation (Y)</span>
                            <span className="text-solar-400 font-mono font-bold">{servoY}°</span>
                        </div>
                        <input
                            id="elevation-slider"
                            type="range" min="0" max="180" step="1"
                            value={servoY}
                            onChange={e => onServoChange('y', Number(e.target.value))}
                            className="w-full accent-solar-400"
                        />
                    </div>
                </div>
            )}
        </div>
    )
}

// ── Live Power Chart ───────────────────────────────────────────────────────────
function LivePowerChart({ data }) {
    const CustomTooltip = ({ active, payload, label }) => {
        if (active && payload?.length) {
            return (
                <div className="bg-night-800 border border-night-600 rounded-xl px-3 py-2 text-xs shadow-xl">
                    <p className="text-slate-400 mb-1">{label}</p>
                    <p className="text-solar-400 font-bold">{payload[0]?.value?.toFixed(2)} mW</p>
                </div>
            )
        }
        return null
    }

    return (
        <ResponsiveContainer width="100%" height={160}>
            <AreaChart data={data} margin={{ top: 5, right: 5, left: -20, bottom: 0 }}>
                <defs>
                    <linearGradient id="powerGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#fdb022" stopOpacity={0.3} />
                        <stop offset="95%" stopColor="#fdb022" stopOpacity={0} />
                    </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.04)" />
                <XAxis dataKey="time" tick={{ fill: '#64748b', fontSize: 10 }} tickLine={false} axisLine={false} />
                <YAxis tick={{ fill: '#64748b', fontSize: 10 }} tickLine={false} axisLine={false} />
                <Tooltip content={<CustomTooltip />} />
                <Area
                    type="monotone"
                    dataKey="power"
                    stroke="#fdb022"
                    strokeWidth={2}
                    fill="url(#powerGrad)"
                    dot={false}
                    activeDot={{ r: 4, fill: '#fdb022' }}
                />
            </AreaChart>
        </ResponsiveContainer>
    )
}

// ── Main Dashboard ─────────────────────────────────────────────────────────────
const MAX_HISTORY = 60

export default function Dashboard() {
    const { connected, telemetry, emit } = useSocket()
    const [mode, setMode] = useState('auto')
    const [servoX, setServoX] = useState(90)
    const [servoY, setServoY] = useState(90)
    const [history, setHistory] = useState([])
    const [aiPrediction, setAiPrediction] = useState(null)
    const debounceRef = useRef(null)

    // Accumulate live power history
    useEffect(() => {
        setHistory(prev => {
            const entry = {
                time: format(new Date(telemetry.timestamp), 'HH:mm:ss'),
                power: parseFloat((telemetry.power || 0).toFixed(2)),
                voltage: parseFloat((telemetry.voltage || 0).toFixed(2)),
                current: parseFloat((telemetry.current || 0).toFixed(2)),
            }
            const next = [...prev, entry]
            return next.length > MAX_HISTORY ? next.slice(-MAX_HISTORY) : next
        })
    }, [telemetry])

    // Debounced manual servo emit
    const handleServoChange = (axis, val) => {
        if (axis === 'x') setServoX(val)
        else setServoY(val)

        clearTimeout(debounceRef.current)
        debounceRef.current = setTimeout(() => {
            emit('manual_control', {
                servoX: axis === 'x' ? val : servoX,
                servoY: axis === 'y' ? val : servoY,
            })
        }, 100)
    }

    const handleModeChange = async (newMode) => {
        setMode(newMode)
        emit('set_mode', { mode: newMode })

        if (newMode === 'ai') {
            try {
                const res = await axios.post('/api/v1/predict', {
                    ldrAvg: (telemetry.ldr.topLeft + telemetry.ldr.topRight +
                        telemetry.ldr.bottomLeft + telemetry.ldr.bottomRight) / 4,
                    timeOfDay: new Date().getHours() + new Date().getMinutes() / 60,
                    lat: 12.97,
                    lon: 77.59,
                })
                setAiPrediction(res.data)
            } catch (e) {
                console.warn('[AI] Predict failed:', e.message)
            }
        }
    }

    const prevPower = history.length > 5
        ? history[history.length - 6]?.power
        : null
    const powerChange = prevPower
        ? ((telemetry.power - prevPower) / (prevPower || 1)) * 100
        : undefined

    return (
        <div className="p-6 space-y-6 min-h-full">
            {/* Header */}
            <div className="flex items-center justify-between">
                <div>
                    <h2 className="text-2xl font-bold text-white flex items-center gap-2">
                        <Activity className="w-6 h-6 text-solar-400" />
                        Realtime Monitor
                    </h2>
                    <p className="text-sm text-slate-500 mt-0.5">
                        Live telemetry from ESP32 solar tracker
                    </p>
                </div>
                <div className="flex items-center gap-3">
                    {connected ? (
                        <span className="badge-online">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 ping-slow" />
                            ESP32 Online
                        </span>
                    ) : (
                        <span className="badge-offline">
                            <span className="w-1.5 h-1.5 rounded-full bg-red-400" />
                            Disconnected
                        </span>
                    )}
                    <span className="text-xs text-slate-500 font-mono">
                        {format(new Date(telemetry.timestamp), 'HH:mm:ss')}
                    </span>
                </div>
            </div>

            {/* Servo Gauges */}
            <div className="panel">
                <p className="panel-title">Servo Positions</p>
                <div className="flex items-center justify-around py-2">
                    <AngleGauge
                        label="Azimuth (X)"
                        value={telemetry.azimuth}
                        color="#fdb022"
                        icon={Sun}
                    />
                    <div className="flex flex-col items-center text-slate-600">
                        <div className="w-px h-16 bg-night-600" />
                        <Cpu className="w-5 h-5 text-night-600 my-2" />
                        <div className="w-px h-16 bg-night-600" />
                    </div>
                    <AngleGauge
                        label="Elevation (Y)"
                        value={telemetry.elevation}
                        color="#38bdf8"
                        icon={Thermometer}
                    />
                </div>

                {/* Ai prediction banner */}
                {mode === 'ai' && aiPrediction && (
                    <div className="mt-4 flex items-center gap-2 bg-purple-900/30 border border-purple-700/40 rounded-xl px-4 py-3 text-xs text-purple-300">
                        <RefreshCw className="w-3.5 h-3.5 flex-shrink-0" />
                        AI predicts: X={aiPrediction.servoX?.toFixed(1)}° / Y={aiPrediction.servoY?.toFixed(1)}°
                        &nbsp;· confidence {((aiPrediction.confidence || 0.85) * 100).toFixed(0)}%
                    </div>
                )}
            </div>

            {/* LDR + Power */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* LDR Grid */}
                <div className="panel">
                    <p className="panel-title">4-Quadrant LDR Sensors</p>
                    <LDRGrid ldr={telemetry.ldr} />
                </div>

                {/* Mode Control */}
                <ModeToggle
                    mode={mode}
                    onModeChange={handleModeChange}
                    servoX={servoX}
                    servoY={servoY}
                    onServoChange={handleServoChange}
                />
            </div>

            {/* Power Metrics */}
            <div className="grid grid-cols-3 gap-4">
                <StatCard
                    label="Voltage"
                    value={telemetry.voltage}
                    unit="V"
                    icon={Zap}
                    color="#fdb022"
                    change={powerChange}
                />
                <StatCard
                    label="Current"
                    value={telemetry.current}
                    unit="mA"
                    icon={Activity}
                    color="#38bdf8"
                />
                <StatCard
                    label="Power Output"
                    value={telemetry.power}
                    unit="mW"
                    icon={Sun}
                    color="#34d399"
                    change={powerChange}
                />
            </div>

            {/* Live Power Chart */}
            <div className="panel">
                <div className="flex items-center justify-between mb-4">
                    <p className="panel-title mb-0">Live Power Output</p>
                    <span className="text-xs text-slate-500 font-mono">Last {history.length} samples</span>
                </div>
                <LivePowerChart data={history} />
            </div>
        </div>
    )
}
