// 宿主侧 postMessage 安全路由：严格核验 e.origin === siteOrigin 且 e.source === iframe.contentWindow。
import { buildImportPlan, executeImportPlan, executeUninstallWork } from './core.js';
import { inspectCardMismatch, loadLedger } from './store.js';

export function attachHostBridge(host, overlay, { siteOrigin, getPendingPublishDraft, clearPendingPublishDraft }) {
  const normalizedSiteOrigin = new URL(siteOrigin).origin;

  async function handleAction(action, payload = {}) {
    overlay.markConnected?.();
    if (action === 'status') {
      const ledger = loadLedger(host);
      const cardMismatch = await inspectCardMismatch(host, ledger);
      return {
        version: 1,
        cardVer: host.currentCardVersion(),
        cardMismatch,
        delegateOpen: host.isTauri,
        installed: ledger.installed || {},
      };
    }

    if (action === 'takePublishDraft') {
      const draft = getPendingPublishDraft();
      clearPendingPublishDraft();
      return draft || null;
    }

    if (action === 'openAuth') {
      const rawUrl = String(payload?.url || '');
      let parsed;
      try {
        parsed = new URL(rawUrl);
      } catch {
        throw new Error('无效的登录地址');
      }
      // 白名单死锁：仅放行 ${siteOrigin}/auth/ 路径，杜绝任意跳转滥用
      if (parsed.origin !== normalizedSiteOrigin || !parsed.pathname.startsWith('/auth/')) {
        throw new Error('登录地址不在工坊安全白名单内');
      }
      host.win.open(parsed.toString(), '_blank', 'noopener');
      return { ok: true };
    }

    if (action === 'importWork') {
      const workId = String(payload?.workId || '').trim();
      if (!workId) throw new Error('缺少作品 ID');
      const bundle = await host.fetchJson(`${normalizedSiteOrigin}/api/works/${encodeURIComponent(workId)}/bundle`);
      const plan = buildImportPlan(host, bundle, payload?.selectedOrds);

      if (plan.needsArmConfirm) {
        const lines = [`作品：${plan.work.title} (v${plan.work.version})，共 ${plan.parts.length} 个部件`];
        if (plan.hasCode) lines.push('包含可执行脚本或事件逻辑');
        if (plan.touchesCore) lines.push('会修改原卡核心规则或内置组件（将自动为你备份原内容）');
        if (plan.hasRemote) lines.push(`包含外部网络请求：${plan.remoteUrls.slice(0, 2).join(', ')}`);
        for (const c of plan.conflicts) lines.push(c);

        const ok = await overlay.confirmArmed({
          title: '确认写入角色卡',
          summaryLines: lines,
          actionLabel: '确认导入',
        });
        if (!ok) return { cancelled: true };
      }

      return executeImportPlan(host, plan);
    }

    if (action === 'importBatch') {
      const workIds = Array.isArray(payload?.workIds) ? payload.workIds.slice(0, 50) : [];
      if (!workIds.length) return { ok: true, count: 0 };
      const ok = await overlay.confirmArmed({
        title: '批量补齐 / 更新已导入作品',
        summaryLines: [`将依次重新同步 ${workIds.length} 件已记录的工坊作品至当前角色卡。`],
        actionLabel: '开始同步',
      });
      if (!ok) return { cancelled: true };
      let done = 0;
      for (const wid of workIds) {
        const bundle = await host.fetchJson(`${normalizedSiteOrigin}/api/works/${encodeURIComponent(wid)}/bundle`);
        const plan = buildImportPlan(host, bundle);
        await executeImportPlan(host, plan);
        done++;
      }
      return { ok: true, count: done };
    }

    if (action === 'uninstallWork') {
      const workId = String(payload?.workId || '').trim();
      const ledger = loadLedger(host);
      const inst = ledger.installed?.[workId];
      if (!inst) return { ok: true };
      const ok = await overlay.confirmArmed({
        title: `卸载「${inst.title || workId}」`,
        summaryLines: [
          `将移除该作品导入的 ${inst.records?.length || 0} 个部件并还原被替换的原卡内容。`,
          '若你手工修改过其中某条世界书，会自动保留为停用的【卸载留档】。',
        ],
        actionLabel: '确认卸载',
      });
      if (!ok) return { cancelled: true };
      return executeUninstallWork(host, workId);
    }

    throw new Error(`未知操作：${String(action)}`);
  }

  const onMessage = async e => {
    if (e.source !== overlay.contentWindow) return;
    if (e.origin !== normalizedSiteOrigin) return;
    const msg = e.data;
    if (!msg || msg.ns !== 'dal-workshop' || msg.dir !== 'req' || !msg.id) return;

    try {
      const result = await handleAction(msg.action, msg.payload || {});
      overlay.contentWindow?.postMessage({ ns: 'dal-workshop', dir: 'res', id: msg.id, ok: true, result }, normalizedSiteOrigin);
    } catch (err) {
      overlay.contentWindow?.postMessage(
        { ns: 'dal-workshop', dir: 'res', id: msg.id, ok: false, error: err?.message || '执行失败' },
        normalizedSiteOrigin,
      );
    }
  };

  host.win.addEventListener('message', onMessage);
  return () => host.win.removeEventListener('message', onMessage);
}
