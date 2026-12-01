// 卡内入口脚本（原子导入/安全卸载/留档保护/双写钩子/TT 4 点兼容）与开场建档编译产物测试。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildEntryScriptObject } from '../entry/build.mjs';
import { buildImportPlan, executeImportPlan, executeUninstallWork } from '../entry/src/core.js';
import { createStHost } from '../entry/src/host.js';
import { startWorkshopEntry } from '../entry/src/main.js';
import { applyRuntimeMediaHooks } from '../entry/src/media.js';
import { loadSpiritLibrary } from '../entry/src/spirits.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..', '..');

function createMockHostEnvironment() {
  const vars = {};
  const ls = new Map();
  const books = {
    '约会大作战·主书': [
      {
        name: '[角色] 时崎狂三',
        enabled: false, // 玩家故意关掉了这条，替换正文时必须保留 false！
        strategy: { type: 'selective', keys: ['狂三'] },
        position: { type: 'before_character_definition', order: 10 },
        content: '原版狂三内容',
      },
    ],
  };
  let regexes = [];
  let scripts = [];

  const mockWin = {
    __TAURI__: true,
    location: { protocol: 'tauri:', host: 'localhost', origin: 'tauri://localhost' },
    navigator: { userAgent: 'Mozilla/5.0 TauriTavern' },
    localStorage: {
      getItem: k => (ls.has(k) ? ls.get(k) : null),
      setItem: (k, v) => ls.set(k, String(v)),
      removeItem: k => ls.delete(k),
    },
    __DAL_ART_URL__: url => `orig:${url}`,
    DALCgCatalog: {
      assets: [{ id: 'origami.CG-01', roleKey: 'origami', roleName: '鸢一折纸', sceneId: 'CG-01', kind: 'cg', title: '苍穹拔刃', stageMin: '陌生', rating: 'safe' }],
    },
    dispatchEvent: () => {},
    async fetch(url) {
      const s = String(url);
      if (s === '/api/images/upload') {
        // 模拟 TauriTavern 返回不带前导斜杠的相对路径
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          json: async () => ({ path: 'user/images/dal-workshop/demo.webp' }),
        };
      }
      if (s.includes('/html-fallback')) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'text/html; charset=utf-8' },
          text: async () => '<!doctype html><html><body>SPA Fallback</body></html>',
        };
      }
      throw new Error(`Unexpected fetch: ${s}`);
    },
    TavernHelper: {
      getVariables: () => vars,
      insertOrAssignVariables: async patch => Object.assign(vars, patch),
      getCharacterWorldbookNames: async () => ({ primary: '约会大作战·主书', additional: [] }),
      getWorldbookNames: async () => Object.keys(books),
      createWorldbook: async (n, init) => {
        books[n] = init || [];
      },
      getWorldbook: async n => books[n] || [],
      replaceWorldbook: async (n, list) => {
        books[n] = list;
      },
      rebindCharacterWorldbooks: async () => {},
      getTavernRegexes: async () => regexes,
      replaceTavernRegexes: async l => {
        regexes = l;
      },
      getScriptTrees: async () => scripts,
      replaceScriptTrees: async l => {
        scripts = l;
      },
    },
  };

  return { host: createStHost(mockWin), mockWin, vars, books };
}

test('TauriTavern 兼容：拦截 HTML 伪装响应，并为图片上传补齐前导斜杠', async () => {
  const { host } = createMockHostEnvironment();
  assert.equal(host.isTauri, true);

  await assert.rejects(() => host.fetchJson('https://example.com/html-fallback'), /网页而非 JSON/);
  const uploadedPath = await host.uploadUserImage('a'.repeat(64), btoa('fakewebp'));
  assert.equal(uploadedPath, '/user/images/dal-workshop/demo.webp');
});

