import React, { createContext, useContext, useEffect, useRef, useState } from 'react'
import { io } from 'socket.io-client'

const SocketContext = createContext(null)

const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || 'http://localhost:5000'

export function SocketProvider({ children }) {
    const socketRef = useRef(null)
    const [connected, setConnected] = useState(false)
    const [telemetry, setTelemetry] = useState({
        azimuth: 0,
        elevation: 0,
        ldr: { topLeft: 0, topRight: 0, bottomLeft: 0, bottomRight: 0 },
        voltage: 0,
        current: 0,
        power: 0,
        mode: 'auto',
        timestamp: new Date().toISOString(),
    })

    useEffect(() => {
        socketRef.current = io(SOCKET_URL, {
            transports: ['websocket', 'polling'],
            reconnectionAttempts: 10,
            reconnectionDelay: 2000,
        })

        const socket = socketRef.current

        socket.on('connect', () => {
            console.log('[Socket] Connected:', socket.id)
            setConnected(true)
        })

        socket.on('disconnect', () => {
            console.log('[Socket] Disconnected')
            setConnected(false)
        })

        socket.on('telemetry', (data) => {
            setTelemetry({
                ...data,
                power: (data.voltage || 0) * (data.current || 0),
                timestamp: data.timestamp || new Date().toISOString(),
            })
        })

        return () => socket.disconnect()
    }, [])

    const emit = (event, data) => {
        if (socketRef.current?.connected) {
            socketRef.current.emit(event, data)
        }
    }

    return (
        <SocketContext.Provider value={{ connected, telemetry, emit, socket: socketRef.current }}>
            {children}
        </SocketContext.Provider>
    )
}

export function useSocket() {
    return useContext(SocketContext)
}
