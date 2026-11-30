// 零依赖确定性打包器：按拓扑顺序将 shared/* 与 entry/src/* 合并为单文件 IIFE，输出酒馆助手脚本 JSON。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ENTRY_SCRIPT_ID, ENTRY_SCRIPT_NAME } from '../shared/card-catalog.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const siteRoot = resolve(__dirname, '..');

export function bundleEntryCode(siteOrigin = process.env.PUBLIC_ORIGIN || 'http://localhost:8790') {
  const visited = new Set();
  const chunks = [];

  function visit(absPath) {
    const norm = resolve(absPath);
    if (visited.has(norm)) return;
    visited.add(norm);

    let src = readFileSync(norm, 'utf8');

    // 解析静态相对 import 并先递归打包依赖模块
    const importRe = /^\s*import\s+[\s\S]*?\s+from\s+['"](\.[^'"]+)['"];?\s*$/gm;
    let m;
    while ((m = importRe.exec(src)) !== null) {
      const depPath = resolve(dirname(norm), m[1]);
      visit(depPath);
    }

    // 剥离 import 语句与 export 修饰符，合入同一闭包作用域
    src = src
      .replace(/^\s*import\s+[\s\S]*?\s+from\s+['"]\.[^'"]+['"];?\s*$/gm, '')
      .replace(/^\s*export\s+(async\s+function|function|class|const|let)\s+/gm, '$1 ')
      .replace(/^\s*export\s*\{[^}]*\};?\s*$/gm, '');

    chunks.push(`// --- ${norm.slice(siteRoot.length + 1).replace(/\\/g, '/')} ---\n${src.trim()}`);
  }

  visit(join(__dirname, 'src', 'main.js'));

  const cleanOrigin = String(siteOrigin).replace(/\/+$/, '');
  return [
    '(function () {',
    '  "use strict";',
    `  const __DAL_WORKSHOP_SITE_ORIGIN__ = ${JSON.stringify(cleanOrigin)};`,
    ...chunks,
    '})();',
  ].join('\n\n');
}

export function buildEntryScriptObject(siteOrigin = process.env.PUBLIC_ORIGIN || 'http://localhost:8790') {
  const content = bundleEntryCode(siteOrigin);
  return {
    type: 'script',
    enabled: true,
    name: ENTRY_SCRIPT_NAME,
    id: ENTRY_SCRIPT_ID,
    content,
    info: '《约会大作战》创意工坊入口与图片/角色库/跨局存档桥接层（免登录浏览导入）。',
    button: {
      enabled: true,
      buttons: [{ name: '创意工坊', visible: true }],
    },
    data: {},
  };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const origin = process.env.PUBLIC_ORIGIN || 'http://localhost:8790';
  const scriptObj = buildEntryScriptObject(origin);
  const outDir = join(siteRoot, 'dist');
  mkdirSync(outDir, { recursive: true });
  const outPath = join(outDir, '酒馆助手脚本-约战创意工坊.json');
  writeFileSync(outPath, JSON.stringify(scriptObj, null, 2), 'utf8');
  console.log(`[build:entry] 已生成 ${outPath} (${(scriptObj.content.length / 1024).toFixed(1)} KB, SITE_ORIGIN=${origin})`);
}
