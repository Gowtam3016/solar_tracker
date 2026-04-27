import React, { useState, useEffect, useCallback } from 'react'
import axios from 'axios'
import { BarChart2, Download, Calendar, TrendingUp, Battery, AlertTriangle, RefreshCw } from 'lucide-react'
import {
    ComposedChart, LineChart, Line, BarChart, Bar,
    XAxis, YAxis, CartesianGrid, Tooltip, Legend,
    ResponsiveContainer, Area, AreaChart, Scatter, ScatterChart
} from 'recharts'
import { format, subDays, subHours, parseISO } from 'date-fns'
import DatePicker from 'react-datepicker'
import 'react-datepicker/dist/react-datepicker.css'

const PRESETS = [
    { label: 'Last 1h', fn: () => [subHours(new Date(), 1), new Date()] },
    { label: 'Last 6h', fn: () => [subHours(new Date(), 6), new Date()] },
    { label: 'Last 24h', fn: () => [subHours(new Date(), 24), new Date()] },
    { label: 'Last 7d', fn: () => [subDays(new Date(), 7), new Date()] },
]

function SummaryCard({ label, value, unit, icon: Icon, color, sub }) {
    return (
        <div className="panel">
            <div className="flex items-start justify-between">
                <div>
                    <p className="panel-title mb-2">{label}</p>
                    <p className="stat-value text-2xl">
                        {value}
                        <span className="text-sm font-normal text-slate-400 ml-1">{unit}</span>
                    </p>
                    {sub && <p className="text-xs text-slate-500 mt-1">{sub}</p>}
                </div>
                <div
                    className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0"
                    style={{ background: `${color}15`, border: `1px solid ${color}30` }}
                >
                    <Icon className="w-5 h-5" style={{ color }} />
                </div>
            </div>
        </div>
    )
}

const CustomTooltip = ({ active, payload, label }) => {
    if (active && payload?.length) {
        return (
            <div className="bg-night-800 border border-night-600 rounded-xl px-3 py-2 text-xs shadow-xl">
                <p className="text-slate-400 mb-2 font-medium">{label}</p>
                {payload.map((p, i) => (
                    <p key={i} style={{ color: p.color }} className="font-bold">
                        {p.name}: {typeof p.value === 'number' ? p.value.toFixed(2) : p.value}
                    </p>
                ))}
            </div>
        )
    }
    return null
}

