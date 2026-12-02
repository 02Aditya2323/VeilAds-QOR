# One container: the four services (relay, oracle, relayer, bidder) + the
# gateway that serves the built web app and proxies /api/* to them.
FROM node:24-slim
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
COPY packages ./packages
COPY services ./services
COPY apps ./apps
COPY scripts ./scripts
COPY creatives/specs.ts ./creatives/specs.ts
COPY deployments ./deployments
RUN npm ci --no-audit --no-fund && npm run build -w @veilads/web
ENV NODE_ENV=production VEIL_DATA_DIR=/data
# The gateway listens on $PORT (Render, Railway, Fly…) or GATEWAY_PORT, else 8080.
EXPOSE 8080
# Secrets come from the environment (Render dashboard) or `docker run --env-file .env`.
CMD ["npx", "tsx", "scripts/run-services.ts", "--gateway"]