test('入口原子导入与卸载：保留玩家条目开关、原样还原备份、手工改动自动转为【卸载留档】、零侵入挂载 CG 与头像钩子', async () => {
  const { host, mockWin, books } = createMockHostEnvironment();
  const fakeHash = 'b'.repeat(64);

  const bundle = {
    work: { id: 'w-test-1', title: '狂三增强包', version: 1, wbMode: 'merge' },
    images: { [fakeHash]: btoa('RIFFxxxxWEBP') },
    parts: [
      {
        ord: 0,
        kind: 'entry',
        op: 'replace',
        targetKey: '[角色] 时崎狂三',
        name: '[角色] 时崎狂三',
        data: {
          name: '[角色] 时崎狂三',
          enabled: true,
          strategy: { type: 'selective', keys: ['狂三'] },
          position: { type: 'before_character_definition', order: 10 },
          content: '工坊新版狂三设定',
        },
      },
      {
        ord: 1,
        kind: 'entry',
        op: 'add',
        name: '[地点] 复古钟表店',
        data: {
          name: '[地点] 复古钟表店',
          enabled: true,
          strategy: { type: 'selective', keys: ['钟表店'] },
          position: { type: 'before_character_definition', order: 20 },
          content: '工坊新增地点内容',
        },
      },
      {
        ord: 2,
        kind: 'cg',
        op: 'add',
        name: '时崎狂三 · 钟表店午后',
        data: {
          id: 'sp_3.CG-WS01',
          roleKey: 'sp_3',
          roleName: '时崎狂三',
          sceneId: 'CG-WS01',
          kind: 'cg',
          title: '钟表店午后',
          stageMin: '熟络',
          rating: 'safe',
          publicSocial: false,
          cue: '午后阳光',
          image: fakeHash,
          width: 1280,
          height: 720,
        },
      },
    ],
  };

  const plan = buildImportPlan(host, bundle);
  await executeImportPlan(host, plan);

  // 1. 验证替换世界书正文但保留玩家原本的 enabled: false
  const replaced = books['约会大作战·主书'].find(e => e.name === '[角色] 时崎狂三');
  assert.equal(replaced.content, '工坊新版狂三设定');
  assert.equal(replaced.enabled, false);

  // 2. 验证零侵入 CG 目录覆写钩子已包含原卡 CG + 工坊新增 CG
  assert.equal(mockWin.__DAL_CG_CATALOG_OVERRIDE__.length, 2);
  assert.ok(mockWin.__DAL_CG_CATALOG_OVERRIDE__.some(c => c.id === 'sp_3.CG-WS01'));

  // 3. 模拟玩家手工改写了新增条目「[地点] 复古钟表店」，测试卸载时自动转为停用【卸载留档】而非误删
  const added = books['约会大作战·主书'].find(e => e.name === '[地点] 复古钟表店');
  added.content = '玩家自己补充的私房剧情笔记';

  await executeUninstallWork(host, 'w-test-1');

  const restored = books['约会大作战·主书'].find(e => e.name === '[角色] 时崎狂三');
  assert.equal(restored.content, '原版狂三内容');

  const archived = books['约会大作战·主书'].find(e => e.name === '【卸载留档】[地点] 复古钟表店');
  assert.ok(archived, '手工修改过的条目应转为【卸载留档】');
  assert.equal(archived.enabled, false);
  // 全部工坊 CG 卸载清空后，自动撤销覆盖数组，原卡直接使用自身完整的 DALCgCatalog
  assert.equal(mockWin.__DAL_CG_CATALOG_OVERRIDE__, undefined);
});

