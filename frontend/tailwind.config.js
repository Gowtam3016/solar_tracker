/** @type {import('tailwindcss').Config} */
export default {
    content: [
        "./index.html",
        "./src/**/*.{js,ts,jsx,tsx}",
    ],
    theme: {
        extend: {
            colors: {
                solar: {
                    50: '#fff9eb',
                    100: '#fef0c7',
                    200: '#fedd89',
                    300: '#fec84b',
                    400: '#fdb022',
                    500: '#f79009',
                    600: '#dc6803',
                    700: '#b54708',
                    800: '#93370d',
                    900: '#7a2e0e',
                },
                night: {
                    900: '#0a0e1a',
                    800: '#0f1629',
                    700: '#162035',
                    600: '#1e2d45',
                    500: '#243452',
                },
            },
            fontFamily: {
                sans: ['Inter', 'ui-sans-serif', 'system-ui'],
                mono: ['JetBrains Mono', 'ui-monospace'],
            },
            animation: {
                'pulse-slow': 'pulse 3s cubic-bezier(0.4,0,0.6,1) infinite',
                'spin-slow': 'spin 8s linear infinite',
                'glow': 'glow 2s ease-in-out infinite alternate',
            },
            keyframes: {
                glow: {
                    '0%': { boxShadow: '0 0 5px #fdb022, 0 0 10px #fdb022' },
                    '100%': { boxShadow: '0 0 20px #fdb022, 0 0 40px #f79009' },
                },
            },
        },
    },
    plugins: [],
}
