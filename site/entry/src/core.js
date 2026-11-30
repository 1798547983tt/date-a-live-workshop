// 原子导入、冲突检测、原卡备份与安全卸载引擎（覆盖全部 7 种部件：spirit / save / avatar / cg / entry / regex / script）。
import { checkTargetGuard, hashInput, isCoreTarget } from '../../shared/parts.js';
import { applyRuntimeMediaHooks, persistDualImage } from './media.js';
import { removeSavesByWork, upsertSaveSlot } from './saves.js';
import { removeLibrarySpiritsByWork, upsertLibrarySpirit } from './spirits.js';
import { loadLedger, popOriginalBackup, saveLedger, stashOriginalBackup } from './store.js';

function fnvHash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

const localPartSig = (kind, data) => fnvHash(hashInput(kind, data));

/** 预检导入包：检查保护槽位、统计变更、识别可执行脚本或核心规则触碰，决定是否需要高优确认框 */
export function buildImportPlan(host, bundle, selectedOrds = null) {
  if (!bundle?.work?.id || !Array.isArray(bundle.parts)) {
    throw new Error('作品数据包格式不完整');
  }
  const chosenSet = Array.isArray(selectedOrds) && selectedOrds.length ? new Set(selectedOrds.map(Number)) : null;
  const parts = bundle.parts.filter(p => !chosenSet || chosenSet.has(Number(p.ord)));
  if (!parts.length) {
    throw new Error('未选择任何可导入部件');
  }

  let hasCode = false;
  let hasRemote = false;
  let touchesCore = false;
  const remoteUrls = new Set();

  for (const p of parts) {
    const checkKey = p.targetKey || (p.kind === 'entry' ? p.data?.name : p.kind === 'script' ? p.data?.id : p.data?.script_name);
    checkTargetGuard(p.kind, p.op, checkKey, p.data?.name);
    if (p.codeFlag === 'code' || p.kind === 'script') hasCode = true;
    if (p.codeFlag === 'remote') hasRemote = true;
    for (const u of p.remoteUrls || []) remoteUrls.add(u);
    if (p.core || isCoreTarget(p.kind, p.op, p.targetKey || '', p.targetName || '')) {
      touchesCore = true;
    }
  }

  const ledger = loadLedger(host);
  const conflicts = [];
  for (const [otherId, inst] of Object.entries(ledger.installed || {})) {
    if (otherId === bundle.work.id) continue;
    for (const rec of inst.records || []) {
      if (rec.op !== 'add' && parts.some(p => p.kind === rec.kind && p.targetKey && p.targetKey === rec.targetKey)) {
        conflicts.push(`与已装作品「${inst.title}」共同修改了「${rec.name}」`);
      }
    }
  }

  const needsArmConfirm = hasCode || hasRemote || touchesCore || conflicts.length > 0;
  return {
    work: bundle.work,
    parts,
    images: bundle.images || {},
    hasCode,
    hasRemote,
    touchesCore,
    remoteUrls: [...remoteUrls],
    conflicts,
    needsArmConfirm,
  };
}