test('防卡死回归：入口脚本严禁调用 replaceScriptButtons、进卡零 DOM 挂载、未装扩展零改写原卡钩子、行内 display:none 防吞点击', () => {
  const built = buildEntryScriptObject('https://datealive.kdns.fr');
  // 严禁在可执行代码中调用 replaceScriptButtons（仅允许注释说明），否则会触发 16MB 角色扩展反复保存与脚本死循环重载
  const codeWithoutComments = built.content.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.equal(codeWithoutComments.includes('replaceScriptButtons'), false, '入口打包产物绝不可包含 replaceScriptButtons 调用');
  assert.deepEqual(built.export_with, { data: true, button: true });
  assert.deepEqual(built.button, { enabled: true, buttons: [{ name: '创意工坊', visible: true }] });

  // 模拟酒馆主窗口 + TavernHelper 脚本沙箱 iframe 分离环境
  const appendedNodes = [];
  const origArtFn = url => `packaged:${url}`;
  const hostWin = {
    location: { protocol: 'http:', host: '127.0.0.1:8000', origin: 'http://127.0.0.1:8000', href: 'http://127.0.0.1:8000/' },
    navigator: { userAgent: 'Mozilla/5.0 Chrome' },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    __DAL_ART_URL__: origArtFn,
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => {},
    document: {
      documentElement: {},
      querySelectorAll: () => [],
      addEventListener: () => {},
      removeEventListener: () => {},
      createElement(tag) {
        const children = [];
        const classes = new Set();
        const attrs = new Map();
        const styleProps = new Map();
        const el = {
          tagName: tag.toUpperCase(),
          id: '',
          className: '',
          innerHTML: '',
          textContent: '',
          src: '',
          style: {
            cssText: '',
            display: '',
            setProperty: (k, v, prio) => styleProps.set(k, { v, prio }),
            getPropertyValue: k => styleProps.get(k)?.v || '',
            getPropertyPriority: k => styleProps.get(k)?.prio || '',
          },
          classList: {
            add: (...cs) => cs.forEach(c => classes.add(c)),
            remove: (...cs) => cs.forEach(c => classes.delete(c)),
            contains: c => classes.has(c),
          },
          setAttribute: (k, v) => attrs.set(k, v),
          getAttribute: k => attrs.get(k),
          matches: () => false,
          append: (...ns) => children.push(...ns),
          appendChild: n => children.push(n),
          remove: () => {
            const i = appendedNodes.indexOf(el);
            if (i >= 0) appendedNodes.splice(i, 1);
          },
          addEventListener: () => {},
          removeEventListener: () => {},
          querySelector: sel => {
            if (sel === 'iframe') return { style: {}, contentWindow: {} };
            return {
              style: {},
              classList: { add() {}, remove() {}, contains: () => false },
              addEventListener() {},
              querySelector: () => ({ addEventListener() {}, style: {} }),
              querySelectorAll: () => [],
            };
          },
          querySelectorAll: () => [],
          attachShadow: () => ({ append: (...ns) => children.push(...ns) }),
        };
        return el;
      },
      body: {
        appendChild: node => appendedNodes.push(node),
      },
    },
  };

  const buttonHandlers = new Map();
  let replaceButtonsCalled = 0;
  const scriptWin = {
    parent: hostWin,
    getVariables: () => ({}),
    getButtonEvent: name => `btn:${name}`,
    eventOn: (evName, fn) => {
      buttonHandlers.set(evName, fn);
      return () => buttonHandlers.delete(evName);
    },
    replaceScriptButtons: () => {
      replaceButtonsCalled++;
    },
    addEventListener: () => {},
  };

  const { api, cleanup } = startWorkshopEntry(scriptWin);

  // 1) 进卡瞬间：零 replaceScriptButtons、零 body 浮层节点、原卡 __DAL_ART_URL__ 与 __DAL_CG_CATALOG_OVERRIDE__ 完全零触碰
  assert.equal(replaceButtonsCalled, 0);
  assert.equal(appendedNodes.length, 0, '未点开创意工坊前不应向 document.body 挂载任何浮层节点');
  assert.equal(hostWin.__DAL_ART_URL__, origArtFn, '无替换头像时不应包装原卡 __DAL_ART_URL__');
  assert.equal(hostWin.__DAL_CG_CATALOG_OVERRIDE__, undefined, '无工坊 CG 时不应覆写 __DAL_CG_CATALOG_OVERRIDE__');
  assert.ok(buttonHandlers.has('btn:创意工坊'), '应通过脚本窗口自身 getButtonEvent + eventOn 绑定按钮');

  // 2) 点击「创意工坊」按钮后才懒加载创建浮层，且打开为 flex !important，关闭立刻切回 none !important
  buttonHandlers.get('btn:创意工坊')();
  assert.equal(appendedNodes.length, 1);
  assert.equal(appendedNodes[0].style.getPropertyValue('display'), 'flex');
  assert.equal(appendedNodes[0].style.getPropertyPriority('display'), 'important');

  api.close();
  assert.equal(appendedNodes[0].style.getPropertyValue('display'), 'none');
  assert.equal(appendedNodes[0].style.getPropertyPriority('display'), 'important');

  // 3) 测试完整 CDN URL 头像替换匹配
  applyRuntimeMediaHooks(createStHost(scriptWin), {
    avatars: { replacedDefaults: { 时崎狂三: '/user/images/dal-workshop/custom-kurumi.webp' }, extras: [] },
    cgs: [],
  });
  assert.equal(
    hostWin.__DAL_ART_URL__('https://birdimage.kdns.fr/PicGo/DateaLive/panel/chat-avatars/compact/kurumi_winter-54a854e798.webp'),
    '/user/images/dal-workshop/custom-kurumi.webp',
  );
  assert.equal(
    hostWin.__DAL_ART_URL__('https://birdimage.kdns.fr/PicGo/DateaLive/panel/chat-avatars/compact/tohka_winter-1d9c51426e.webp'),
    'packaged:https://birdimage.kdns.fr/PicGo/DateaLive/panel/chat-avatars/compact/tohka_winter-1d9c51426e.webp',
  );

  cleanup();
  assert.equal(appendedNodes.length, 0);
  assert.equal(buttonHandlers.size, 0);
});

