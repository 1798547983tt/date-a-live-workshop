// 酒馆宿主适配层（兼容标准 SillyTavern 网页端与移动端 TauriTavern / Android WebView）。

export function resolveHostWindow() {
  try {
    if (window.parent && window.parent !== window && window.parent.location?.origin) {
      return window.parent;
    }
  } catch {}
  return window;
}

export function createStHost(win = resolveHostWindow()) {
  const getCtx = () => {
    try {
      return win.SillyTavern?.getContext?.() || null;
    } catch {
      return null;
    }
  };

  const getTh = () => win.TavernHelper || globalThis.TavernHelper || null;

  const isTauri = Boolean(
    win.__TAURI__ ||
      win.__TAURI_INTERNALS__ ||
      /^tauri:|^app:/i.test(String(win.location?.protocol || '')) ||
      /Tauri|; wv\)/i.test(String(win.navigator?.userAgent || '')),
  );

  const getRequestHeaders = () => {
    const ctx = getCtx();
    if (typeof ctx?.getRequestHeaders === 'function') return ctx.getRequestHeaders();
    if (typeof win.getRequestHeaders === 'function') return win.getRequestHeaders();
    return { 'Content-Type': 'application/json' };
  };

  // TauriTavern 兼容点 1 & 2：一律传字符串 URL，且严格拦截 HTML 回退页伪装成 JSON
  async function fetchJson(urlStr, init = {}) {
    const res = await win.fetch(String(urlStr), init);
    const ctype = String(res.headers?.get?.('content-type') || '');
    const text = await res.text();
    if (ctype.includes('text/html') || /^\s*<!doctype|^\s*<html/i.test(text)) {
      throw new Error(`接口返回了网页而非 JSON（可能离线或地址不可达）：${String(urlStr)}`);
    }
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      throw new Error(`解析响应 JSON 失败：${String(urlStr)}`);
    }
    if (!res.ok) {
      throw new Error(data.message || `请求失败 (${res.status})`);
    }
    return data;
  }

  // TauriTavern 兼容点 3：上传图片后强制补齐前导斜杠 /user/images/...
  async function uploadUserImage(hash, base64Data) {
    const cleanB64 = String(base64Data || '').replace(/^data:[^,]+,/, '');
    const headers = { ...getRequestHeaders(), 'Content-Type': 'application/json' };
    const res = await win.fetch('/api/images/upload', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        image: cleanB64,
        format: 'webp',
        ch_name: 'dal-workshop',
        filename: `${hash}.webp`,
      }),
    });
    if (!res.ok) {
      throw new Error(`写入酒馆本地图片失败 (${res.status})`);
    }
    const data = await res.json().catch(() => ({}));
    let path = String(data.path || `/user/images/dal-workshop/${hash}.webp`).trim();
    if (path && !path.startsWith('/') && !/^https?:/i.test(path)) {
      path = `/${path}`;
    }
    return path;
  }

  function readGlobalVar(key, fallback = null) {
    try {
      const th = getTh();
      if (typeof th?.getVariables === 'function') {
        const vars = th.getVariables({ type: 'global' }) || {};
        if (vars[key] !== undefined) return vars[key];
      }
    } catch {}
    return fallback;
  }

  async function writeGlobalVar(key, value) {
    try {
      const th = getTh();
      if (typeof th?.insertOrAssignVariables === 'function') {
        await th.insertOrAssignVariables({ [key]: value }, { type: 'global' });
        return true;
      }
    } catch {}
    return false;
  }

  async function getCharBookNames() {
    const th = getTh();
    if (typeof th?.getCharacterWorldbookNames === 'function') {
      const res = await th.getCharacterWorldbookNames('current');
      return {
        primary: res?.primary || null,
        additional: Array.isArray(res?.additional) ? [...res.additional] : [],
      };
    }
    return { primary: null, additional: [] };
  }

  async function ensureWorldbook(bookName) {
    const th = getTh();
    if (!th) throw new Error('未检测到酒馆助手（TavernHelper）');
    const names = (await th.getWorldbookNames?.()) || [];
    if (!names.includes(bookName)) {
      await th.createWorldbook(bookName, []);
    }
    return (await th.getWorldbook(bookName)) || [];
  }

  async function saveWorldbook(bookName, entries) {
    const th = getTh();
    if (!th) throw new Error('未检测到酒馆助手（TavernHelper）');
    await th.replaceWorldbook(bookName, entries, { render: 'debounced' });
  }

  async function bindAdditionalBook(bookName) {
    const th = getTh();
    if (typeof th?.rebindCharacterWorldbooks !== 'function') return;
    const cur = await getCharBookNames();
    if (!cur.additional.includes(bookName)) {
      cur.additional.push(bookName);
      await th.rebindCharacterWorldbooks('current', cur);
    }
  }

  async function unbindAdditionalBook(bookName) {
    const th = getTh();
    if (typeof th?.rebindCharacterWorldbooks !== 'function') return;
    const cur = await getCharBookNames();
    if (cur.additional.includes(bookName)) {
      cur.additional = cur.additional.filter(n => n !== bookName);
      await th.rebindCharacterWorldbooks('current', cur);
    }
  }

  async function getCharRegexes() {
    const th = getTh();
    if (typeof th?.getTavernRegexes !== 'function') return [];
    return (await th.getTavernRegexes({ scope: 'character' })) || [];
  }

  async function saveCharRegexes(list) {
    const th = getTh();
    if (typeof th?.replaceTavernRegexes !== 'function') throw new Error('当前酒馆助手版本不支持角色正则写入');
    await th.replaceTavernRegexes(list, { scope: 'character' });
  }

  async function getCharScripts() {
    const th = getTh();
    if (typeof th?.getScriptTrees !== 'function') return [];
    return (await th.getScriptTrees({ scope: 'character' })) || [];
  }

  async function saveCharScripts(list) {
    const th = getTh();
    if (typeof th?.replaceScriptTrees !== 'function') throw new Error('当前酒馆助手版本不支持角色脚本写入');
    await th.replaceScriptTrees(list, { scope: 'character' });
  }

  function currentCardVersion() {
    const ctx = getCtx();
    const ch = ctx?.characters?.[ctx?.characterId];
    return ch?.data?.character_version || ch?.character_version || '1.6.0';
  }

  function notifyCardChanged(detail = {}) {
    try {
      win.dispatchEvent(new CustomEvent('dal-workshop-changed', { detail }));
    } catch {}
    try {
      const frames = win.document?.querySelectorAll?.('iframe') || [];
      for (const f of frames) {
        f.contentWindow?.postMessage({ ns: 'dal-workshop-sync', detail }, '*');
      }
    } catch {}
  }

  return {
    win,
    isTauri,
    fetchJson,
    uploadUserImage,
    readGlobalVar,
    writeGlobalVar,
    getCharBookNames,
    ensureWorldbook,
    saveWorldbook,
    bindAdditionalBook,
    unbindAdditionalBook,
    getCharRegexes,
    saveCharRegexes,
    getCharScripts,
    saveCharScripts,
    currentCardVersion,
    notifyCardChanged,
  };
}
