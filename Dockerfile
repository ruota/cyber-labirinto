# Cyber Labirinto reverse proxy — put it in front of ANY stack.
#   docker build -t cyber-labirinto .
#   docker run -p 8080:8080 -e UPSTREAM=http://host.docker.internal:3000 cyber-labirinto
FROM node:22-alpine
WORKDIR /app
COPY package.json index.js ./
COPY src ./src
COPY rules ./rules
COPY demo ./demo
ENV NODE_ENV=production
ENV UPSTREAM=http://host.docker.internal:3000
EXPOSE 8080
# Zero runtime dependencies: nothing to npm install.
USER node
ENTRYPOINT ["node", "src/cli.js"]
CMD ["proxy", "--host", "0.0.0.0", "--port", "8080", "--upstream", "http://host.docker.internal:3000"]
