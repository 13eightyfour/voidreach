# Voidreach's universe server, run as a Cloud Run job every minute.
FROM node:26-slim
WORKDIR /app
COPY package.json ./
COPY js/game ./js/game
COPY js/config.js ./js/config.js
COPY server ./server
CMD ["node", "server/tick.js"]
