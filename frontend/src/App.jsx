import React from 'react'
import { BrowserRouter as Router, Routes, Route, NavLink } from 'react-router-dom'
import { SocketProvider } from './context/SocketContext'
import Dashboard from './pages/Dashboard'
import HistoricalView from './pages/HistoricalView'
import MLOptimizer from './pages/MLOptimizer'
import { Sun, BarChart2, Brain, Zap } from 'lucide-react'

function Sidebar() {
    return (
        <aside className="w-64 flex-shrink-0 flex flex-col bg-night-800 border-r border-night-600/50 p-4">
            {/* Logo */}
            <div className="flex items-center gap-3 mb-8 px-2">
                <div className="relative">
                    <Sun className="w-8 h-8 text-solar-400 animate-spin-slow" />
                    <div className="absolute inset-0 rounded-full bg-solar-400/20 blur-md" />
                </div>
                <div>
                    <h1 className="text-lg font-bold text-white leading-tight">SolarTrack</h1>
                    <p className="text-xs text-solar-400 font-medium">ESP32 Dual-Axis</p>
                </div>
            </div>

            {/* Nav */}
            <nav className="flex flex-col gap-1 flex-1">
                <NavLink
                    to="/"
                    end
                    className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
                >
                    <Zap className="w-4 h-4" />
                    Realtime View
                </NavLink>
                <NavLink
                    to="/historical"
                    className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
                >
                    <BarChart2 className="w-4 h-4" />
                    Historical
                </NavLink>
                <NavLink
                    to="/ml"
                    className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
                >
                    <Brain className="w-4 h-4" />
                    ML Optimizer
                </NavLink>
            </nav>

            {/* Footer */}
            <div className="mt-auto pt-4 border-t border-night-600/50">
                <p className="text-xs text-slate-500 text-center font-mono">
                    SolarTrack Pro v1.0
                </p>
            </div>
        </aside>
    )
}

export default function App() {
    return (
        <SocketProvider>
            <Router>
                <div className="flex h-screen bg-night-900 bg-stars overflow-hidden">
                    <Sidebar />
                    <main className="flex-1 overflow-y-auto">
                        <Routes>
                            <Route path="/" element={<Dashboard />} />
                            <Route path="/historical" element={<HistoricalView />} />
                            <Route path="/ml" element={<MLOptimizer />} />
                        </Routes>
                    </main>
                </div>
            </Router>
        </SocketProvider>
    )
}
