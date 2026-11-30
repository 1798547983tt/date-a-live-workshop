// 网页端与酒馆卡内入口（window.parent）的 postMessage 安全桥接（含 TauriTavern tauri:// 协议兼容）。

const initSearch = new URLSearchParams(location.search);
export const embedded = initSearch.get('embed') === '1';
const rawStOrigin = initSearch.get('st') || '';

function normalizeHostOrigin(raw) {
  if (!raw) return '';
  if (/^(?:tauri|app):\/\//i.test(raw)) return raw;
  try {
    const u = new URL(raw);
    if (u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'tauri:' || u.protocol === 'app:') {
      return u.origin !== 'null' ? u.origin : `${u.protocol}//${u.host}`;
    }
  } catch {}
  return '';
}

const expectedHostOrigin = normalizeHostOrigin(rawStOrigin);
const customSchemeHost = /^(?:tauri|app):/i.test(expectedHostOrigin);

let seq = 0;
const pending = new Map();

if (embedded && window.parent && window.parent !== window) {
  window.addEventListener('message', e => {
    if (e.source !== window.parent) return;
    if (expectedHostOrigin) {
      const okOrigin = e.origin === expectedHostOrigin || (customSchemeHost && (e.origin === 'null' || e.origin === expectedHostOrigin));
      if (!okOrigin) return;
    }
    const msg = e.data;
    if (!msg || msg.ns !== 'dal-workshop' || msg.dir !== 'res') return;
    const item = pending.get(msg.id);
    if (!item) return;
    pending.delete(msg.id);
    clearTimeout(item.timer);
    if (msg.ok) item.resolve(msg.result);
    else item.reject(new Error(msg.error || '酒馆入口执行失败'));
  });
}

export function callHost(action, payload = {}, timeoutMs = 45_000) {
  if (!embedded || !window.parent || window.parent === window) {
    return Promise.reject(new Error('请在酒馆角色卡封面点击「创意工坊」打开后再执行此操作'));
  }
  if (!expectedHostOrigin) {
    return Promise.reject(new Error('缺少宿主来源校验参数，请从酒馆重新打开工坊'));
  }
  const id = `req_${++seq}_${Date.now()}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error('等待酒馆响应超时'));
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    const targetOrigin = customSchemeHost ? '*' : expectedHostOrigin;
    window.parent.postMessage({ ns: 'dal-workshop', dir: 'req', id, action, payload }, targetOrigin);
  });
}