/** 执行原子导入 */
export async function executeImportPlan(host, plan) {
  const { work, parts, images } = plan;
  const ledger = loadLedger(host);

  // 若此前已装同作品旧版本，先干净移除旧记录再覆盖写入新版本
  if (ledger.installed[work.id]) {
    await executeUninstallWork(host, work.id, { silent: true });
  }
  const freshLedger = loadLedger(host);

  // 1. 先双写关联图片（酒馆本地磁盘 + 小手机 IndexedDB）
  const uploadedPaths = {};
  for (const [hash, b64] of Object.entries(images || {})) {
    uploadedPaths[hash] = await persistDualImage(host, hash, b64, work.title);
  }

  const records = [];
  const books = await host.getCharBookNames();
  const targetBook =
    work.wbMode === 'separate'
      ? work.bookName || `约战工坊·${work.title}`
      : books.primary || `约会大作战·工坊世界书`;

  let wbEntries = null;
  let wbDirty = false;
  const ensureWbLoaded = async () => {
    if (!wbEntries) wbEntries = await host.ensureWorldbook(targetBook);
    return wbEntries;
  };

  let regexList = null;
  let regexDirty = false;
  const ensureRegexLoaded = async () => {
    if (!regexList) regexList = await host.getCharRegexes();
    return regexList;
  };

  let scriptList = null;
  let scriptDirty = false;
  const ensureScriptLoaded = async () => {
    if (!scriptList) scriptList = await host.getCharScripts();
    return scriptList;
  };

  for (const p of parts) {
    if (p.kind === 'spirit') {
      const avHash = String(p.data?.avatar || '').replace(/^avatar:/, '');
      const diskAvatar = uploadedPaths[avHash] || (/^[0-9a-f]{64}$/i.test(avHash) ? `/user/images/dal-workshop/${avHash}.webp` : '');
      await upsertLibrarySpirit(host, p.data, {
        workId: work.id,
        workVersion: work.version,
        diskAvatar,
      });
      records.push({ kind: 'spirit', op: 'add', name: p.name });
      continue;
    }

    if (p.kind === 'save') {
      await upsertSaveSlot(host, {
        name: p.data?.name || work.title,
        draft: p.data?.draft,
        workId: work.id,
      });
      records.push({ kind: 'save', op: 'add', name: p.name });
      continue;
    }

    if (p.kind === 'avatar') {
      const d = p.data;
      const diskPath = uploadedPaths[d.image] || `/user/images/dal-workshop/${d.image}.webp`;
      if (p.op === 'replace') {
        const prev = freshLedger.avatars.replacedDefaults[d.roleName] || null;
        await stashOriginalBackup(host, d.roleName, 'avatar', { prev });
        freshLedger.avatars.replacedDefaults[d.roleName] = diskPath;
        records.push({ kind: 'avatar', op: 'replace', targetKey: d.roleName, name: p.name, diskPath });
      } else {
        freshLedger.avatars.extras = (freshLedger.avatars.extras || []).filter(
          x => !(x.workId === work.id && x.roleName === d.roleName && x.variant === d.variant),
        );
        freshLedger.avatars.extras.push({
          workId: work.id,
          roleName: d.roleName,
          variant: d.variant || '工坊',
          hash: d.image,
          avatarId: `avatar:${d.image}`,
          diskPath,
        });
        records.push({ kind: 'avatar', op: 'add', name: p.name, hash: d.image });
      }
      continue;
    }

    if (p.kind === 'cg') {
      const d = p.data;
      const diskPath = uploadedPaths[d.image] || `/user/images/dal-workshop/${d.image}.webp`;
      freshLedger.cgs = (freshLedger.cgs || []).filter(x => x.id !== d.id);
      freshLedger.cgs.push({ ...d, workId: work.id, diskPath });
      records.push({ kind: 'cg', op: p.op, id: d.id, name: p.name });
      continue;
    }

    if (p.kind === 'entry') {
      // replace / disable 始终作用在角色主世界书，add 按 wbMode 写入主书或独立书
      const isMainEdit = p.op !== 'add' && books.primary && targetBook !== books.primary;
      const list = isMainEdit ? await host.ensureWorldbook(books.primary) : await ensureWbLoaded();

      if (p.op === 'add') {
        const idx = list.findIndex(e => e.name === p.data.name);
        if (idx >= 0) list[idx] = { ...list[idx], ...p.data };
        else list.push({ ...p.data });
        wbDirty = true;
        records.push({
          kind: 'entry',
          op: 'add',
          book: targetBook,
          name: p.data.name,
          installedSig: localPartSig('entry', p.data),
        });
      } else {
        const hitIdx = list.findIndex(e => e.name === p.targetKey || e.name === p.targetName);
        if (hitIdx >= 0) {
          const cur = list[hitIdx];
          await stashOriginalBackup(host, p.targetKey, 'entry', cur);
          if (p.op === 'disable') {
            list[hitIdx] = { ...cur, enabled: false };
          } else {
            // 保留玩家当前对该条目的开关状态（契约铁律）
            const keepEnabled = typeof cur.enabled === 'boolean' ? cur.enabled : p.data.enabled;
            list[hitIdx] = { ...cur, ...p.data, enabled: keepEnabled };
          }
          if (isMainEdit) await host.saveWorldbook(books.primary, list);
          else wbDirty = true;
          records.push({
            kind: 'entry',
            op: p.op,
            book: isMainEdit ? books.primary : targetBook,
            targetKey: p.targetKey,
            name: list[hitIdx].name,
            installedSig: p.op === 'replace' ? localPartSig('entry', list[hitIdx]) : null,
          });
        }
      }
      continue;
    }

    if (p.kind === 'regex') {
      const list = await ensureRegexLoaded();
      if (p.op === 'add') {
        const idx = list.findIndex(r => r.id === p.data.id || r.script_name === p.data.script_name);
        if (idx >= 0) list[idx] = { ...list[idx], ...p.data };
        else list.push({ ...p.data });
        regexDirty = true;
        records.push({
          kind: 'regex',
          op: 'add',
          id: p.data.id,
          name: p.data.script_name,
          installedSig: localPartSig('regex', p.data),
        });
      } else {
        const hitIdx = list.findIndex(r => r.id === p.targetKey || r.script_name === p.targetAlt || r.script_name === p.targetName);
        if (hitIdx >= 0) {
          await stashOriginalBackup(host, p.targetKey, 'regex', list[hitIdx]);
          if (p.op === 'disable') list[hitIdx] = { ...list[hitIdx], enabled: false };
          else list[hitIdx] = { ...list[hitIdx], ...p.data };
          regexDirty = true;
          records.push({
            kind: 'regex',
            op: p.op,
            targetKey: p.targetKey,
            id: list[hitIdx].id,
            name: list[hitIdx].script_name,
            installedSig: p.op === 'replace' ? localPartSig('regex', list[hitIdx]) : null,
          });
        }
      }
      continue;
    }

    if (p.kind === 'script') {
      const list = await ensureScriptLoaded();
      if (p.op === 'add') {
        const node = { type: 'script', ...p.data };
        const idx = list.findIndex(s => s.id === p.data.id || s.name === p.data.name);
        if (idx >= 0) list[idx] = { ...list[idx], ...node };
        else list.push(node);
        scriptDirty = true;
        records.push({
          kind: 'script',
          op: 'add',
          id: p.data.id,
          name: p.data.name,
          installedSig: localPartSig('script', p.data),
        });
      } else {
        const hitIdx = list.findIndex(s => s.id === p.targetKey || s.name === p.targetAlt || s.name === p.targetName);
        if (hitIdx >= 0) {
          await stashOriginalBackup(host, p.targetKey, 'script', list[hitIdx]);
          if (p.op === 'disable') list[hitIdx] = { ...list[hitIdx], enabled: false };
          else list[hitIdx] = { ...list[hitIdx], ...p.data, data: list[hitIdx].data || p.data.data || {} };
          scriptDirty = true;
          records.push({
            kind: 'script',
            op: p.op,
            targetKey: p.targetKey,
            id: list[hitIdx].id,
            name: list[hitIdx].name,
            installedSig: p.op === 'replace' ? localPartSig('script', list[hitIdx]) : null,
          });
        }
      }
    }
  }

  if (wbDirty && wbEntries) {
    await host.saveWorldbook(targetBook, wbEntries);
    if (work.wbMode === 'separate') {
      await host.bindAdditionalBook(targetBook);
    }
  }
  if (regexDirty && regexList) await host.saveCharRegexes(regexList);
  if (scriptDirty && scriptList) await host.saveCharScripts(scriptList);

  freshLedger.cardVer = host.currentCardVersion();
  freshLedger.installed[work.id] = {
    workId: work.id,
    title: work.title,
    version: work.version,
    wbMode: work.wbMode || 'merge',
    bookName: work.wbMode === 'separate' ? targetBook : null,
    installedAt: Date.now(),
    records,
  };

  await saveLedger(host, freshLedger);
  applyRuntimeMediaHooks(host, freshLedger);
  host.notifyCardChanged({ scope: 'import', workId: work.id });
  return { ok: true, count: records.length };
}

