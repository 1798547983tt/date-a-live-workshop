// 首页与分类瀑布流：零标语、零次要标签堆砌，卡片自己说明内容与状态。
import { esc, icon } from '../lib/dom.js';
import { api, qs } from '../lib/api.js';
import { buildHref, navigate } from '../lib/router.js';
import { SECTION_LABEL } from '/shared/parts.js';

export async function renderHome(container, state) {
  const { section, category, q, sort, page } = state;

  container.innerHTML = `<div class="ws-grid">${Array.from({ length: 6 }, () => '<div class="ws-skeleton"></div>').join('')}</div>`;

  let res;
  try {
    res = await api(`/api/works?${qs({ section, category, q, sort, page })}`);
  } catch (err) {
    container.innerHTML = `<div class="ws-empty"><p>${esc(err.message)}</p></div>`;
    return;
  }

  const items = res.items || [];
  if (!items.length) {
    const label = section ? SECTION_LABEL[section] || '当前分类' : q ? `「${q}」` : '工坊';
    container.innerHTML = `
      <div class="ws-empty">
        <p>${esc(label)}暂无作品</p>
        <a data-nav href="${esc(buildHref('/new', section ? { tab: section === 'art' ? 'art' : section === 'spirit' ? 'spirit' : 'file' } : {}))}" class="btn primary">
          ${icon('plus')}<span>发布作品</span>
        </a>
      </div>`;
    return;
  }

  const installedMap = state.hostStatus?.installed || {};

  const cardsHtml = items
    .map(w => {
      const inst = installedMap[w.id];
      let badge = '';
      if (inst) {
        const hasUpdate = Number(w.version) > Number(inst.version || 0);
        badge = hasUpdate
          ? `<span class="ws-card-badge is-code">可更新 v${w.version}</span>`
          : `<span class="ws-card-badge is-installed">已导入</span>`;
      } else if (w.codeFlag === 'remote') {
        badge = `<span class="ws-card-badge is-remote">含外链</span>`;
      } else if (w.codeFlag === 'code') {
        badge = `<span class="ws-card-badge is-code">含脚本</span>`;
      }

      const summary = w.summary || formatFallbackSummary(w);
      const href = buildHref(`/w/${encodeURIComponent(w.id)}`);

      return `
        <a data-nav href="${esc(href)}" class="ws-card">
          <div class="ws-card-media">
            <img src="${esc(w.cover)}" alt="${esc(w.title)}" loading="lazy">
            ${badge}
          </div>
          <div class="ws-card-body">
            <h2 class="ws-card-title">${esc(w.title)}</h2>
            <p class="ws-card-desc">${esc(summary)}</p>
            <div class="ws-card-meta">
              <span>${esc(w.author?.name || '匿名')}</span>
              <span>${w.downloads || 0} 导入 · ${w.likes || 0} 赞</span>
            </div>
          </div>
        </a>`;
    })
    .join('');

  const totalPages = Math.max(1, Math.ceil((res.total || 0) / (res.size || 24)));
  const pagerHtml =
    totalPages > 1
      ? `<div style="display:flex;justify-content:center;align-items:center;gap:10px;margin-top:24px">
          <button type="button" class="btn" data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''}>上一页</button>
          <span style="font-size:12.5px;color:var(--ink-2)">${page} / ${totalPages}</span>
          <button type="button" class="btn" data-page="${page + 1}" ${page >= totalPages ? 'disabled' : ''}>下一页</button>
        </div>`
      : '';

  container.innerHTML = `<div class="ws-grid">${cardsHtml}</div>${pagerHtml}`;

  container.querySelectorAll('[data-page]').forEach(btn => {
    btn.addEventListener('click', () => {
      const next = Number(btn.dataset.page);
      if (next >= 1 && next <= totalPages) {
        navigate('/', { query: { section, category, q, sort: sort === 'updated' ? '' : sort, page: next > 1 ? next : '' } });
      }
    });
  });
}

function formatFallbackSummary(w) {
  const names = (w.preview || []).map(p => p.name).filter(Boolean);
  if (!names.length) return `${w.partCount || 1} 项内容`;
  return names.slice(0, 3).join(' · ') + (w.partCount > 3 ? ` 等 ${w.partCount} 项` : '');
}
