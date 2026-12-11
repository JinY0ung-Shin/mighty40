# 마이티 4.0 웹 서비스 이미지: C++ 호스트 빌드 + (선택) WASM + Node 게이트웨이 + 정적 웹
# docker build -t mighty40 . && docker run -p 8080:8080 mighty40
FROM ubuntu:24.04 AS host-build
RUN apt-get update && apt-get install -y --no-install-recommends g++ make python3 && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY core /src/core
RUN cd core && make -j"$(nproc)" && ./build/mighty_host --version

# 오프라인(브라우저 WASM) 모드용 호스트
FROM emscripten/emsdk:latest AS wasm-build
WORKDIR /src
COPY core /src/core
RUN cd core && make -f Makefile.wasm -j"$(nproc)"

FROM node:22-slim
WORKDIR /app
COPY server/package.json server/package-lock.json /app/server/
RUN cd server && npm ci --omit=dev
COPY server /app/server
COPY web /app/web
COPY --from=wasm-build /src/core/build/wasm/mighty_host.js /src/core/build/wasm/mighty_host.wasm /app/web/wasm/
COPY --from=host-build /src/core/build/mighty_host /app/core/build/mighty_host
ENV MIGHTY_HOST_BIN=/app/core/build/mighty_host PORT=8080 NODE_ENV=production
RUN mkdir -p /data && chown node:node /data
ENV MIGHTY_DATA_FILE=/data/players.json
VOLUME /data
EXPOSE 8080
USER node
CMD ["node", "server/src/index.js"]