/** 安全卸载：还原替换/停用项；若玩家导入后自行改动过某条目，自动转为停用的【卸载留档】绝不误删心血 */
export async function executeUninstallWork(host, workId, { silent = false } = {}) {
  const ledger = loadLedger(host);
  const inst = ledger.installed?.[workId];
  if (!inst) return { ok: true, skipped: true };

  await removeLibrarySpiritsByWork(host, workId);
  await removeSavesByWork(host, workId);

  ledger.avatars.extras = (ledger.avatars.extras || []).filter(x => x.workId !== workId);
  ledger.cgs = (ledger.cgs || []).filter(x => x.workId !== workId);

  const bookCache = new Map();
  const dirtyBooks = new Set();
  const loadBookCached = async name => {
    if (!bookCache.has(name)) bookCache.set(name, await host.ensureWorldbook(name));
    return bookCache.get(name);
  };

  let regexList = null;
  let regexDirty = false;
  let scriptList = null;
  let scriptDirty = false;

  for (const rec of inst.records || []) {
    if (rec.kind === 'avatar' && rec.op === 'replace') {
      const backup = await popOriginalBackup(host, rec.targetKey, 'avatar');
      if (backup?.prev) ledger.avatars.replacedDefaults[rec.targetKey] = backup.prev;
      else delete ledger.avatars.replacedDefaults[rec.targetKey];
      continue;
    }

    if (rec.kind === 'entry' && rec.book) {
      const list = await loadBookCached(rec.book);
      if (rec.op === 'add') {
        const idx = list.findIndex(e => e.name === rec.name);
        if (idx >= 0) {
          const curSig = localPartSig('entry', list[idx]);
          if (rec.installedSig && curSig !== rec.installedSig) {
            list[idx] = { ...list[idx], enabled: false, name: `【卸载留档】${list[idx].name}` };
          } else {
            list.splice(idx, 1);
          }
          dirtyBooks.add(rec.book);
        }
      } else {
        const backup = await popOriginalBackup(host, rec.targetKey, 'entry');
        const idx = list.findIndex(e => e.name === rec.name || e.name === rec.targetKey);
        if (idx >= 0 && backup) {
          const curSig = localPartSig('entry', list[idx]);
          if (rec.op === 'replace' && rec.installedSig && curSig !== rec.installedSig) {
            list.push({ ...list[idx], enabled: false, name: `【卸载留档】${list[idx].name}` });
          }
          list[idx] = backup;
          dirtyBooks.add(rec.book);
        }
      }
      continue;
    }

    if (rec.kind === 'regex') {
      if (!regexList) regexList = await host.getCharRegexes();
      if (rec.op === 'add') {
        const idx = regexList.findIndex(r => r.id === rec.id || r.script_name === rec.name);
        if (idx >= 0) {
          regexList.splice(idx, 1);
          regexDirty = true;
        }
      } else {
        const backup = await popOriginalBackup(host, rec.targetKey, 'regex');
        const idx = regexList.findIndex(r => r.id === rec.id || r.id === rec.targetKey);
        if (idx >= 0 && backup) {
          regexList[idx] = backup;
          regexDirty = true;
        }
      }
      continue;
    }

    if (rec.kind === 'script') {
      if (!scriptList) scriptList = await host.getCharScripts();
      if (rec.op === 'add') {
        const idx = scriptList.findIndex(s => s.id === rec.id || s.name === rec.name);
        if (idx >= 0) {
          scriptList.splice(idx, 1);
          scriptDirty = true;
        }
      } else {
        const backup = await popOriginalBackup(host, rec.targetKey, 'script');
        const idx = scriptList.findIndex(s => s.id === rec.id || s.id === rec.targetKey);
        if (idx >= 0 && backup) {
          scriptList[idx] = backup;
          scriptDirty = true;
        }
      }
    }
  }

  for (const bName of dirtyBooks) {
    await host.saveWorldbook(bName, bookCache.get(bName));
  }
  if (inst.wbMode === 'separate' && inst.bookName) {
    await host.unbindAdditionalBook(inst.bookName);
  }
  if (regexDirty && regexList) await host.saveCharRegexes(regexList);
  if (scriptDirty && scriptList) await host.saveCharScripts(scriptList);

  delete ledger.installed[workId];
  await saveLedger(host, ledger);
  applyRuntimeMediaHooks(host, ledger);
  if (!silent) host.notifyCardChanged({ scope: 'uninstall', workId });
  return { ok: true };
}
