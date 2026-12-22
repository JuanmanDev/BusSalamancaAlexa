FROM oven/bun:1-alpine AS builder

WORKDIR /app

# Copy root package files to install potential shared dependencies
COPY package.json package-lock.json ./
RUN bun install

# Copy the shared siri folder
COPY siri ./siri

# Set up web directory
WORKDIR /app/web

# Copy web package files and install dependencies
COPY web/package.json web/package-lock.json ./
RUN bun install

# Copy the rest of the web application code
COPY web .

# Build the Nuxt application with Nitro's Bun preset
RUN NITRO_PRESET=bun bun run build

# Production stage
FROM oven/bun:1-alpine

WORKDIR /app

# Copy the build output from the builder stage (preserves .output/public and .output/server/index.mjs)
COPY --from=builder /app/web/.output ./.output

# Volume directory for catalogue snapshots, arrival model, map tiles and pictures
RUN mkdir -p /data
VOLUME ["/data"]
ENV NUXT_DATA_DIR=/data

# Host and Port environment variables
ENV HOST=0.0.0.0
ENV PORT=3000

# Expose the port
EXPOSE 3000

# Start the application
CMD ["bun", "--smol", "run", ".output/server/index.mjs"]
