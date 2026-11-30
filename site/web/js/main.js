// 创意工坊单页主控外壳：左侧目录栏、顶栏实时检索、移动端横向胶囊导航、深浅色切换、宿主桥接握手。
import { $, $$, esc, icon } from './lib/dom.js';
import { api } from './lib/api.js';
import { authState, initAuth, onAuthChange, openLoginDialog } from './lib/auth.js';
import { callHost, embedded } from './lib/bridge.js';
import { buildHref, currentRoute, navigate, onRouteChange } from './lib/router.js';
import { renderAdmin } from './views/admin.js';
import { renderHome } from './views/home.js';
import { renderImports } from './views/imports.js';
import { renderOriginal } from './views/original.js';
import { renderStudio } from './views/studio.js';
import { renderWork } from './views/work.js';
import { SECTION_LABEL, SECTION_ORDER, WB_CATEGORIES } from '/shared/parts.js';

const SECTION_ICONS = {
  spirit: 'user',
  save: 'bookmark',
  art: 'image',
  worldbook: 'book',
  regex: 'code',
  script: 'terminal',
};

const appCtx = {
  stats: null,
  hostStatus: null,
  async refreshStats() {
    appCtx.stats = await api('/api/stats').catch(() => null);
  },
  async refreshHostStatus() {
    if (!embedded) return null;
    try {
      const res = await callHost('status', {}, 6000);
      appCtx.hostStatus = res || null;
      authState.bridge = res || null;
      return res;
    } catch {
      return null;
    }
  },
};

let searchDebounce = null;

function renderChrome() {
  const { pathname, query } = currentRoute();
  const activeSection = pathname === '/' ? query.get('section') || '' : '';
  const activeCategory = pathname === '/' ? query.get('category') || '' : '';
  const activeSort = query.get('sort') || 'updated';
  const activeQ = query.get('q') || '';
  const secCounts = appCtx.stats?.sections || {};
  const installedCount = Object.keys(appCtx.hostStatus?.installed || {}).length;

  // 1. 左侧桌面目录（Linear / Apple Notes 风格）
  const sidebar = $('#sidebar');
  sidebar.innerHTML = `
    <a data-nav href="${esc(buildHref('/'))}" class="ws-brand">
      <span class="ws-brand-mark">${icon('spark')}</span>
      <span>约战 · 创意工坊</span>
    </a>

    <nav class="ws-nav-group" aria-label="主分类">
      <a data-nav href="${esc(buildHref('/'))}" class="ws-nav-item ${pathname === '/' && !activeSection ? 'is-active' : ''}">
        <span class="ws-nav-left">${icon('grid')}<span>全部作品</span></span>
        <span class="ws-nav-count">${appCtx.stats?.works ?? ''}</span>
      </a>
      ${SECTION_ORDER.map(sec => {
        const isAct = pathname === '/' && activeSection === sec;
        const subCats =
          sec === 'worldbook' && isAct
            ? WB_CATEGORIES.map(
                cat => `
              <a data-nav href="${esc(buildHref('/', { section: 'worldbook', category: cat }))}" class="ws-nav-item is-sub ${activeCategory === cat ? 'is-active' : ''}">
                <span class="ws-nav-left"><span>${esc(cat)}</span></span>
                <span class="ws-nav-count">${appCtx.stats?.categories?.[cat] ?? ''}</span>
              </a>`,
              ).join('')
            : '';
        return `
          <a data-nav href="${esc(buildHref('/', { section: sec }))}" class="ws-nav-item ${isAct && !activeCategory ? 'is-active' : ''}">
            <span class="ws-nav-left">${icon(SECTION_ICONS[sec])}<span>${esc(SECTION_LABEL[sec])}</span></span>
            <span class="ws-nav-count">${secCounts[sec] ?? ''}</span>
          </a>${subCats}`;
      }).join('')}
    </nav>

    <div class="ws-nav-sep"></div>

    <nav class="ws-nav-group" aria-label="工具与管理">
      <a data-nav href="${esc(buildHref('/imports'))}" class="ws-nav-item ${pathname === '/imports' ? 'is-active' : ''}">
        <span class="ws-nav-left">${icon('download')}<span>${embedded ? '已导入与我的' : '我的空间'}</span></span>
        <span class="ws-nav-count">${installedCount || ''}</span>
      </a>
      <a data-nav href="${esc(buildHref('/original'))}" class="ws-nav-item ${pathname === '/original' ? 'is-active' : ''}">
        <span class="ws-nav-left">${icon('book')}<span>原版目录</span></span>
        <span class="ws-nav-count">${esc(appCtx.stats?.original?.label || 'v1.6')}</span>
      </a>
      ${
        authState.user?.role === 'admin'
          ? `<a data-nav href="${esc(buildHref('/admin'))}" class="ws-nav-item ${pathname === '/admin' ? 'is-active' : ''}">
              <span class="ws-nav-left">${icon('shield')}<span>站长后台</span></span>
            </a>`
          : ''
      }
    </nav>

    <div class="ws-side-foot">
      <span>免登录浏览与导入</span>
    </div>`;

  // 2. 顶部工具栏
  const topbar = $('#topbar');
  const isHome = pathname === '/';
  const isDark = document.documentElement.dataset.theme !== 'light';
  const user = authState.user;

  const userHtml = user
    ? `<a data-nav href="${esc(buildHref('/imports'))}" class="ws-user-btn" title="${esc(user.name)}">
        ${
          user.avatar
            ? `<img src="${esc(user.avatar)}" alt="">`
            : `<span class="ws-ava-fallback">${esc(user.name.slice(0, 1))}</span>`
        }
        <span>${esc(user.name)}</span>
      </a>`
    : `<button type="button" class="btn" id="btnTopLogin">登录</button>`;

  topbar.innerHTML = `
    <a data-nav href="${esc(buildHref('/'))}" class="ws-mbrand">
      <span class="ws-brand-mark">${icon('spark')}</span>
      <span>创意工坊</span>
    </a>

    ${
      isHome
        ? `<div class="ws-search">
            ${icon('search')}
            <input id="globalSearchInp" type="search" placeholder="搜索角色、标题、作者…" value="${esc(activeQ)}" autocomplete="off">
          </div>
          <div class="ws-sorts" role="tablist" aria-label="排序">
            ${[
              ['updated', '最近更新'],
              ['downloads', '最多导入'],
              ['likes', '最多赞'],
              ['new', '最新'],
            ]
              .map(
                ([k, label]) =>
                  `<button type="button" data-sort="${k}" class="${activeSort === k ? 'is-active' : ''}">${label}</button>`,
              )
              .join('')}
          </div>`
        : ''
    }

    <div class="ws-top-right">
      <button type="button" class="btn icon-only" id="btnThemeToggle" title="切换深色/浅色外观" aria-label="切换深色或浅色外观">
        ${icon(isDark ? 'sun' : 'moon')}
      </button>
      ${userHtml}
      <a data-nav href="${esc(buildHref('/new'))}" class="btn primary">
        ${icon('plus')}<span>发布</span>
      </a>
    </div>`;

  // 3. 移动端横向分类胶囊条（< 768px 显示）
  const mobileNav = $('#mobileNav');
  mobileNav.innerHTML = `
    <a data-nav href="${esc(buildHref('/'))}" class="${pathname === '/' && !activeSection ? 'is-active' : ''}">全部</a>
    ${SECTION_ORDER.map(
      sec =>
        `<a data-nav href="${esc(buildHref('/', { section: sec }))}" class="${pathname === '/' && activeSection === sec ? 'is-active' : ''}">${esc(SECTION_LABEL[sec])}</a>`,
    ).join('')}
    <a data-nav href="${esc(buildHref('/imports'))}" class="${pathname === '/imports' ? 'is-active' : ''}">${embedded ? '已导入' : '我的'}</a>
    <a data-nav href="${esc(buildHref('/original'))}" class="${pathname === '/original' ? 'is-active' : ''}">原版</a>
    ${authState.user?.role === 'admin' ? `<a data-nav href="${esc(buildHref('/admin'))}" class="${pathname === '/admin' ? 'is-active' : ''}">后台</a>` : ''}`;

  // 顶栏交互绑定
  $('#btnThemeToggle', topbar)?.addEventListener('click', () => {
    window.__dalToggleTheme?.();
    renderChrome();
  });

  $('#btnTopLogin', topbar)?.addEventListener('click', () => openLoginDialog());

  const sInp = $('#globalSearchInp', topbar);
  sInp?.addEventListener('input', () => {
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => {
      navigate('/', {
        replace: true,
        query: {
          section: activeSection,
          category: activeCategory,
          sort: activeSort === 'updated' ? '' : activeSort,
          q: sInp.value.trim(),
        },
      });
    }, 220);
  });

  $$('[data-sort]', topbar).forEach(btn => {
    btn.onclick = () => {
      const nextSort = btn.dataset.sort;
      navigate('/', {
        query: {
          section: activeSection,
          category: activeCategory,
          q: activeQ,
          sort: nextSort === 'updated' ? '' : nextSort,
        },
      });
    };
  });
}

