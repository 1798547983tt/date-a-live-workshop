// 创意工坊后端、部件守卫、免登录导入、PKCE 鉴权与两级上传配额集成测试。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { BUILTIN_AVATARS } from '../shared/card-catalog.js';
import { PartError, checkTargetGuard, normalizeSpirit, sanitizeDraftForPublish } from '../shared/parts.js';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { importOriginal } from '../server/original.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const siteRoot = resolve(__dirname, '..');

function makeMiniOriginalCard() {
  return {
    name: '约会大作战',
    data: {
      name: '约会大作战',
      character_book: {
        name: '约会大作战世界书',
        entries: [
          { uid: 1, comment: '[角色] 时崎狂三', key: ['狂三'], content: '原版狂三设定', disable: false },
          { uid: 2, comment: '[剧情] 第1卷：末路人十香', key: ['十香'], content: '原版第一卷', disable: true },
          { uid: 265, comment: '[本局] 玩家资料', key: [], content: '', disable: false },
          { uid: 220, comment: '[演出] 正文插画演出', key: [], content: '原版插画规则', disable: false },
        ],
      },
      extensions: {
        regex_scripts: [
          { id: 'rx-1', scriptName: '原版正文美化', findRegex: '/foo/g', replaceString: 'bar', disabled: false },
        ],
        tavern_helper: {
          scripts: [
            { id: 'dal-panel-terminal-v2', name: '约会大作战 · 全息终端与正文演出面板', content: '// core', enabled: true, data: {} },
          ],
        },
      },
    },
  };
}

test('部件保护守卫：禁止触碰 [本局] 5 槽、入口脚本自身、原作精灵重名与路线禁停用条目', () => {
  assert.throws(() => checkTargetGuard('entry', 'replace', '[本局] 玩家资料'), PartError);
  assert.throws(() => checkTargetGuard('entry', 'add', '[本局] 原创NPC 1'), PartError);
  assert.throws(() => checkTargetGuard('entry', 'disable', '[剧情] 第1卷：末路人十香'), PartError);
  assert.doesNotThrow(() => checkTargetGuard('entry', 'replace', '[剧情] 第1卷：末路人十香'));
  assert.throws(() => checkTargetGuard('script', 'replace', 'dal-workshop-v1'), PartError);
  assert.throws(() => normalizeSpirit({ name: '时崎狂三', ability: '刻刻帝' }), PartError);

  const sanitized = sanitizeDraftForPublish({
    playerKind: 'existing',
    identity: 'classmate',
    name: '我的真实酒馆昵称',
    nameOverride: '',
    gender: '男',
    world: 'shido-in',
    playerAvatar: 'avatar:r-private123',
  });
  assert.equal(sanitized.name, '{{user}}');
  assert.equal(sanitized.playerAvatar, '');
});

test('工坊全链路 API：免登录浏览/短中文搜索/拉取导入包 + 登录后发布/乐观锁/两级配额/PKCE 校验', async t => {
  const tmp = mkdtempSync(join(tmpdir(), 'dal-ws-test-'));
  const config = loadConfig({ devLogin: true, dataDir: tmp, cwebp: null });
  const { server, db } = createApp(config);

  importOriginal(db, {
    cardId: config.cardId,
    cardName: '约会大作战',
    label: 'v1.6.0-test',
    card: makeMiniOriginalCard(),
    dataDir: tmp,
  });

  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    await new Promise(r => server.close(r));
    db.close();
    rmSync(tmp, { recursive: true, force: true });
  });

  // 1. 开发登录获取创作者与站长会话
  const creatorLogin = await fetch(`${base}/api/auth/dev-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '测试创作者' }),
  }).then(r => r.json());
  assert.ok(creatorLogin.token);

  const adminLogin = await fetch(`${base}/api/auth/dev-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '测试站长', role: 'admin' }),
  }).then(r => r.json());
  assert.equal(adminLogin.user.role, 'admin');

  // 2. 上传内置方形 WebP 头像并发布原创精灵
  const sampleWebp = readFileSync(join(siteRoot, 'web', BUILTIN_AVATARS[0].artPath.replace(/^\//, '')));
  const imgUp = await fetch(`${base}/api/images?kind=avatar`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${creatorLogin.token}`, 'Content-Type': 'image/webp' },
    body: sampleWebp,
  }).then(r => r.json());
  assert.match(imgUp.hash, /^[0-9a-f]{64}$/);

  const pubRes = await fetch(`${base}/api/works`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${creatorLogin.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: '夜雾观测者 · 星野纱雾',
      summary: '显现天使天球仪',
      parts: [
        {
          kind: 'spirit',
          op: 'add',
          data: {
            name: '星野纱雾',
            codename: 'Stargazer',
            angel: '天球仪',
            avatar: imgUp.hash,
            ability: '引力折射',
          },
        },
      ],
    }),
  }).then(r => r.json());
  assert.ok(pubRes.id);

  // 3. 免登录浏览、2 字短词搜索（「纱雾」）与免登录拉取完整导入包（含图片 base64）
  const search2Char = await fetch(`${base}/api/works?q=${encodeURIComponent('纱雾')}`).then(r => r.json());
  assert.equal(search2Char.total, 1);
  assert.equal(search2Char.items[0].id, pubRes.id);

  const bundle = await fetch(`${base}/api/works/${pubRes.id}/bundle`).then(r => r.json());
  assert.equal(bundle.work.id, pubRes.id);
  assert.ok(bundle.images[imgUp.hash]?.length > 100);

  // 4. 乐观锁：旧 revision 更新应返回 409
  const verOk = await fetch(`${base}/api/works/${pubRes.id}/versions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${creatorLogin.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      revision: 1,
      changelog: '增强能力描述',
      parts: [{ kind: 'spirit', op: 'add', data: { name: '星野纱雾', avatar: imgUp.hash, ability: '引力折射 v2' } }],
    }),
  });
  assert.equal(verOk.status, 200);

  const verConflict = await fetch(`${base}/api/works/${pubRes.id}/versions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${creatorLogin.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      revision: 1,
      parts: [{ kind: 'spirit', op: 'add', data: { name: '星野纱雾', avatar: imgUp.hash, ability: '旧锁冲突' } }],
    }),
  });
  assert.equal(verConflict.status, 409);

  // 5. 站长两级上传配额：修改全站默认 30MB + 给指定创作者单独提额至 120MB
  const defRes = await fetch(`${base}/api/admin/settings/upload-limit`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminLogin.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ mb: 30 }),
  }).then(r => r.json());
  assert.equal(defRes.defaultMaxUploadMb, 30);

  const userLim = await fetch(`${base}/api/admin/users/${creatorLogin.user.id}/upload-limit`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminLogin.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ mb: 120 }),
  }).then(r => r.json());
  assert.equal(userLim.effectiveUploadMb, 120);

  // 6. PKCE 登录交接握手（pending -> 202）
  const verifier = 'a'.repeat(43);
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const hid = 'handoff_test_123456789012';
  const ho = await fetch(`${base}/api/auth/handoff`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: hid, challenge }),
  });
  assert.equal(ho.status, 200);
  const redeemPending = await fetch(`${base}/api/auth/redeem`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: hid, verifier }),
  });
  assert.equal(redeemPending.status, 202);
});
