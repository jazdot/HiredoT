FROM node:22-slim
WORKDIR /app

# Copy vendored career-ops modules and install runtime deps
COPY vendor/career-ops /app/vendor/career-ops
RUN cd /app/vendor/career-ops && PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm install --omit=dev --no-audit --no-fund

COPY services/ats-bridge /app/services/ats-bridge
WORKDIR /app/services/ats-bridge
ENV ATS_BRIDGE_HOST=0.0.0.0
ENV ATS_BRIDGE_PORT=8091
EXPOSE 8091
CMD ["node", "server.mjs"]
