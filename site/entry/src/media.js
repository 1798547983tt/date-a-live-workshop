// 零侵入图片与插画双写兼容桥（ADR 0003）：
// 1) 酒馆服务器文件层：/user/images/dal-workshop/<hash>.webp（换设备/清浏览器缓存不丢图）
// 2) 小手机 IndexedDB 层：自动注入 'dal-phone-media-v1' 仓库的 'avatar:<hash>' Blob + 'dal-phone-avatar-lib-v1'
// 3) 运行时钩子层：包装 window.__DAL_ART_URL__（替换默认头像）与 window.__DAL_CG_CATALOG_OVERRIDE__（正文插画与朋友圈相册）

import { BUILTIN_AVATARS, BUILTIN_CGS } from '../../shared/card-catalog.js';

const IDB_NAME = 'dal-phone-media-v1';
const IDB_STORE = 'images';
const AVATAR_LIB_LS = 'dal-phone-avatar-lib-v1';

function base64ToBlob(b64, mime = 'image/webp') {
  const clean = String(b64 || '').replace(/^data:[^,]+,/, '');
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export async function putPhoneIdbAvatar(win, hash, blob) {
  if (!win.indexedDB || !hash || !blob) return false;
  return new Promise(resolve => {
    try {
      const req = win.indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'id' });
        }
      };
      req.onerror = () => resolve(false);
      req.onsuccess = () => {
        const db = req.result;
        try {
          const tx = db.transaction(IDB_STORE, 'readwrite');
          tx.objectStore(IDB_STORE).put({
            id: `avatar:${hash}`,
            blob,
            mime: 'image/webp',
            updatedAt: Date.now(),
          });
          tx.oncomplete = () => {
            db.close();
            resolve(true);
          };
          tx.onerror = () => {
            db.close();
            resolve(false);
          };
        } catch {
          db.close();
          resolve(false);
        }
      };
    } catch {
      resolve(false);
    }
  });
}

export async function hasPhoneIdbAvatar(win, hash) {
  if (!win.indexedDB || !hash) return false;
  return new Promise(resolve => {
    try {
      const req = win.indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE, { keyPath: 'id' });
      };
      req.onerror = () => resolve(false);
      req.onsuccess = () => {
        const db = req.result;
        try {
          const tx = db.transaction(IDB_STORE, 'readonly');
          const g = tx.objectStore(IDB_STORE).get(`avatar:${hash}`);
          g.onsuccess = () => {
            const ok = Boolean(g.result?.blob);
            db.close();
            resolve(ok);
          };
          g.onerror = () => {
            db.close();
            resolve(false);
          };
        } catch {
          db.close();
          resolve(false);
        }
      };
    } catch {
      resolve(false);
    }
  });
}

function registerAvatarInPhoneLib(win, hash, label) {
  try {
    const raw = win.localStorage?.getItem(AVATAR_LIB_LS);
    const list = raw ? JSON.parse(raw) : [];
    const id = `avatar:${hash}`;
    if (Array.isArray(list) && !list.some(x => x?.id === id)) {
      list.unshift({ id, label: label || '工坊头像', addedAt: Date.now(), source: 'workshop' });
      win.localStorage?.setItem(AVATAR_LIB_LS, JSON.stringify(list.slice(0, 200)));
    }
  } catch {}
}

/** 双写单张图片：上传到酒馆本地磁盘 + 写入小手机 IndexedDB 缓存 */
export async function persistDualImage(host, hash, base64Data, label = '') {
  const diskPath = await host.uploadUserImage(hash, base64Data);
  const blob = base64ToBlob(base64Data, 'image/webp');
  await putPhoneIdbAvatar(host.win, hash, blob);
  registerAvatarInPhoneLib(host.win, hash, label);
  return diskPath;
}

/** 跨设备自愈：当玩家换了浏览器或清缓存时，自动从酒馆 /user/images/dal-workshop/ 回填 IndexedDB */
export async function hydrateMissingPhoneBlobs(host, hashes = []) {
  const uniq = [...new Set(hashes.filter(h => /^[0-9a-f]{64}$/i.test(h)))];
  for (const hash of uniq) {
    const exists = await hasPhoneIdbAvatar(host.win, hash);
    if (exists) continue;
    try {
      const res = await host.win.fetch(`/user/images/dal-workshop/${hash}.webp`);
      if (res.ok) {
        const blob = await res.blob();
        await putPhoneIdbAvatar(host.win, hash, blob);
      }
    } catch {}
  }
}

/** 将台账中激活的默认头像替换与插画/相册包同步到原卡官方预留钩子（零侵入，不改脚本 #2 源码） */
export function applyRuntimeMediaHooks(host, ledger) {
  const win = host.win;
  const replacedDefaults = ledger.avatars?.replacedDefaults || {};

  // 1. 建立角色默认头像相对路径 -> 新图片路径 映射表
  const relFileOverride = new Map();
  for (const [roleName, diskPath] of Object.entries(replacedDefaults)) {
    const firstPreset = BUILTIN_AVATARS.find(a => a.roleName === roleName);
    if (firstPreset && diskPath) {
      relFileOverride.set(firstPreset.relFile, diskPath);
    }
  }

  // 包装 __DAL_ART_URL__（幂等包装，避免重复嵌套）
  if (!win.__DAL_ORIGINAL_ART_URL__ && typeof win.__DAL_ART_URL__ === 'function') {
    win.__DAL_ORIGINAL_ART_URL__ = win.__DAL_ART_URL__;
  }
  const origFn = win.__DAL_ORIGINAL_ART_URL__;
  win.__DAL_ART_URL__ = function dalWorkshopArtUrl(relPath) {
    if (relFileOverride.has(relPath)) return relFileOverride.get(relPath);
    return typeof origFn === 'function' ? origFn(relPath) : '';
  };

  // 暴露候选工坊头像列表供开场页和小手机选取
  win.__DAL_WORKSHOP_AVATARS__ = Array.isArray(ledger.avatars?.extras) ? [...ledger.avatars.extras] : [];

  // 2. 合并内置插画目录 + 工坊插画/朋友圈相册目录至 __DAL_CG_CATALOG_OVERRIDE__
  const baseAssets = Array.isArray(win.DALCgCatalog?.assets) && win.DALCgCatalog.assets.length
    ? win.DALCgCatalog.assets.filter(a => !a._workshop)
    : BUILTIN_CGS.map(c => ({ ...c }));

  const mergedMap = new Map(baseAssets.map(a => [a.id, { ...a }]));
  for (const cg of ledger.cgs || []) {
    mergedMap.set(cg.id, {
      id: cg.id,
      roleKey: cg.roleKey,
      roleName: cg.roleName,
      sceneId: cg.sceneId,
      kind: cg.kind,
      title: cg.title,
      stageMin: cg.stageMin,
      rating: cg.rating,
      publicSocial: Boolean(cg.publicSocial),
      cue: cg.cue || cg.title,
      previewUrl: cg.diskPath || `/user/images/dal-workshop/${cg.image}.webp`,
      width: cg.width || 1280,
      height: cg.height || 720,
      _workshop: true,
    });
  }

  win.__DAL_CG_CATALOG_OVERRIDE__ = Array.from(mergedMap.values());
}
