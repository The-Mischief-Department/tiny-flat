# Apartment twin: viewer + layout API + MCP server in one small Node image.
# Everything that needs a RUN step happens on the BUILD platform; the final arm64 stage only COPYs pure-JS files,
# so building for the (all-arm64) cluster from an amd64 runner needs no emulation.
FROM --platform=$BUILDPLATFORM node:22-slim AS web
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

FROM --platform=$BUILDPLATFORM node:22-slim AS deps
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev

FROM node:22-slim
ENV NODE_ENV=production PORT=8080 DATA_DIR=/data
WORKDIR /app
COPY --from=deps /app/server/node_modules server/node_modules
COPY server/package.json server/*.js server/
COPY web/src/geometry.js web/src/geometry.js
COPY --from=web /app/web/dist web/dist
USER node
EXPOSE 8080
CMD ["node", "server/index.js"]
