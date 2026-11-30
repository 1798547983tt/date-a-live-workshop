// 角色卡第 4 条内置脚本《约会大作战 · 创意工坊》总入口：
// 启动即恢复图片双写钩子、跨设备补齐 IndexedDB 头像缓存、注册 window.DALWorkshop 供 0 楼开场封面直调，并挂载酒馆助手按钮。
import { sanitizeDraftForPublish } from '../../shared/parts.js';
import { attachHostBridge } from './bridge.js';
import { executeUninstallWork } from './core.js';
import { createStHost } from './host.js';
import { applyRuntimeMediaHooks, hydrateMissingPhoneBlobs } from './media.js';
import { deleteSaveSlot, loadSavesStore, upsertSaveSlot } from './saves.js';
import { loadSpiritLibrary, removeLibrarySpiritById, upsertLibrarySpirit } from './spirits.js';
import { loadLedger } from './store.js';
import { createWorkshopOverlay } from './ui.js';

const SITE_ORIGIN = typeof __DAL_WORKSHOP_SITE_ORIGIN__ !== 'undefined' ? __DAL_WORKSHOP_SITE_ORIGIN__ : 'http://localhost:8790';

(function bootDalWorkshopEntry() {
  const host = createStHost();
  if (host.win.__DAL_WORKSHOP_CLEANUP__) {
    try {
      host.win.__DAL_WORKSHOP_CLEANUP__();
    } catch {}
  }

  let pendingPublishDraft = null;

  const overlay = createWorkshopOverlay(host, {
    siteOrigin: SITE_ORIGIN,
    async onOfflineUninstall(workId) {
      if (workId === '__OPEN_PANEL__') {
        overlay.renderOfflineManager(loadLedger(host));
        return;
      }
      await executeUninstallWork(host, workId);
      overlay.renderOfflineManager(loadLedger(host));
    },
  });

  const detachBridge = attachHostBridge(host, overlay, {
    siteOrigin: SITE_ORIGIN,
    getPendingPublishDraft: () => pendingPublishDraft,
    clearPendingPublishDraft: () => {
      pendingPublishDraft = null;
    },
  });

  // 启动即应用已安装的头像替换与插画目录，并异步从酒馆本地磁盘回填缺失的 IndexedDB 头像 Blob
  const ledger = loadLedger(host);
  applyRuntimeMediaHooks(host, ledger);

  const hashesToHydrate = [
    ...(ledger.avatars?.extras || []).map(a => a.hash),
    ...loadSpiritLibrary(host)
      .map(s => String(s.spirit?.avatar || '').replace(/^avatar:/, ''))
      .filter(h => /^[0-9a-f]{64}$/i.test(h)),
  ];
  hydrateMissingPhoneBlobs(host, hashesToHydrate).catch(() => {});

  // 暴露干净的全局 API 给 0 楼【约战·开场建档】页面调用
  const api = {
    version: 1,
    siteOrigin: SITE_ORIGIN,
    open(opts = {}) {
      if (opts.draftPayload) pendingPublishDraft = opts.draftPayload;
      overlay.open(opts);
    },
    close() {
      overlay.close();
    },
    publishSpirit(spirit) {
      pendingPublishDraft = { type: 'spirit', spirit };
      overlay.open({ path: '/publish?from=card-spirit' });
    },
    publishSave(name, rawDraft) {
      const cleanDraft = sanitizeDraftForPublish(rawDraft);
      pendingPublishDraft = { type: 'save', save: { name: name || '开局存档', draft: cleanDraft } };
      overlay.open({ path: '/publish?from=card-save' });
    },
    getSpirits: () => loadSpiritLibrary(host),
    upsertLocalSpirit: sp => upsertLibrarySpirit(host, sp),
    removeLocalSpirit: libId => removeLibrarySpiritById(host, libId),
    getSaves: () => loadSavesStore(host),
    saveSlot: opts => upsertSaveSlot(host, opts),
    deleteSlot: slotId => deleteSaveSlot(host, slotId),
  };

  host.win.DALWorkshop = api;
  globalThis.DALWorkshop = api;

  // 注册酒馆助手脚本面板按钮（供非 0 楼聊天中途随时唤起创意工坊）
  try {
    if (typeof replaceScriptButtons === 'function') {
      replaceScriptButtons([{ name: '创意工坊', visible: true }]);
    }
    if (typeof eventOn === 'function' && typeof getButtonEvent === 'function') {
      eventOn(getButtonEvent('创意工坊'), () => api.open());
    }
  } catch {}

  host.win.__DAL_WORKSHOP_CLEANUP__ = () => {
    detachBridge();
  };
})();
