// 闭合 Shadow DOM 全屏浮层：
// 1) 未打开时 display: none !important，杜绝透明遮罩吞点击
// 2) 深浅色同步零白闪；支持移动端 TauriTavern 物理返回键链式接管
// 3) 高风险写入（含可执行脚本 / 核心规则 / 卸载）弹出宿主原生 900ms 武装确认框，防网页伪造点击
// 4) 工坊站点离线时自动展示本地应急卸载面板

export function createWorkshopOverlay(host, { siteOrigin, onOfflineUninstall }) {
  const doc = host.win.document;
  const old = doc.getElementById('dal-workshop-host');
  if (old) old.remove();

  const hostEl = doc.createElement('div');
  hostEl.id = 'dal-workshop-host';
  if ('popover' in HTMLElement.prototype) {
    hostEl.setAttribute('popover', 'manual');
  }
  doc.body.appendChild(hostEl);

  const shadow = hostEl.attachShadow({ mode: 'closed' });

  const style = doc.createElement('style');
  style.textContent = `
    :host {
      position: fixed !important;
      inset: 0 !important;
      width: 100vw !important;
      height: 100dvh !important;
      margin: 0 !important;
      padding: 0 !important;
      border: 0 !important;
      z-index: 2147483000 !important;
      background: rgba(248, 246, 240, 0.86) !important;
      backdrop-filter: blur(10px) !important;
      display: none !important;
      font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
    }
    :host(.is-open) {
      display: flex !important;
      flex-direction: column !important;
    }
    .shell {
      position: relative;
      width: 100%;
      height: 100%;
      display: flex;
      flex-direction: column;
      background: #f8f6f0;
      color: #19191b;
    }
    .bar {
      height: 40px;
      padding: 0 14px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      background: #efeae0;
      border-bottom: 1px solid rgba(157, 128, 65, 0.28);
      font-size: 13px;
      flex-shrink: 0;
    }
    .bar-actions { display: flex; align-items: center; gap: 8px; }
    .bar-btn {
      height: 28px;
      padding: 0 10px;
      border-radius: 4px;
      border: 1px solid rgba(157, 128, 65, 0.4);
      background: #fffefb;
      color: #19191b;
      font-size: 12px;
      cursor: pointer;
    }
    .bar-btn:hover { border-color: #9d8041; background: #f8f6f0; }
    iframe {
      flex: 1;
      width: 100%;
      border: 0;
      background: #f8f6f0;
    }
    .offline {
      display: none;
      flex: 1;
      padding: 32px 20px;
      max-width: 560px;
      margin: 0 auto;
      width: 100%;
      box-sizing: border-box;
      overflow-y: auto;
    }
    .offline.is-visible { display: block; }
    .modal-mask {
      position: absolute;
      inset: 0;
      background: rgba(18, 17, 15, 0.56);
      display: none;
      place-items: center;
      padding: 16px;
      z-index: 20;
    }
    .modal-mask.is-open { display: grid; }
    .modal {
      width: min(440px, 100%);
      padding: 18px 20px;
      border-radius: 8px;
      background: #fffefb;
      color: #19191b;
      border: 1px solid rgba(157, 128, 65, 0.45);
      box-shadow: 0 20px 52px rgba(15, 13, 10, 0.3);
      font-size: 13.5px;
      line-height: 1.6;
    }
    .modal h3 { margin: 0 0 8px; font-size: 16px; }
    .modal ul { margin: 8px 0 14px; padding-left: 18px; color: #504d46; font-size: 13px; }
    .modal-foot { display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px; }
    .btn-primary {
      height: 34px;
      padding: 0 14px;
      border-radius: 4px;
      border: 1px solid #1c1c1f;
      background: #1c1c1f;
      color: #f6f3eb;
      font-weight: 600;
      cursor: pointer;
    }
    .btn-primary:disabled { opacity: 0.4; cursor: not-allowed; }
  `;

  const wrap = doc.createElement('div');
  wrap.className = 'shell';
  wrap.innerHTML = `
    <div class="bar">
      <span style="font-weight:600;letter-spacing:-0.01em">约会大作战 · 创意工坊</span>
      <div class="bar-actions">
        <button type="button" class="bar-btn" data-local-mgr>本地应急管理</button>
        <button type="button" class="bar-btn" data-close>关闭 (Esc)</button>
      </div>
    </div>
    <iframe title="约会大作战创意工坊" allow="clipboard-write"></iframe>
    <div class="offline"></div>
    <div class="modal-mask"><div class="modal"></div></div>
  `;
  shadow.append(style, wrap);

  const iframe = wrap.querySelector('iframe');
  const offlineBox = wrap.querySelector('.offline');
  const modalMask = wrap.querySelector('.modal-mask');
  const modalCard = wrap.querySelector('.modal');

  let isOpen = false;
  let prevBackHandler = null;

  function buildEmbedUrl(subPath = '/') {
    const u = new URL(subPath, siteOrigin);
    u.searchParams.set('embed', '1');
    const stOrigin =
      host.win.location?.origin && host.win.location.origin !== 'null'
        ? host.win.location.origin
        : `${host.win.location?.protocol || 'http:'}//${host.win.location?.host || 'localhost'}`;
    u.searchParams.set('st', stOrigin);
    return u.toString();
  }

  function open(opts = {}) {
    const targetPath = opts.path || '/';
    const url = buildEmbedUrl(targetPath);
    offlineBox.classList.remove('is-visible');
    iframe.style.display = 'block';
    if (!iframe.src || opts.path || opts.reload) {
      iframe.src = url;
    }
    hostEl.classList.add('is-open');
    try {
      hostEl.showPopover?.();
    } catch {}
    isOpen = true;

    // TauriTavern 兼容点 4：链式接管移动端返回键
    if (host.isTauri) {
      prevBackHandler = host.win.__TAURITAVERN_HANDLE_BACK__;
      host.win.__TAURITAVERN_HANDLE_BACK__ = () => {
        if (isOpen) {
          close();
          return true;
        }
        return typeof prevBackHandler === 'function' ? prevBackHandler() : false;
      };
    }
  }

  function close() {
    isOpen = false;
    modalMask.classList.remove('is-open');
    hostEl.classList.remove('is-open');
    try {
      hostEl.hidePopover?.();
    } catch {}
    if (host.isTauri && prevBackHandler !== null) {
      host.win.__TAURITAVERN_HANDLE_BACK__ = prevBackHandler;
      prevBackHandler = null;
    }
  }

  function renderOfflineManager(ledger) {
    iframe.style.display = 'none';
    offlineBox.classList.add('is-visible');
    const list = Object.values(ledger.installed || {});
    offlineBox.innerHTML = `
      <h3 style="margin:0 0 8px;font-size:17px">本地已安装作品应急管理</h3>
      <p style="margin:0 0 16px;color:#9ca3af;font-size:13px">即使工坊网站维护或断网，你也可以在此随时卸载本地已安装的扩展并还原原卡。</p>
      ${
        list.length
          ? list
              .map(
                it => `
            <div style="padding:12px;border:1px solid rgba(255,255,255,0.1);border-radius:8px;margin-bottom:8px;display:flex;justify-content:space-between;align-items:center;gap:12px">
              <div>
                <div style="font-weight:600">${escHtml(it.title || it.workId)}</div>
                <div style="font-size:12px;color:#9ca3af">v${it.version || 1} · ${it.records?.length || 0} 个部件</div>
              </div>
              <button type="button" class="bar-btn" data-off-uninst="${escHtml(it.workId)}" style="color:#f87171">卸载并还原</button>
            </div>`,
              )
              .join('')
          : `<div style="color:#9ca3af;font-size:13px">当前没有已安装的工坊扩展。</div>`
      }
      <div style="margin-top:16px">
        <button type="button" class="bar-btn" data-back-iframe>返回在线工坊</button>
      </div>
    `;

    offlineBox.querySelector('[data-back-iframe]')?.addEventListener('click', () => {
      offlineBox.classList.remove('is-visible');
      iframe.style.display = 'block';
    });
    offlineBox.querySelectorAll('[data-off-uninst]').forEach(btn => {
      btn.addEventListener('click', async () => {
        await onOfflineUninstall?.(btn.dataset.offUninst);
      });
    });
  }

  /** 900ms 防误触武装确认框（用于含脚本/外链/改核心规则/冲突/卸载） */
  function confirmArmed({ title, summaryLines = [], actionLabel = '确认执行' }) {
    return new Promise(resolve => {
      modalCard.innerHTML = `
        <h3>${escHtml(title)}</h3>
        <ul>${summaryLines.map(l => `<li>${escHtml(l)}</li>`).join('')}</ul>
        <div class="modal-foot">
          <button type="button" class="bar-btn" data-m-cancel>取消</button>
          <button type="button" class="btn-primary" data-m-ok disabled>${escHtml(actionLabel)} (准备中…)</button>
        </div>
      `;
      const okBtn = modalCard.querySelector('[data-m-ok]');
      const cancelBtn = modalCard.querySelector('[data-m-cancel]');
      modalMask.classList.add('is-open');

      const armTimer = setTimeout(() => {
        okBtn.disabled = false;
        okBtn.textContent = actionLabel;
      }, 900);

      const finish = val => {
        clearTimeout(armTimer);
        modalMask.classList.remove('is-open');
        resolve(val);
      };
      cancelBtn.onclick = () => finish(false);
      okBtn.onclick = () => {
        if (!okBtn.disabled) finish(true);
      };
    });
  }

  wrap.querySelector('[data-close]').addEventListener('click', close);
  wrap.querySelector('[data-local-mgr]').addEventListener('click', () => {
    onOfflineUninstall?.('__OPEN_PANEL__');
  });

  host.win.addEventListener('keydown', e => {
    if (isOpen && e.key === 'Escape' && !modalMask.classList.contains('is-open')) {
      close();
    }
  });

  return {
    open,
    close,
    get contentWindow() {
      return iframe.contentWindow;
    },
    confirmArmed,
    renderOfflineManager,
  };
}

function escHtml(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
