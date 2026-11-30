// 浏览器端图片裁切与 WebP 编码（方形头像 256×256；插画/相册等比缩放最长边 ≤ 1440）。
import { api } from './api.js';

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('无法读取该图片文件'));
    };
    img.src = url;
  });
}

export async function encodeImageToWebpBlob(file, kind = 'avatar') {
  const img = await loadImage(file);
  const sw = img.naturalWidth;
  const sh = img.naturalHeight;
  if (!sw || !sh) throw new Error('图片尺寸无效');

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');

  if (kind === 'avatar') {
    const side = 256;
    canvas.width = side;
    canvas.height = side;
    const minSide = Math.min(sw, sh);
    const sx = Math.floor((sw - minSide) / 2);
    // 动漫立绘头像偏上裁切（0.22），避免切掉头部
    const sy = Math.floor((sh - minSide) * 0.22);
    ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, side, side);
  } else {
    const maxEdge = kind === 'cover' ? 960 : 1440;
    const scale = Math.min(1, maxEdge / Math.max(sw, sh));
    canvas.width = Math.max(64, Math.round(sw * scale));
    canvas.height = Math.max(64, Math.round(sh * scale));
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  }

  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.85));
  if (!blob || blob.type !== 'image/webp') {
    throw new Error('当前浏览器不支持 WebP 编码');
  }
  return { blob, width: canvas.width, height: canvas.height };
}

export async function uploadImageFile(file, kind = 'avatar') {
  const { blob } = await encodeImageToWebpBlob(file, kind);
  const buf = await blob.arrayBuffer();
  return api(`/api/images?kind=${encodeURIComponent(kind)}`, {
    method: 'POST',
    body: buf,
    rawBody: true,
    headers: { 'Content-Type': 'image/webp' },
  });
}
