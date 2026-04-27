import React, { useState } from 'react'
import axios from 'axios'
import { Brain, Cpu, Sliders, TrendingUp, Zap, AlertCircle, CheckCircle, RefreshCw } from 'lucide-react'

const ldrLabels = ['topLeft', 'topRight', 'bottomLeft', 'bottomRight']

function InputField({ label, id, value, onChange, min, max, step, unit }) {
    return (
        <div className="flex flex-col gap-1.5">
            <label htmlFor={id} className="text-xs text-slate-400 font-medium">{label}</label>
            <div className="relative">
                <input
                    id={id} type="number"
                    value={value} onChange={e => onChange(Number(e.target.value))}
                    min={min} max={max} step={step}
                    className="input-field w-full pr-10"
                />
                {unit && (
                    <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-500">{unit}</span>
                )}
            </div>
        </div>
    )
}

function ResultPanel({ result }) {
    if (!result) return null
    const { servoX, servoY, confidence, method, message } = result

    return (
        <div className="panel border-solar-700/40 bg-solar-900/10">
            <div className="flex items-center gap-2 mb-4">
                <CheckCircle className="w-5 h-5 text-emerald-400" />
                <p className="text-sm font-bold text-white">Prediction Result</p>
                <span className="ml-auto text-xs text-slate-500 font-mono">{method || 'random_forest'}</span>
            </div>

            <div className="grid grid-cols-2 gap-4 mb-4">
                {/* Servo X Visual */}
                <div className="bg-night-900/60 rounded-xl p-4 text-center">
                    <p className="text-xs text-slate-500 mb-2 uppercase tracking-wider">Servo X (Azimuth)</p>
                    <p className="text-4xl font-bold font-mono text-solar-400">{servoX?.toFixed(1)}°</p>
                    <div className="mt-3 h-2 bg-night-700 rounded-full overflow-hidden">
                        <div
                            className="h-full bg-solar-400 rounded-full transition-all duration-700"
                            style={{ width: `${(servoX / 180) * 100}%` }}
                        />
                    </div>
                </div>
                {/* Servo Y Visual */}
                <div className="bg-night-900/60 rounded-xl p-4 text-center">
                    <p className="text-xs text-slate-500 mb-2 uppercase tracking-wider">Servo Y (Elevation)</p>
                    <p className="text-4xl font-bold font-mono text-sky-400">{servoY?.toFixed(1)}°</p>
                    <div className="mt-3 h-2 bg-night-700 rounded-full overflow-hidden">
                        <div
                            className="h-full bg-sky-400 rounded-full transition-all duration-700"
                            style={{ width: `${(servoY / 180) * 100}%` }}
                        />
                    </div>
                </div>
            </div>

            {/* Confidence */}
            <div className="flex items-center gap-3">
                <span className="text-xs text-slate-400 w-24">Confidence</span>
                <div className="flex-1 h-2 bg-night-700 rounded-full overflow-hidden">
                    <div
                        className="h-full rounded-full transition-all duration-700"
                        style={{
                            width: `${(confidence || 0) * 100}%`,
                            background: confidence > 0.8 ? '#34d399' : confidence > 0.6 ? '#fdb022' : '#f87171'
                        }}
                    />
                </div>
                <span className="text-xs font-bold font-mono text-white w-12 text-right">
                    {((confidence || 0) * 100).toFixed(0)}%
                </span>
            </div>

            {message && (
                <p className="mt-3 text-xs text-slate-400 bg-night-900/40 rounded-lg p-3">{message}</p>
            )}
        </div>
    )
}

