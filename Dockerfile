FROM node:22-alpine

ENV NODE_ENV=production
ENV PORT=10000
WORKDIR /app

COPY package.json ./
COPY server ./server
COPY public ./public

EXPOSE 10000
USER node

CMD ["node", "server/index.js"]
