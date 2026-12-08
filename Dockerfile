FROM node:22-bookworm-slim
WORKDIR /app
COPY --chown=node:node *.js *.html *.css ./
COPY --chown=node:node strategies/ ./strategies/
COPY --chown=node:node features/ ./features/
COPY --chown=node:node lib/ ./lib/
USER node
EXPOSE 8766
CMD ["node", "server.js"]
