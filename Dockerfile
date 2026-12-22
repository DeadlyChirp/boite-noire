# The recording command only. It has no runtime dependency: Node runs the TypeScript sources directly.
# Usage: docker build -t boite-noire . && docker run --rm -v "$PWD:/work" -w /work boite-noire verify flight.jsonl
FROM node:24-slim
WORKDIR /app
COPY package.json ./
COPY src ./src
USER node
ENTRYPOINT ["node", "/app/src/proxy/cli.ts"]
