#!/usr/bin/env bash
# 远端一键构建与重启脚本（仅读取环境变量，严禁在此脚本写入任何真实 IP、密钥或私钥路径）
set -euo pipefail

: "${DEPLOY_SSH_TARGET:?请通过环境变量提供 DEPLOY_SSH_TARGET（如 root@example.com）}"
DEPLOY_REMOTE_DIR="${DEPLOY_REMOTE_DIR:-/opt/dal-workshop}"

echo "[deploy] 同步代码至远端目录 ${DEPLOY_REMOTE_DIR}（排除 .env 与本地数据库）..."
rsync -az --delete \
  --exclude 'data/' \
  --exclude 'dist/' \
  --exclude '.env' \
  --exclude 'node_modules/' \
  ./ "${DEPLOY_SSH_TARGET}:${DEPLOY_REMOTE_DIR}/"

echo "[deploy] 在远端重建并启动容器..."
ssh "${DEPLOY_SSH_TARGET}" "cd '${DEPLOY_REMOTE_DIR}/deploy' && docker compose up -d --build"
echo "[deploy] 完成。"