test('角色 + 世界书条目一体化导入与卸载：同时写入开场角色库与主世界书，卸载时双端同步移除', async () => {
  const { host, books } = createMockHostEnvironment();
  const avHash = 'c'.repeat(64);
  const bundle = {
    work: { id: 'w-firefly-1', title: '流萤 〈Molten Knight〉', version: 1, wbMode: 'merge' },
    images: { [avHash]: btoa('RIFFxxxxWEBP') },
    parts: [
      {
        ord: 0,
        kind: 'spirit',
        op: 'add',
        name: '流萤 · 〈Molten Knight〉',
        data: {
          name: '流萤',
          codename: 'Molten Knight',
          angel: '焚天炽铠（萨姆）',
          dress: '神威灵装·十一番',
          avatar: avHash,
          appearance: '银灰色及腰渐变长发',
        },
      },
      {
        ord: 1,
        kind: 'entry',
        op: 'add',
        name: '流萤',
        data: {
          name: '流萤',
          enabled: true,
          strategy: { type: 'constant', keys: [] },
          position: { type: 'before_character_definition', order: 100 },
          content: '<流萤>\n完整四声部角色设定与台词\n</流萤>',
        },
      },
    ],
  };

  const plan = buildImportPlan(host, bundle);
  await executeImportPlan(host, plan);

  const spirits = loadSpiritLibrary(host);
  assert.equal(spirits.length, 1);
  assert.equal(spirits[0].spirit.name, '流萤');
  assert.ok(books['约会大作战·主书'].some(e => e.name === '流萤' && e.content.includes('完整四声部角色设定')));

  await executeUninstallWork(host, 'w-firefly-1');
  assert.equal(loadSpiritLibrary(host).length, 0);
  assert.equal(books['约会大作战·主书'].some(e => e.name === '流萤'), false);
});

test('开场建档编译产物完整性：P1 双排按钮、创意工坊入口与读取存档均已就绪', () => {
  const previewHtml = readFileSync(join(repoRoot, 'preview', 'opening-preview.html'), 'utf8');
  assert.ok(previewHtml.includes('dal-title-subactions'), '预览页应包含 P1 双排副操作栏样式');
  assert.ok(previewHtml.includes('DALWorkshop'), '预览页应内联卡内工坊入口桥接层');
  const rxTxt = readFileSync(join(repoRoot, 'opening', 'dist', 'regex14-replace.txt'), 'utf8');
  assert.ok(rxTxt.startsWith('```html\n<!DOCTYPE html>'));
  const b64 = /base64,([A-Za-z0-9+/=]+)/.exec(rxTxt)?.[1];
  assert.ok(b64);
  const decoded = Buffer.from(b64, 'base64').toString('utf8');
  assert.ok(decoded.includes('DALOpeningWorkshopExt'));
  assert.ok(decoded.includes('btnOpenWorkshop'));
  assert.ok(decoded.includes('btnOpenSaves'));
  assert.ok(decoded.includes('dalP2WorkshopGroup'));
});
