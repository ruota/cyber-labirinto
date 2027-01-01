# Cyber Labirinto reverse proxy — put it in front of ANY stack.
#   docker build -t cyber-labirinto .
#   docker run -p 8080:8080 -e UPSTREAM=http://host.docker.internal:3000 cyber-labirinto
# Optional env: PORT (default 8080), UPSTREAM (default http://host.docker.internal:3000).
FROM node:22-alpine
WORKDIR /app
COPY package.json index.js ./
COPY src ./src
COPY rules ./rules
COPY demo ./demo
ENV NODE_ENV=production
ENV PORT=8080
ENV UPSTREAM=http://host.docker.internal:3000
EXPOSE 8080
# Zero runtime dependencies: nothing to npm install.
USER node
CMD ["sh", "-c", "exec node src/cli.js proxy --host 0.0.0.0 --port ${PORT} --upstream ${UPSTREAM}"]
