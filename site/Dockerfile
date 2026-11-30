FROM node:24-alpine

# 安装 libwebp-tools 提供 cwebp 服务端图片重编码与元数据剥离
RUN apk add --no-cache libwebp-tools

WORKDIR /app

COPY package.json ./
COPY shared ./shared
COPY server ./server
COPY web ./web

RUN mkdir -p /data && chmod -R a+rX /app && chown -R node:node /data

USER node

ENV NODE_ENV=production \
    PORT=8790 \
    DATA_DIR=/data

EXPOSE 8790

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8790/api/health >/dev/null 2>&1 || exit 1

CMD ["node", "--disable-warning=ExperimentalWarning", "server/main.js"]
