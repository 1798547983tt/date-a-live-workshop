// Discord OAuth2 + PKCE 交接登录（兼容酒馆跨源 iframe 与移动端 TauriTavern 外跳浏览器）。
import { randomInt, timingSafeEqual } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loginConfigured } from './config.js';
import { effectiveUploadMb } from './db.js';
import { cleanLine, fail, hmac, now, randomId, randomToken, sha256, sha256Base64url } from './util.js';

const HANDOFF_TTL = 10 * 60_000;
const MAX_LIVE_HANDOFFS = 5000;
const MAX_CODE_TRIES = 5;
const B64URL_HASH = /^[A-Za-z0-9_-]{43}$/;
const SECRET = /^[A-Za-z0-9_-]{32,128}$/;
const HANDOFF_ID = /^[A-Za-z0-9_-]{24,64}$/;
const PAIR_COOKIE = 'dalcygf_pair';

const pairCookie = (value, secure) =>
  `${PAIR_COOKIE}=${value}; Path=/api/auth/; Max-Age=${HANDOFF_TTL / 1000}; HttpOnly; ${secure ? 'Secure; SameSite=None' : 'SameSite=Lax'}`;

function readCookie(req, name) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

const codeHash = (id, code) => sha256Base64url(`${id}:${code}`);
export const userAvatarUrl = file => (file ? `/media/avatars/${file}` : null);

export const publicUser = (u, maxUploadMb) => ({
  id: u.id,
  name: u.name,
  avatar: userAvatarUrl(u.avatar),
  role: u.role,
  banned: !!u.banned_at,
  ...(maxUploadMb != null ? { maxUploadMb } : {}),
});

function sameSecret(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

export function createSession(db, config, userId) {
  const token = randomToken(32);
  const t = now();
  db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_used_at) VALUES (?, ?, ?, ?, ?)').run(
    sha256(token),
    userId,
    t,
    t + config.sessionDays * 86_400_000,
    t,
  );
  db.prepare(
    `DELETE FROM sessions WHERE user_id = ? AND token_hash NOT IN (
       SELECT token_hash FROM sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 20)`,
  ).run(userId, userId);
  return token;
}

export function authenticate(db, config, req) {
  const header = String(req.headers.authorization || '');
  if (!header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  if (!SECRET.test(token)) return null;
  const tokenHash = sha256(token);
  const row = db
    .prepare('SELECT s.expires_at, s.last_used_at, u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?')
    .get(tokenHash);
  const t = now();
  if (!row || row.expires_at < t) return null;
  if (t - row.last_used_at > 3_600_000) {
    db.prepare('UPDATE sessions SET last_used_at = ?, expires_at = ? WHERE token_hash = ?').run(t, t + config.sessionDays * 86_400_000, tokenHash);
  }
  return { tokenHash, user: row };
}

export async function upsertUser(db, config, { providerKey, name, avatarSource = null, discordId = null }) {
  const providerHash = hmac(config.idHashKey, providerKey);
  const t = now();
  const isAdmin = Boolean(discordId && config.adminDiscordIds?.has(String(discordId)));
  const existing = db.prepare('SELECT id, name, avatar, role FROM users WHERE provider_hash = ?').get(providerHash);
  let userId;
  if (existing) {
    userId = existing.id;
    const nextRole = isAdmin ? 'admin' : existing.role;
    db.prepare('UPDATE users SET name = ?, role = ?, last_login_at = ? WHERE id = ?').run(name, nextRole, t, userId);
    if (existing.name !== name) {
      db.prepare('UPDATE works_fts SET author = ? WHERE work_id IN (SELECT id FROM works WHERE author_id = ?)').run(name, userId);
    }
  } else {
    userId = randomId(10);
    db.prepare('INSERT INTO users (id, provider_hash, name, role, created_at, last_login_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      userId,
      providerHash,
      name,
      isAdmin ? 'admin' : 'user',
      t,
      t,
    );
  }
  if (avatarSource) {
    const file = await downloadAvatar(config, userId, avatarSource).catch(() => null);
    if (file) {
      db.prepare('UPDATE users SET avatar = ? WHERE id = ?').run(file, userId);
      if (existing?.avatar && existing.avatar !== file) unlink(join(config.dataDir, 'avatars', existing.avatar)).catch(() => {});
    }
  }
  return db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
}

async function downloadAvatar(config, userId, url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  const type = res.headers.get('content-type') || '';
  if (!res.ok || !/^image\/(png|jpeg|webp|gif)$/.test(type)) return null;
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 1024 * 1024) return null;
  const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' }[type];
  const dir = join(config.dataDir, 'avatars');
  await mkdir(dir, { recursive: true });
  const file = `${userId}-${randomId(6)}.${ext}`;
  await writeFile(join(dir, file), buf);
  return file;
}

