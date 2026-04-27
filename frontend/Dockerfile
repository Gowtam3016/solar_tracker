# ── Frontend Production Dockerfile ────────────────────────────────────────────
# Stage 1: Build React app with Vite
FROM node:20-alpine AS builder
WORKDIR /app

# Install deps
COPY package.json package-lock.json* ./
RUN npm ci

# Copy source and build (ARG allows injecting VITE_SOCKET_URL at build time)
ARG VITE_SOCKET_URL=http://localhost:5000
ENV VITE_SOCKET_URL=$VITE_SOCKET_URL

COPY . .
RUN npm run build
# Output is in /app/dist

# ── Stage 2: Serve with Nginx ─────────────────────────────────────────────────
FROM nginx:1.25-alpine AS runner

# Copy built files
COPY --from=builder /app/dist /usr/share/nginx/html

# Nginx config: SPA routing (all paths → index.html) + proxy /api and /socket.io
COPY nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=5s \
    CMD wget -qO- http://localhost:80 || exit 1

CMD ["nginx", "-g", "daemon off;"]