export default function MLOptimizer() {
    const [inputs, setInputs] = useState({
        ldrTopLeft: 2048,
        ldrTopRight: 2100,
        ldrBottomLeft: 1900,
        ldrBottomRight: 2000,
        timeOfDay: new Date().getHours() + new Date().getMinutes() / 60,
        seasonalAngle: 23.5,
        lat: 12.97,
        lon: 77.59,
    })
    const [result, setResult] = useState(null)
    const [loading, setLoading] = useState(false)
    const [error, setError] = useState(null)

    const ldrAvg = (inputs.ldrTopLeft + inputs.ldrTopRight + inputs.ldrBottomLeft + inputs.ldrBottomRight) / 4

    const handlePredict = async () => {
        setLoading(true)
        setError(null)
        try {
            const payload = {
                ldrAvg,
                ldrValues: {
                    topLeft: inputs.ldrTopLeft,
                    topRight: inputs.ldrTopRight,
                    bottomLeft: inputs.ldrBottomLeft,
                    bottomRight: inputs.ldrBottomRight,
                },
                timeOfDay: inputs.timeOfDay,
                seasonalAngle: inputs.seasonalAngle,
                lat: inputs.lat,
                lon: inputs.lon,
            }
            const { data } = await axios.post('/api/v1/predict', payload)
            setResult(data)
        } catch (err) {
            // Fallback: simulate a local result for demo
            const hour = inputs.timeOfDay
            const azimuth = ((hour - 6) / 12) * 180
            const elevation = Math.sin(((hour - 6) / 12) * Math.PI) * 90
            setResult({
                servoX: Math.max(0, Math.min(180, azimuth)),
                servoY: Math.max(0, Math.min(90, elevation)),
                confidence: 0.72 + Math.random() * 0.2,
                method: 'local_heuristic (ML service offline)',
                message: 'ML microservice unreachable. Using solar position heuristic as fallback.',
            })
            setError('ML service offline — showing local estimate.')
        }
        setLoading(false)
    }

    const applyToTracker = async () => {
        if (!result) return
        try {
            await axios.post('/api/v1/control', {
                mode: 'ai',
                servoX: result.servoX,
                servoY: result.servoY,
            })
        } catch (e) {
            console.warn('[ML] Apply failed:', e.message)
        }
    }

    return (
        <div className="p-6 space-y-6 min-h-full">
            {/* Header */}
            <div>
                <h2 className="text-2xl font-bold text-white flex items-center gap-2">
                    <Brain className="w-6 h-6 text-purple-400" />
                    ML Optimizer
                </h2>
                <p className="text-sm text-slate-500 mt-0.5">
                    Predict optimal servo angles via FastAPI microservice
                </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Input Panel */}
                <div className="space-y-4">
                    {/* LDR Inputs */}
                    <div className="panel">
                        <p className="panel-title flex items-center gap-2">
                            <Sliders className="w-3.5 h-3.5" /> LDR Sensor Inputs
                        </p>
                        <div className="grid grid-cols-2 gap-3">
                            {ldrLabels.map(k => (
                                <InputField
                                    key={k}
                                    id={k}
                                    label={k.replace(/([A-Z])/g, ' $1').replace(/^./, s => s.toUpperCase())}
                                    value={inputs[`ldr${k.charAt(0).toUpperCase()}${k.slice(1)}`]}
                                    onChange={v => setInputs(prev => ({ ...prev, [`ldr${k.charAt(0).toUpperCase()}${k.slice(1)}`]: v }))}
                                    min={0} max={4095} step={1}
                                    unit="ADC"
                                />
                            ))}
                        </div>
                        <div className="mt-3 flex items-center justify-between text-xs bg-night-900/40 rounded-lg px-3 py-2">
                            <span className="text-slate-400">LDR Average</span>
                            <span className="font-mono font-bold text-solar-400">{ldrAvg.toFixed(0)} ADC</span>
                        </div>
                    </div>

                    {/* Environmental Inputs */}
                    <div className="panel">
                        <p className="panel-title flex items-center gap-2">
                            <Cpu className="w-3.5 h-3.5" /> Environmental Parameters
                        </p>
                        <div className="grid grid-cols-2 gap-3">
                            <InputField id="timeOfDay" label="Time of Day" value={inputs.timeOfDay.toFixed(2)}
                                onChange={v => setInputs(p => ({ ...p, timeOfDay: v }))} min={0} max={24} step={0.25} unit="h" />
                            <InputField id="seasonalAngle" label="Seasonal Angle" value={inputs.seasonalAngle}
                                onChange={v => setInputs(p => ({ ...p, seasonalAngle: v }))} min={-23.5} max={23.5} step={0.1} unit="°" />
                            <InputField id="lat" label="Latitude" value={inputs.lat}
                                onChange={v => setInputs(p => ({ ...p, lat: v }))} min={-90} max={90} step={0.01} unit="°N" />
                            <InputField id="lon" label="Longitude" value={inputs.lon}
                                onChange={v => setInputs(p => ({ ...p, lon: v }))} min={-180} max={180} step={0.01} unit="°E" />
                        </div>
                    </div>

                    <button
                        id="predict-btn"
                        onClick={handlePredict}
                        disabled={loading}
                        className="btn-primary w-full flex items-center justify-center gap-2"
                    >
                        {loading ? (
                            <><RefreshCw className="w-4 h-4 animate-spin" /> Predicting...</>
                        ) : (
                            <><Brain className="w-4 h-4" /> Run ML Prediction</>
                        )}
                    </button>

                    {error && (
                        <div className="flex items-center gap-2 text-xs text-amber-400 bg-amber-900/20 border border-amber-700/30 rounded-lg px-3 py-2">
                            <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" />
                            {error}
                        </div>
                    )}
                </div>

                {/* Result Panel */}
                <div className="space-y-4">
                    <ResultPanel result={result} />

                    {result && (
                        <button
                            id="apply-btn"
                            onClick={applyToTracker}
                            className="btn-primary w-full flex items-center justify-center gap-2"
                        >
                            <Zap className="w-4 h-4" />
                            Apply Prediction to Tracker
                        </button>
                    )}

                    {/* Architecture Info */}
                    <div className="panel">
                        <p className="panel-title flex items-center gap-2">
                            <TrendingUp className="w-3.5 h-3.5" /> ML Model Architecture
                        </p>
                        <div className="space-y-2 text-xs text-slate-400">
                            <div className="flex items-start gap-2">
                                <span className="w-2 h-2 rounded-full bg-solar-400 mt-1 flex-shrink-0" />
                                <span><strong className="text-white">Model:</strong> Random Forest Regressor (scikit-learn) — dual output (ServoX, ServoY)</span>
                            </div>
                            <div className="flex items-start gap-2">
                                <span className="w-2 h-2 rounded-full bg-sky-400 mt-1 flex-shrink-0" />
                                <span><strong className="text-white">Features:</strong> [LDR_avg, TimeOfDay, SeasonalAngle, Lat, Lon] — 5-dimensional input vector</span>
                            </div>
                            <div className="flex items-start gap-2">
                                <span className="w-2 h-2 rounded-full bg-purple-400 mt-1 flex-shrink-0" />
                                <span><strong className="text-white">Use Case:</strong> Overrides LDR tracking on cloudy/noisy days when sensor variance exceeds threshold</span>
                            </div>
                            <div className="flex items-start gap-2">
                                <span className="w-2 h-2 rounded-full bg-emerald-400 mt-1 flex-shrink-0" />
                                <span><strong className="text-white">Endpoint:</strong> <code className="font-mono bg-night-900/60 px-1.5 py-0.5 rounded">POST /api/v1/predict</code> → FastAPI microservice on port 8000</span>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    )
}