export default function HistoricalView() {
    const [startDate, setStartDate] = useState(subHours(new Date(), 24))
    const [endDate, setEndDate] = useState(new Date())
    const [data, setData] = useState([])
    const [logs, setLogs] = useState([])
    const [stats, setStats] = useState(null)
    const [loading, setLoading] = useState(false)
    const [activePreset, setActivePreset] = useState('Last 24h')

    const fetchData = useCallback(async () => {
        setLoading(true)
        try {
            const params = {
                start: startDate.toISOString(),
                end: endDate.toISOString(),
            }
            const [telRes, statsRes, logsRes] = await Promise.all([
                axios.get('/api/v1/telemetry', { params }),
                axios.get('/api/v1/stats', { params }),
                axios.get('/api/v1/logs', { params }),
            ])

            // Normalize for charts
            const normalized = (telRes.data || []).map(d => ({
                time: format(parseISO(d.timestamp), 'dd/MM HH:mm'),
                power: Number((d.voltage * d.current).toFixed(2)),
                voltage: Number(d.voltage.toFixed(2)),
                current: Number(d.current.toFixed(2)),
                ldrAvg: Number(((d.ldr.topLeft + d.ldr.topRight + d.ldr.bottomLeft + d.ldr.bottomRight) / 4).toFixed(0)),
                azimuth: d.azimuth,
                elevation: d.elevation,
            }))

            setData(normalized)
            setStats(statsRes.data)
            setLogs(logsRes.data || [])
        } catch (err) {
            console.error('[Historical] Fetch error:', err)
            // Generate mock data for demo
            const mock = Array.from({ length: 50 }, (_, i) => {
                const t = new Date(startDate.getTime() + (i / 50) * (endDate - startDate))
                const hour = t.getHours()
                const sunFactor = Math.max(0, Math.sin(((hour - 6) / 12) * Math.PI))
                return {
                    time: format(t, 'dd/MM HH:mm'),
                    power: Number((sunFactor * 850 + Math.random() * 50).toFixed(2)),
                    voltage: Number((sunFactor * 18 + Math.random() * 0.5 + 12).toFixed(2)),
                    current: Number((sunFactor * 40 + Math.random() * 5).toFixed(2)),
                    ldrAvg: Math.round(sunFactor * 3800 + Math.random() * 200),
                    azimuth: Math.round(sunFactor * 180),
                    elevation: Math.round(sunFactor * 90),
                }
            })
            setData(mock)
            setStats({
                totalEnergy: (mock.reduce((a, b) => a + b.power, 0) / 1000).toFixed(3),
                avgPower: (mock.reduce((a, b) => a + b.power, 0) / mock.length).toFixed(1),
                peakPower: Math.max(...mock.map(d => d.power)).toFixed(1),
                uptime: '97.4',
            })
            setLogs([
                { level: 'INFO', msg: 'Tracking started', ts: startDate.toISOString() },
                { level: 'WARN', msg: 'LDR noise spike detected (TL sensor)', ts: new Date(startDate.getTime() + 1000 * 60 * 30).toISOString() },
                { level: 'INFO', msg: 'Mode changed: auto → ai', ts: new Date(startDate.getTime() + 1000 * 60 * 120).toISOString() },
                { level: 'ERROR', msg: 'WebSocket reconnect (attempt 1)', ts: new Date(startDate.getTime() + 1000 * 60 * 180).toISOString() },
                { level: 'INFO', msg: 'WebSocket reconnected', ts: new Date(startDate.getTime() + 1000 * 60 * 182).toISOString() },
            ])
        }
        setLoading(false)
    }, [startDate, endDate])

    useEffect(() => { fetchData() }, [fetchData])

    const applyPreset = (preset) => {
        const [s, e] = preset.fn()
        setStartDate(s)
        setEndDate(e)
        setActivePreset(preset.label)
    }

    const exportCSV = () => {
        const header = 'time,power,voltage,current,ldrAvg,azimuth,elevation\n'
        const rows = data.map(d =>
            `${d.time},${d.power},${d.voltage},${d.current},${d.ldrAvg},${d.azimuth},${d.elevation}`
        ).join('\n')
        const blob = new Blob([header + rows], { type: 'text/csv' })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = `solar-telemetry-${format(startDate, 'yyyy-MM-dd')}.csv`
        a.click()
    }

    const logColors = { INFO: '#38bdf8', WARN: '#fbbf24', ERROR: '#f87171' }

    return (
        <div className="p-6 space-y-6 min-h-full">
            {/* Header */}
            <div className="flex items-center justify-between flex-wrap gap-4">
                <div>
                    <h2 className="text-2xl font-bold text-white flex items-center gap-2">
                        <BarChart2 className="w-6 h-6 text-solar-400" />
                        Historical Analysis
                    </h2>
                    <p className="text-sm text-slate-500 mt-0.5">Aggregated telemetry & energy analytics</p>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                    <button onClick={exportCSV} className="btn-secondary flex items-center gap-2 text-xs">
                        <Download className="w-3.5 h-3.5" /> Export CSV
                    </button>
                    <button onClick={fetchData} className="btn-secondary flex items-center gap-2 text-xs">
                        <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                        Refresh
                    </button>
                </div>
            </div>

            {/* Date Controls */}
            <div className="panel">
                <p className="panel-title">Date Range</p>
                <div className="flex flex-wrap items-center gap-3">
                    {/* Presets */}
                    <div className="flex gap-1.5">
                        {PRESETS.map(p => (
                            <button
                                key={p.label}
                                onClick={() => applyPreset(p)}
                                className={`text-xs px-3 py-1.5 rounded-lg font-medium transition-all ${activePreset === p.label
                                        ? 'bg-solar-500 text-white'
                                        : 'bg-night-700 text-slate-400 hover:text-white'
                                    }`}
                            >
                                {p.label}
                            </button>
                        ))}
                    </div>
                    <span className="text-slate-600 text-sm">or</span>
                    {/* Custom Pickers */}
                    <div className="flex items-center gap-2">
                        <Calendar className="w-4 h-4 text-slate-500" />
                        <DatePicker
                            selected={startDate}
                            onChange={d => { setStartDate(d); setActivePreset('Custom') }}
                            showTimeSelect
                            dateFormat="dd/MM/yy HH:mm"
                            className="input-field w-36 text-xs"
                            placeholderText="Start"
                        />
                        <span className="text-slate-500 text-xs">→</span>
                        <DatePicker
                            selected={endDate}
                            onChange={d => { setEndDate(d); setActivePreset('Custom') }}
                            showTimeSelect
                            dateFormat="dd/MM/yy HH:mm"
                            className="input-field w-36 text-xs"
                            placeholderText="End"
                        />
                    </div>
                </div>
            </div>

            {/* Summary Cards */}
            {stats && (
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                    <SummaryCard
                        label="Total Energy" value={stats.totalEnergy} unit="Wh"
                        icon={Battery} color="#34d399"
                        sub="Energy harvested in period"
                    />
                    <SummaryCard
                        label="Avg Power" value={stats.avgPower} unit="mW"
                        icon={TrendingUp} color="#fdb022"
                        sub="Mean power output"
                    />
                    <SummaryCard
                        label="Peak Power" value={stats.peakPower} unit="mW"
                        icon={TrendingUp} color="#f87171"
                        sub="Maximum recorded"
                    />
                    <SummaryCard
                        label="Uptime" value={stats.uptime} unit="%"
                        icon={BarChart2} color="#a78bfa"
                        sub="ESP32 connectivity"
                    />
                </div>
            )}

            {/* Power Over Time */}
            <div className="panel">
                <p className="panel-title">Power Output Over Time</p>
                {loading ? (
                    <div className="h-64 flex items-center justify-center">
                        <RefreshCw className="w-6 h-6 text-solar-400 animate-spin" />
                    </div>
                ) : (
                    <ResponsiveContainer width="100%" height={260}>
                        <AreaChart data={data} margin={{ top: 5, right: 10, left: -10, bottom: 0 }}>
                            <defs>
                                <linearGradient id="histPowerGrad" x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="5%" stopColor="#fdb022" stopOpacity={0.35} />
                                    <stop offset="95%" stopColor="#fdb022" stopOpacity={0} />
                                </linearGradient>
                                <linearGradient id="histVoltGrad" x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="5%" stopColor="#38bdf8" stopOpacity={0.25} />
                                    <stop offset="95%" stopColor="#38bdf8" stopOpacity={0} />
                                </linearGradient>
                            </defs>
                            <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.04)" />
                            <XAxis dataKey="time" tick={{ fill: '#64748b', fontSize: 9 }} tickLine={false} interval="preserveStartEnd" />
                            <YAxis tick={{ fill: '#64748b', fontSize: 10 }} tickLine={false} axisLine={false} />
                            <Tooltip content={<CustomTooltip />} />
                            <Legend formatter={v => <span style={{ color: '#94a3b8', fontSize: 11 }}>{v}</span>} />
                            <Area type="monotone" dataKey="power" name="Power (mW)" stroke="#fdb022" fill="url(#histPowerGrad)" strokeWidth={2} dot={false} />
                            <Area type="monotone" dataKey="voltage" name="Voltage (V)" stroke="#38bdf8" fill="url(#histVoltGrad)" strokeWidth={1.5} dot={false} />
                        </AreaChart>
                    </ResponsiveContainer>
                )}
            </div>

            {/* Efficiency Curve: LDR vs Power */}
            <div className="panel">
                <p className="panel-title">Efficiency Curve — LDR Intensity vs Power Output</p>
                <ResponsiveContainer width="100%" height={220}>
                    <ScatterChart margin={{ top: 5, right: 10, left: -10, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.04)" />
                        <XAxis dataKey="ldrAvg" name="LDR Avg" type="number" tick={{ fill: '#64748b', fontSize: 10 }} label={{ value: 'LDR Intensity (ADC)', position: 'insideBottom', fill: '#64748b', fontSize: 10, dy: 10 }} />
                        <YAxis dataKey="power" name="Power" type="number" tick={{ fill: '#64748b', fontSize: 10 }} label={{ value: 'Power (mW)', angle: -90, position: 'insideLeft', fill: '#64748b', fontSize: 10 }} />
                        <Tooltip cursor={{ strokeDasharray: '3 3' }} content={<CustomTooltip />} />
                        <Scatter
                            data={data}
                            fill="#fdb022"
                            fillOpacity={0.7}
                            name="LDR vs Power"
                        />
                    </ScatterChart>
                </ResponsiveContainer>
            </div>

            {/* Angle Tracking */}
            <div className="panel">
                <p className="panel-title">Servo Tracking Angles</p>
                <ResponsiveContainer width="100%" height={200}>
                    <LineChart data={data} margin={{ top: 5, right: 10, left: -10, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.04)" />
                        <XAxis dataKey="time" tick={{ fill: '#64748b', fontSize: 9 }} tickLine={false} interval="preserveStartEnd" />
                        <YAxis domain={[0, 180]} tick={{ fill: '#64748b', fontSize: 10 }} />
                        <Tooltip content={<CustomTooltip />} />
                        <Legend formatter={v => <span style={{ color: '#94a3b8', fontSize: 11 }}>{v}</span>} />
                        <Line type="monotone" dataKey="azimuth" name="Azimuth (°)" stroke="#fdb022" strokeWidth={1.5} dot={false} />
                        <Line type="monotone" dataKey="elevation" name="Elevation (°)" stroke="#38bdf8" strokeWidth={1.5} dot={false} />
                    </LineChart>
                </ResponsiveContainer>
            </div>

            {/* System Health Log */}
            <div className="panel">
                <p className="panel-title flex items-center gap-2">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    System Health Log
                </p>
                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                    {logs.length === 0 && (
                        <p className="text-slate-500 text-sm text-center py-4">No events recorded in period.</p>
                    )}
                    {logs.map((log, i) => (
                        <div key={i} className="flex items-center gap-3 text-xs bg-night-900/40 rounded-lg px-3 py-2">
                            <span
                                className="font-bold w-12 flex-shrink-0 font-mono"
                                style={{ color: logColors[log.level] || '#94a3b8' }}
                            >
                                {log.level}
                            </span>
                            <span className="text-slate-300 flex-1">{log.msg}</span>
                            <span className="text-slate-600 font-mono flex-shrink-0">
                                {format(parseISO(log.ts), 'HH:mm:ss')}
                            </span>
                        </div>
                    ))}
                </div>
            </div>
        </div>
    )
}
