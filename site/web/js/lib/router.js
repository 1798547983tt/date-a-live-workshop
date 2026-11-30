// 轻量 History 路由器：自动保留 embed=1 与 st=<origin> 嵌入上下文参数，防止跳转丢失宿主桥接。

const initParams = new URLSearchParams(location.search);
const PERSIST_KEYS = ['embed', 'st'];
const persisted = {};
for (const k of PERSIST_KEYS) {
  const v = initParams.get(k);
  if (v) persisted[k] = v;
}

const listeners = new Set();

export function buildHref(path, extraQuery = {}) {
  const u = new URL(path, location.origin);
  for (const [k, v] of Object.entries(persisted)) {
    if (!u.searchParams.has(k)) u.searchParams.set(k, v);
  }
  for (const [k, v] of Object.entries(extraQuery)) {
    if (v == null || v === '') u.searchParams.delete(k);
    else u.searchParams.set(k, String(v));
  }
  return u.pathname + (u.search ? u.search : '');
}

export function navigate(path, { replace = false, query = {} } = {}) {
  const href = buildHref(path, query);
  if (href === location.pathname + location.search) {
    emit();
    return;
  }
  if (replace) history.replaceState(null, '', href);
  else history.pushState(null, '', href);
  window.scrollTo({ top: 0, behavior: 'instant' });
  emit();
}

export function currentRoute() {
  const pathname = location.pathname.replace(/\/+$/, '') || '/';
  const query = new URLSearchParams(location.search);
  return { pathname, query };
}

export function onRouteChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emit() {
  const r = currentRoute();
  for (const fn of listeners) fn(r);
}

window.addEventListener('popstate', emit);

// 拦截站内 data-nav 链接点击，走无刷新路由
document.addEventListener('click', e => {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = e.target.closest?.('a[data-nav]');
  if (!a) return;
  const href = a.getAttribute('href');
  if (!href || href.startsWith('http') || href.startsWith('mailto:')) return;
  e.preventDefault();
  navigate(href);
});
