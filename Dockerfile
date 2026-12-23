FROM node:22-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev && mkdir -p /app/var && chown node:node /app/var
COPY --chown=node:node . .
USER node
ENV PORT=3000 DB_PATH=/app/var/twiggy.sqlite
EXPOSE 3000
CMD ["node","server.js"]
