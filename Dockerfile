# syntax=docker/dockerfile:1

# Build on the machine's own architecture, so cross-building needs no emulation.
# That is safe only while the output holds no native code; the check below enforces it.
FROM --platform=$BUILDPLATFORM node:24-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 GOODTUBE_STANDALONE=1
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build
RUN native="$(find .next/standalone -name '*.node' -o -name '*.so' -o -name '*.so.*')"; \
    if [ -n "$native" ]; then echo "Native files in the standalone output:"; echo "$native"; exit 1; fi

# No RUN in this stage: it is assembled for the target platform without executing anything on it.
FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000 GOODTUBE_DB=/data/goodtube.db
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
# Read from the working directory at run time (lib/ingest.ts). The database volume is /data, not here.
COPY --from=build --chown=node:node /app/data/seed-channels.json ./data/seed-channels.json
USER node
EXPOSE 3000
CMD ["node", "server.js"]
