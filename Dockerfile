FROM oven/bun:1-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN bun install

COPY tsconfig.json openapi.yaml ./
COPY src ./src
RUN mkdir -p /out && \
    bun build --compile --aot --asset=./openapi.yaml src/server.ts --outfile /out/bus-salamanca-server

# Production stage
FROM alpine:3.21

WORKDIR /app
ENV NODE_ENV=production

RUN apk add --no-cache libstdc++ libgcc ca-certificates

# Standalone AOT binary (embeds openapi.yaml) + external copy for compatibility
COPY --from=builder /out/bus-salamanca-server ./bus-salamanca-server
COPY openapi.yaml ./openapi.yaml

# Volume directory for sqlite
RUN mkdir -p /data
VOLUME ["/data"]
ENV DATABASE_PATH=/data/storage.db
ENV VERIFY_SIGNATURE=true

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/health || exit 1

CMD ["/app/bus-salamanca-server"]
