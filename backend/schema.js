'use strict'

const mongoose = require('mongoose')

// ─── LDR Sub-Document ─────────────────────────────────────────────────────────
const LDRSchema = new mongoose.Schema({
    topLeft: { type: Number, default: 0, min: 0, max: 4095 },
    topRight: { type: Number, default: 0, min: 0, max: 4095 },
    bottomLeft: { type: Number, default: 0, min: 0, max: 4095 },
    bottomRight: { type: Number, default: 0, min: 0, max: 4095 },
}, { _id: false })

// ─── Telemetry Schema ─────────────────────────────────────────────────────────
const TelemetrySchema = new mongoose.Schema({
    // Servo angles
    azimuth: { type: Number, required: true, min: 0, max: 180 },
    elevation: { type: Number, required: true, min: 0, max: 180 },

    // 4-quadrant LDR readings (12-bit ADC, 0–4095)
    ldr: { type: LDRSchema, default: () => ({}) },

    // Power metrics
    voltage: { type: Number, required: true, min: 0 },   // Volts
    current: { type: Number, required: true, min: 0 },   // milliAmps
    power: { type: Number, default: 0 },             // milliWatts (V * I)

    // System state
    mode: {
        type: String,
        enum: ['auto', 'manual', 'ai'],
        default: 'auto',
    },

    // Primary time-series key — stored as top-level for efficient range queries
    timestamp: { type: Date, required: true, default: Date.now },

}, {
    // Timestamp index for fast range queries
    timeseries: undefined,  // Use manual index for broader MongoDB version compat
    versionKey: false,
})

// ─── Indexes ─────────────────────────────────────────────────────────────────
// Compound index: timestamp DESC is the primary query pattern
TelemetrySchema.index({ timestamp: -1 })

// Partial index for mode-based queries
TelemetrySchema.index({ mode: 1, timestamp: -1 })

// TTL index: auto-expire raw data after 90 days (adjust as needed)
TelemetrySchema.index({ timestamp: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 90 })

// ─── Virtual: ldrAverage ─────────────────────────────────────────────────────
TelemetrySchema.virtual('ldrAverage').get(function () {
    const { topLeft, topRight, bottomLeft, bottomRight } = this.ldr
    return (topLeft + topRight + bottomLeft + bottomRight) / 4
})

// ─── Pre-save Hook: Auto-calc power ──────────────────────────────────────────
TelemetrySchema.pre('save', function (next) {
    this.power = this.voltage * this.current
    next()
})

// ─── Static: aggregate energy for a period ───────────────────────────────────
TelemetrySchema.statics.energyForPeriod = async function (start, end) {
    const result = await this.aggregate([
        { $match: { timestamp: { $gte: start, $lte: end } } },
        {
            $group: {
                _id: null,
                totalPower: { $sum: '$power' },
                avgPower: { $avg: '$power' },
                maxPower: { $max: '$power' },
                count: { $sum: 1 },
            }
        },
    ])
    return result[0] || { totalPower: 0, avgPower: 0, maxPower: 0, count: 0 }
}

// ─── Static: downsample for charting ─────────────────────────────────────────
TelemetrySchema.statics.downsampled = async function (start, end, points = 200) {
    const bucketSizeMs = (end - start) / points
    const result = await this.aggregate([
        { $match: { timestamp: { $gte: start, $lte: end } } },
        {
            $group: {
                _id: {
                    $toLong: {
                        $subtract: [
                            '$timestamp',
                            { $mod: [{ $toLong: '$timestamp' }, bucketSizeMs] }
                        ]
                    }
                },
                avgPower: { $avg: '$power' },
                avgVoltage: { $avg: '$voltage' },
                avgCurrent: { $avg: '$current' },
                avgAzimuth: { $avg: '$azimuth' },
                avgElevation: { $avg: '$elevation' },
                avgLdrTL: { $avg: '$ldr.topLeft' },
                avgLdrTR: { $avg: '$ldr.topRight' },
                avgLdrBL: { $avg: '$ldr.bottomLeft' },
                avgLdrBR: { $avg: '$ldr.bottomRight' },
                count: { $sum: 1 },
            }
        },
        { $sort: { _id: 1 } },
        {
            $project: {
                _id: 0,
                timestamp: { $toDate: '$_id' },
                power: { $round: ['$avgPower', 2] },
                voltage: { $round: ['$avgVoltage', 2] },
                current: { $round: ['$avgCurrent', 2] },
                azimuth: { $round: ['$avgAzimuth', 1] },
                elevation: { $round: ['$avgElevation', 1] },
                ldr: {
                    topLeft: { $round: ['$avgLdrTL', 0] },
                    topRight: { $round: ['$avgLdrTR', 0] },
                    bottomLeft: { $round: ['$avgLdrBL', 0] },
                    bottomRight: { $round: ['$avgLdrBR', 0] },
                },
                count: 1,
            }
        }
    ])
    return result
}

const Telemetry = mongoose.model('Telemetry', TelemetrySchema)
module.exports = Telemetry
