FROM oven/bun:1-alpine
WORKDIR /app
COPY package.json ./
COPY server ./server
COPY public ./public
USER bun
CMD ["bun", "server/index.ts"]
