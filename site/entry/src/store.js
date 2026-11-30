// 已导入台账与备份世界书（「约战创意工坊·备份（勿删）」）：即使全局变量被清空，仍可从备份书完整还原原卡部件。

export const BACKUP_BOOK_NAME = '约战创意工坊·备份（勿删）';
const LEDGER_VAR = 'dal_workshop';
const LEDGER_LS = 'dal-workshop-ledger:v1';

function emptyLedger(cardVer = '1.6.0') {
  return {
    version: 1,
    cardVer,
    installed: {},
    avatars: { replacedDefaults: {}, extras: [] },
    cgs: [],
  };
}

export function loadLedger(host) {
  const fromVar = host.readGlobalVar(LEDGER_VAR, null);
  if (fromVar && typeof fromVar === 'object' && fromVar.installed) {
    return { ...emptyLedger(host.currentCardVersion()), ...fromVar };
  }
  try {
    const raw = host.win.localStorage?.getItem(LEDGER_LS);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && parsed.installed) {
        return { ...emptyLedger(host.currentCardVersion()), ...parsed };
      }
    }
  } catch {}
  return emptyLedger(host.currentCardVersion());
}

export async function saveLedger(host, ledger) {
  const next = { ...ledger, version: 1 };
  try {
    host.win.localStorage?.setItem(LEDGER_LS, JSON.stringify(next));
  } catch {}
  await host.writeGlobalVar(LEDGER_VAR, next);
  return next;
}

export async function stashOriginalBackup(host, backupKey, kind, originalPayload) {
  const entries = await host.ensureWorldbook(BACKUP_BOOK_NAME);
  const entryName = `[backup] ${kind}:${backupKey}`;
  if (entries.some(e => e.name === entryName)) return; // 只保存首次未污染的原版内容
  entries.push({
    name: entryName,
    enabled: false,
    strategy: { type: 'selective', keys: [] },
    position: { type: 'before_character_definition', order: 999 },
    content: JSON.stringify({ kind, backupKey, savedAt: Date.now(), payload: originalPayload }),
  });
  await host.saveWorldbook(BACKUP_BOOK_NAME, entries);
}

export async function popOriginalBackup(host, backupKey, kind) {
  const entries = await host.ensureWorldbook(BACKUP_BOOK_NAME);
  const entryName = `[backup] ${kind}:${backupKey}`;
  const idx = entries.findIndex(e => e.name === entryName);
  if (idx < 0) return null;
  const hit = entries[idx];
  entries.splice(idx, 1);
  await host.saveWorldbook(BACKUP_BOOK_NAME, entries);
  try {
    return JSON.parse(hit.content)?.payload ?? null;
  } catch {
    return null;
  }
}

export async function inspectCardMismatch(host, ledger) {
  const installedList = Object.values(ledger.installed || {});
  if (!installedList.length) return false;
  const curVer = host.currentCardVersion();
  if (ledger.cardVer && ledger.cardVer !== curVer) return true;
  // 抽查首条已装世界书或正则是否仍在当前角色卡中
  try {
    const books = await host.getCharBookNames();
    if (books.primary) {
      const wb = await host.ensureWorldbook(books.primary);
      const wbNames = new Set(wb.map(e => e.name));
      for (const item of installedList) {
        for (const rec of item.records || []) {
          if (rec.kind === 'entry' && rec.book === books.primary && rec.op === 'add' && !wbNames.has(rec.name)) {
            return true;
          }
        }
      }
    }
  } catch {}
  return false;
}