function discordAvatar(cdnBase, me) {
  if (me.avatar && /^(a_)?[0-9a-f]{32}$/.test(me.avatar)) return `${cdnBase}/avatars/${me.id}/${me.avatar}.png?size=128`;
  let index = 0;
  try {
    index = me.discriminator && me.discriminator !== '0' ? Number(me.discriminator) % 5 : Number((BigInt(me.id) >> 22n) % 6n);
  } catch {}
  return `${cdnBase}/embed/avatars/${index}.png`;
}

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function resultPage({ title, message, tone = 'halt', code = null }) {
  const codeHtml = code ? `<div class="auth-code" aria-label="确认码 ${code}">${code.slice(0, 3)}<span></span>${code.slice(3)}</div>` : '';
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)} · 约战工坊</title>
<script src="/js/theme.js"></script><link rel="stylesheet" href="/auth/auth.css"></head>
<body data-ok="${{ ok: 1, code: 2, halt: 0 }[tone]}">
<main class="auth-card"><h1>${esc(title)}</h1><p>${esc(message)}</p>${codeHtml}
<button type="button" id="close">关闭页面</button></main>
<script src="/auth/done.js"></script></body></html>`;
}

function basicAuth(config) {
  return `Basic ${Buffer.from(`${config.discord.clientId}:${config.discord.clientSecret}`).toString('base64')}`;
}

export function authRoutes(router, { db, config, limiter, staticRoot }) {
  const isHttps = config.publicOrigin.startsWith('https://');

  router.get('/api/auth/config', () => ({
    discord: loginConfigured(config),
    devLogin: config.devLogin,
  }));

  router.post('/api/auth/handoff', async ctx => {
    limiter.hit(`handoff:${ctx.ip}`, 15, 60_000);
    const { id, challenge } = await ctx.json(4096);
    if (!HANDOFF_ID.test(id ?? '') || !B64URL_HASH.test(challenge ?? '')) fail(400, 'bad-handoff', '登录参数无效');
    const t = now();
    db.prepare('DELETE FROM login_handoffs WHERE expires_at < ?').run(t);
    if (db.prepare('SELECT COUNT(*) AS n FROM login_handoffs').get().n >= MAX_LIVE_HANDOFFS) fail(503, 'busy', '当前登录请求过多，请稍后重试');
    if (db.prepare('SELECT 1 FROM login_handoffs WHERE id = ?').get(id)) fail(409, 'handoff-exists', '请重新点击登录');
    let pair = readCookie(ctx.req, PAIR_COOKIE);
    if (!SECRET.test(pair ?? '')) pair = randomToken(24);
    ctx.headers['Set-Cookie'] = pairCookie(pair, isHttps);
    db.prepare('INSERT INTO login_handoffs (id, challenge, pair_hash, status, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      id,
      challenge,
      sha256Base64url(pair),
      'pending',
      t,
      t + HANDOFF_TTL,
    );
    return { id, expiresIn: HANDOFF_TTL / 1000 };
  });

  router.get('/auth/discord/start', async ctx => {
    if (!ctx.sendStatic(staticRoot, 'auth/start.html')) fail(404, 'not-found', '页面不存在');
  });

  router.post('/api/auth/handoff/start', async ctx => {
    limiter.hit(`hstart:${ctx.ip}`, 20, 60_000);
    const { id } = await ctx.json(4096);
    const h = HANDOFF_ID.test(id ?? '') ? db.prepare('SELECT * FROM login_handoffs WHERE id = ?').get(id) : null;
    if (!h) fail(404, 'handoff-not-ready', '登录请求尚未就绪，请稍候或重新点击登录');
    if (h.expires_at < now() || h.status !== 'pending') fail(400, 'handoff-invalid', '登录请求已过期，请返回工坊重新点击登录');
    if (!loginConfigured(config)) fail(503, 'login-unavailable', 'Discord 登录尚未配置');
    const pair = readCookie(ctx.req, PAIR_COOKIE);
    const binding = h.pair_hash && SECRET.test(pair ?? '') && sameSecret(sha256Base64url(pair), h.pair_hash) ? 'cookie' : 'code';
    const state = randomToken(24);
    db.prepare('UPDATE login_handoffs SET oauth_state = ?, binding = ? WHERE id = ?').run(state, binding, id);
    const params = new URLSearchParams({
      client_id: config.discord.clientId,
      response_type: 'code',
      redirect_uri: `${config.publicOrigin}/auth/discord/callback`,
      scope: 'identify',
      state,
      prompt: 'none',
    });
    return { url: `${config.discord.apiBase}/oauth2/authorize?${params}` };
  });

  router.get('/auth/discord/callback', async ctx => {
    limiter.hit(`callback:${ctx.ip}`, 30, 60_000);
    const send = (title, message, tone = 'halt', code = null) => ctx.html(resultPage({ title, message, tone, code }));
    const state = ctx.query.get('state') || '';
    const h = state ? db.prepare('SELECT * FROM login_handoffs WHERE oauth_state = ?').get(state) : null;
    if (!h || h.expires_at < now() || h.status !== 'pending') return send('链接已失效', '请关闭此页面，返回创意工坊重新登录。');
    db.prepare('UPDATE login_handoffs SET oauth_state = NULL WHERE id = ?').run(h.id);
    if (ctx.query.get('error') || !ctx.query.get('code')) {
      db.prepare("UPDATE login_handoffs SET status = 'failed' WHERE id = ?").run(h.id);
      return send('已取消授权', '未完成 Discord 授权，需要时可返回工坊重试。');
    }
    let me;
    try {
      const tokenRes = await fetch(`${config.discord.apiBase}/api/oauth2/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: basicAuth(config) },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code: ctx.query.get('code'),
          redirect_uri: `${config.publicOrigin}/auth/discord/callback`,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!tokenRes.ok) throw new Error(`token ${tokenRes.status}`);
      const { access_token: accessToken } = await tokenRes.json();
      const meRes = await fetch(`${config.discord.apiBase}/api/users/@me`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (!meRes.ok) throw new Error(`me ${meRes.status}`);
      me = await meRes.json();
      fetch(`${config.discord.apiBase}/api/oauth2/token/revoke`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: basicAuth(config) },
        body: new URLSearchParams({ token: accessToken, token_type_hint: 'access_token' }),
        signal: AbortSignal.timeout(10_000),
      }).catch(() => {});
    } catch {
      db.prepare("UPDATE login_handoffs SET status = 'failed' WHERE id = ?").run(h.id);
      return send('连接 Discord 失败', '请关闭页面后返回创意工坊重试。');
    }
    if (!me?.id || !/^\d{5,25}$/.test(String(me.id))) {
      db.prepare("UPDATE login_handoffs SET status = 'failed' WHERE id = ?").run(h.id);
      return send('账号信息异常', 'Discord 未返回有效身份，请重试。');
    }
    const user = await upsertUser(db, config, {
      providerKey: `discord:${me.id}`,
      discordId: String(me.id),
      name: cleanLine(me.global_name || me.username, 32) || 'Discord 用户',
      avatarSource: discordAvatar(config.discord.cdnBase, me),
    });
    if (h.binding === 'cookie') {
      db.prepare("UPDATE login_handoffs SET status = 'ready', user_id = ? WHERE id = ?").run(user.id, h.id);
      return send('已登录', `${user.name}，请切回创意工坊继续操作。`, 'ok');
    }
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    db.prepare("UPDATE login_handoffs SET status = 'confirm', user_id = ?, code_hash = ?, attempts = 0 WHERE id = ?").run(
      user.id,
      codeHash(h.id, code),
      h.id,
    );
    return send('输入确认码完成登录', `请返回自己打开的创意工坊，填入以下 6 位确认码：`, 'code', code);
  });

  router.post('/api/auth/redeem', async ctx => {
    limiter.hit(`redeem:${ctx.ip}`, 150, 60_000);
    ctx.noStore = true;
    const { id, verifier, code } = await ctx.json(4096);
    const h = HANDOFF_ID.test(id ?? '') ? db.prepare('SELECT * FROM login_handoffs WHERE id = ?').get(id) : null;
    if (!h || !SECRET.test(verifier ?? '') || !sameSecret(sha256Base64url(verifier), h.challenge)) {
      fail(410, 'handoff-gone', '登录凭证已失效');
    }
    if (h.expires_at < now() || h.status === 'failed') {
      db.prepare('DELETE FROM login_handoffs WHERE id = ?').run(id);
      fail(410, 'handoff-gone', '登录已取消或超时');
    }
    if (h.status === 'pending') {
      ctx.status = 202;
      return { pending: true };
    }
    if (h.status === 'confirm') {
      if (code == null || code === '') {
        ctx.status = 202;
        return { pending: true, needCode: true };
      }
      const digits = String(code).replace(/\s+/g, '');
      if (!/^\d{6}$/.test(digits) || !sameSecret(codeHash(h.id, digits), h.code_hash)) {
        const tries = h.attempts + 1;
        if (tries >= MAX_CODE_TRIES) {
          db.prepare('DELETE FROM login_handoffs WHERE id = ?').run(id);
          fail(410, 'code-locked', '错误次数过多，请重新登录');
        }
        db.prepare('UPDATE login_handoffs SET attempts = ? WHERE id = ?').run(tries, id);
        fail(400, 'wrong-code', `确认码有误（剩余 ${MAX_CODE_TRIES - tries} 次机会）`);
      }
    } else if (h.status !== 'ready') {
      fail(410, 'handoff-gone', '登录凭证已失效');
    }
    db.prepare('DELETE FROM login_handoffs WHERE id = ?').run(id);
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(h.user_id);
    if (!user) fail(410, 'handoff-gone', '账号不存在');
    return { token: createSession(db, config, user.id), user: publicUser(user, effectiveUploadMb(db, config, user)) };
  });

  router.post('/api/auth/logout', ctx => {
    if (ctx.session) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(ctx.session.tokenHash);
    return { ok: true };
  });

  if (config.devLogin) {
    router.post('/api/auth/dev-login', async ctx => {
      const body = await ctx.json(4096);
      const name = cleanLine(body.name, 32) || '本地创作者';
      const user = await upsertUser(db, config, { providerKey: `dev:${name}`, name });
      if (body.role === 'admin') db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(user.id);
      const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
      ctx.noStore = true;
      return { token: createSession(db, config, fresh.id), user: publicUser(fresh, effectiveUploadMb(db, config, fresh)) };
    });
  }
}
