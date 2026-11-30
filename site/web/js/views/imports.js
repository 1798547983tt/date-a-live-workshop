// 已导入与我的作品管理：在酒馆内支持换新卡后一键补齐重装、版本检查与单品卸载；登录后查看我的发布与点赞。
import { $, $$, esc, icon, toast } from '../lib/dom.js';
import { api } from '../lib/api.js';
import { authState, openLoginDialog, logout, refreshMe } from '../lib/auth.js';
import { callHost, embedded } from '../lib/bridge.js';
import { buildHref } from '../lib/router.js';

export async function renderImports(container, appCtx) {
  await appCtx.refreshHostStatus();
  if (authState.user) await refreshMe();

  const installedObj = appCtx.hostStatus?.installed || {};
  const installedList = Object.values(installedObj);

  // 检查远端是否有新版本
  let updateMap = new Map();
  if (installedList.length) {
    try {
      const chk = await api('/api/works/check-updates', {
        method: 'POST',
        body: { items: installedList.map(x => ({ workId: x.workId, version: x.version })) },
      });
      updateMap = new Map((chk.updates || []).map(u => [u.workId, u.latestVersion]));
    } catch {}
  }

  const cardUpgraded = appCtx.hostStatus?.cardMismatch === true;

  container.innerHTML = `
    <div class="ws-studio">
      ${
        embedded
          ? `<section class="ws-panel">
              <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px">
                <div>
                  <div style="font-weight:600;font-size:15px">当前角色卡已导入 (${installedList.length})</div>
                  ${
                    cardUpgraded
                      ? `<div style="color:var(--warn);font-size:12.5px;margin-top:2px">检测到角色卡版本已更换，可一键把已导入的扩展重新写入新卡。</div>`
                      : ''
                  }
                </div>
                ${
                  installedList.length
                    ? `<button type="button" class="btn primary" id="btnReinstallAll">一键补齐 / 更新全部</button>`
                    : ''
                }
              </div>

              ${
                installedList.length
                  ? `<div class="ws-list-rows">
                      ${installedList
                        .map(item => {
                          const latest = updateMap.get(item.workId);
                          return `
                          <div class="ws-list-item">
                            <div>
                              <a data-nav href="${esc(buildHref(`/w/${item.workId}`))}" style="font-weight:500">${esc(item.title || item.workId)}</a>
                              <div style="font-size:12px;color:var(--ink-3)">
                                已装 v${item.version || 1}${latest ? ` · <span style="color:var(--warn)">可升至 v${latest}</span>` : ''}
                              </div>
                            </div>
                            <div style="display:flex;gap:8px">
                              ${latest ? `<button type="button" class="btn primary" data-up-work="${esc(item.workId)}">更新</button>` : ''}
                              <button type="button" class="btn danger" data-uninst-work="${esc(item.workId)}">卸载</button>
                            </div>
                          </div>`;
                        })
                        .join('')}
                    </div>`
                  : `<div style="color:var(--ink-3);font-size:13px">尚未向当前角色卡导入任何工坊作品。</div>`
              }
            </section>`
          : `<div class="ws-notice">在酒馆内从角色卡封面打开「创意工坊」时，这里会列出本卡已安装的模组并支持一键卸载或换卡重装。</div>`
      }

      <section class="ws-panel">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px">
          <div style="font-weight:600;font-size:15px">创作者空间</div>
          ${
            authState.user
              ? `<div style="display:flex;align-items:center;gap:10px">
                  <span style="font-size:12.5px;color:var(--ink-2)">${esc(authState.user.name)} · 上传额度 ${authState.user.maxUploadMb} MB</span>
                  <button type="button" class="btn" id="btnLogoutMe">退出登录</button>
                </div>`
              : `<button type="button" class="btn primary" id="btnLoginMe">登录创作者账号</button>`
          }
        </div>

        ${
          authState.user
            ? `
              <div style="font-size:13px;color:var(--ink-2);font-weight:500">我发布的作品 (${authState.works.length})</div>
              ${
                authState.works.length
                  ? `<div class="ws-list-rows">
                      ${authState.works
                        .map(
                          w => `
                        <div class="ws-list-item">
                          <div>
                            <a data-nav href="${esc(buildHref(`/w/${w.id}`))}" style="font-weight:500">${esc(w.title)}</a>
                            <span style="font-size:12px;color:var(--ink-3);margin-left:8px">v${w.version} · ${w.status === 'published' ? '公开中' : '已撤回'} · ${w.downloads} 导入</span>
                          </div>
                          <a data-nav href="${esc(buildHref(`/w/${w.id}/edit`))}" class="btn">更新</a>
                        </div>`,
                        )
                        .join('')}
                    </div>`
                  : `<div style="color:var(--ink-3);font-size:13px">暂未发布作品。</div>`
              }

              <div style="font-size:13px;color:var(--ink-2);font-weight:500;margin-top:6px">我赞过的作品 (${authState.likes.length})</div>
              ${
                authState.likes.length
                  ? `<div class="ws-list-rows">
                      ${authState.likes
                        .map(
                          w => `
                        <div class="ws-list-item">
                          <a data-nav href="${esc(buildHref(`/w/${w.id}`))}" style="font-weight:500">${esc(w.title)}</a>
                          <span style="font-size:12px;color:var(--ink-3)">${esc(w.author?.name || '')}</span>
                        </div>`,
                        )
                        .join('')}
                    </div>`
                  : `<div style="color:var(--ink-3);font-size:13px">暂无点赞记录。</div>`
              }`
            : `<div style="color:var(--ink-3);font-size:13px">浏览与导入无需登录；登录后可发布作品、管理版本和同步点赞列表。</div>`
        }
      </section>
    </div>`;

  $('#btnLoginMe', container)?.addEventListener('click', async () => {
    await openLoginDialog();
    await renderImports(container, appCtx);
  });

  $('#btnLogoutMe', container)?.addEventListener('click', async () => {
    await logout();
    await renderImports(container, appCtx);
  });

  $('#btnReinstallAll', container)?.addEventListener('click', async () => {
    const btn = $('#btnReinstallAll', container);
    btn.disabled = true;
    try {
      const workIds = installedList.map(x => x.workId);
      const res = await callHost('importBatch', { workIds });
      if (!res?.cancelled) {
        toast(`已完成 ${workIds.length} 项扩展同步`);
        await renderImports(container, appCtx);
      }
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  $$('[data-up-work]', container).forEach(btn => {
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        const res = await callHost('importWork', { workId: btn.dataset.upWork });
        if (!res?.cancelled) {
          toast('已更新');
          await renderImports(container, appCtx);
        }
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    };
  });

  $$('[data-uninst-work]', container).forEach(btn => {
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        const res = await callHost('uninstallWork', { workId: btn.dataset.uninstWork });
        if (!res?.cancelled) {
          toast('已卸载');
          await renderImports(container, appCtx);
        }
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    };
  });
}