async function dispatchRoute() {
  renderChrome();
  const view = $('#view');
  const { pathname, query } = currentRoute();

  if (pathname === '/') {
    await renderHome(view, {
      section: query.get('section') || '',
      category: query.get('category') || '',
      q: query.get('q') || '',
      sort: query.get('sort') || 'updated',
      page: Math.max(1, Number(query.get('page')) || 1),
      hostStatus: appCtx.hostStatus,
    });
    return;
  }

  const editMatch = /^\/w\/([^/]+)\/edit$/.exec(pathname);
  if (editMatch) {
    await renderStudio(view, { editWorkId: decodeURIComponent(editMatch[1]), query });
    return;
  }

  const workMatch = /^\/w\/([^/]+)$/.exec(pathname);
  if (workMatch) {
    await renderWork(view, decodeURIComponent(workMatch[1]), appCtx);
    return;
  }

  if (pathname === '/new' || pathname === '/publish') {
    await renderStudio(view, { editWorkId: null, query });
    return;
  }

  if (pathname === '/original') {
    await renderOriginal(view);
    return;
  }

  if (pathname === '/imports') {
    await renderImports(view, appCtx);
    return;
  }

  if (pathname === '/admin') {
    await renderAdmin(view);
    return;
  }

  await renderHome(view, { section: '', category: '', q: '', sort: 'updated', page: 1, hostStatus: appCtx.hostStatus });
}

async function boot() {
  await Promise.all([initAuth(), appCtx.refreshStats(), appCtx.refreshHostStatus()]);
  onAuthChange(() => dispatchRoute());
  onRouteChange(async () => {
    await appCtx.refreshStats();
    await dispatchRoute();
  });
  await dispatchRoute();
}

boot();
