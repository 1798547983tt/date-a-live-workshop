// 本地预览种子脚本：自动导入《约会大作战P-v1.6.json》原版基准，并预置 6 大分区的真实样板作品（全部复用卡内内置高质量 WebP 立绘与插画）。
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUILTIN_AVATARS, BUILTIN_MAP_COVERS, BUILTIN_SPIRITS } from '../shared/card-catalog.js';
import { loadConfig } from './config.js';
import { openDb } from './db.js';
import { storeWebpSync } from './images.js';
import { currentOriginal, importOriginal } from './original.js';
import { createApp } from './app.js';
import { now, randomId } from './util.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const siteRoot = resolve(__dirname, '..');
const repoRoot = resolve(siteRoot, '..');

async function main() {
  const config = loadConfig({ devLogin: true, dataDir: process.env.DATA_DIR || join(siteRoot, 'data') });
  const db = openDb(join(config.dataDir, 'dalcygf.db'));

  // 1. 若尚未导入原版基准且工作区存在底卡，自动导入 v1.6.0
  const baseCardPath = join(repoRoot, '约会大作战P-v1.6.json');
  if (!currentOriginal(db, config.cardId) && existsSync(baseCardPath)) {
    const card = JSON.parse(readFileSync(baseCardPath, 'utf8'));
    const res = importOriginal(db, {
      cardId: config.cardId,
      cardName: config.cardName,
      label: 'v1.6.0',
      note: '原版基准卡',
      card,
      dataDir: config.dataDir,
    });
    console.log(`[seed] 已导入原版基准 v1.6.0：`, res.counts);
  }

  const existingCount = db.prepare('SELECT COUNT(*) AS n FROM works WHERE card_id = ?').get(config.cardId).n;
  if (existingCount > 0) {
    console.log(`[seed] 数据库已有 ${existingCount} 件作品，跳过重复注入。`);
    db.close();
    return;
  }

  // 2. 将几张卡内内置高质量 WebP 存入内容寻址图片仓，供样板角色与图包直接引用
  const pickArtBuf = relWebp => readFileSync(join(siteRoot, 'web', relWebp.replace(/^\//, '')));
  const av1 = storeWebpSync(config.dataDir, pickArtBuf(BUILTIN_AVATARS[18]?.artPath || BUILTIN_AVATARS[0].artPath));
  const av2 = storeWebpSync(config.dataDir, pickArtBuf(BUILTIN_AVATARS[28]?.artPath || BUILTIN_AVATARS[1].artPath));
  const cg1 = storeWebpSync(config.dataDir, pickArtBuf(BUILTIN_SPIRITS[3]?.previewArt || BUILTIN_MAP_COVERS[0]));
  const cg2 = storeWebpSync(config.dataDir, pickArtBuf(BUILTIN_SPIRITS[11]?.previewArt || BUILTIN_MAP_COVERS[1]));

  // 3. 通过内部临时 HTTP 实例走真实发布接口，确保校验、FTS5 索引与封面决议 100% 走生产代码
  const { server } = createApp(config, db);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;

  const loginRes = await fetch(`${base}/api/auth/dev-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '拉塔托斯克档案馆' }),
  }).then(r => r.json());
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${loginRes.token}` };

  // 将首个演示用户设为站长便于预览后台
  const t = now();
  db.prepare("UPDATE users SET role = 'admin' WHERE name = '拉塔托斯克档案馆'").run();

  const samples = [
    {
      title: '星野纱雾 〈Stargazer〉',
      summary: '显现天使「天球仪」· 观测天宫市空间震余波的夜行精灵',
      cover: BUILTIN_MAP_COVERS[0],
      intro: '常在夜晚的天宫塔顶独自记录星轨的少女精灵。导入后可在【约战·开场建档】左侧「工坊与自建」名单中一键加入本局、设为初始相遇精灵或直接扮演她。',
      parts: [
        {
          kind: 'spirit',
          op: 'add',
          data: {
            name: '星野纱雾',
            codename: 'Stargazer',
            angel: '天球仪（Astrolabe）',
            dress: '神威灵装·十一番（星纱披肩与深蓝夜礼裙）',
            powerTier: 'AA-AAA',
            encounter: 's1',
            aliases: '夜塔观星人',
            avatar: av1.hash,
            appearance: '银蓝色及腰长发，发梢带有微弱星尘光泽；瞳色如黎明前的深海，常服为宽松针织开衫配百褶裙。',
            personality: '安静慢热，习惯把一切情绪记在随身携带的星历手账里；一旦认定某个人值得信赖，会笨拙地提前为对方预测每日运势。',
            background: '在三年前一次微型空间震边缘苏醒，因灵波极其内敛而长期未被 AST 锁定，常在天宫市立图书馆与展望台徘徊。',
            ability: '展开「天球仪」重构半径百米内的引力方向与折射星幕，可偏转魔术师炮击并短暂滞空。',
            limit: '连续改写引力超过五分钟会导致自身灵力过热与短暂失重眩晕。',
          },
        },
      ],
    },
    {
      title: '白羽铃音 〈Snowbell〉',
      summary: '显现天使「霜音钟」· 以静默结界守护旧城区花店的温和精灵',
      cover: BUILTIN_SPIRITS[4]?.previewArt || BUILTIN_MAP_COVERS[2],
      intro: '适合日常慢节奏甜向开局的原创精灵，与四糸乃、琴里均有自然的街区交集。',
      parts: [
        {
          kind: 'spirit',
          op: 'add',
          data: {
            name: '白羽铃音',
            codename: 'Snowbell',
            angel: '霜音钟（Campanula）',
            dress: '纯白斗篷与银铃束腰礼装',
            powerTier: 'B-A',
            encounter: 's1',
            avatar: av2.hash,
            appearance: '浅雪色短发配淡青发带，怀中总抱着一只修剪整齐的铃兰花篮。',
            personality: '礼貌温柔但对机械噪音高度敏感，受到惊吓时身周会飘落不会融化的细雪。',
            background: '隐居在天宫市商店街尽头的温室花房打工，努力学习普通高中生的生活常识。',
            ability: '敲响「霜音钟」吸收周围的冲击波与爆音，将其凝结为无害的冰晶花瓣。',
            limit: '结界承受上限取决于自身心境稳定度，情绪剧烈波动时结界会自行碎裂。',
          },
        },
      ],
    },
    {
      title: '拉塔托斯克新人指挥官 · 双精灵开局档',
      summary: '无原主角（独挑大梁）· 佛拉克西纳斯开局 · 随档附带原创精灵星野纱雾',
      cover: BUILTIN_SPIRITS[5]?.previewArt || BUILTIN_MAP_COVERS[1],
      intro: '导入后打开开场页「读取存档」即可一键载入整套世界线设定与随档精灵，直接跳转命运之页开局。',
      parts: [
        {
          kind: 'save',
          op: 'add',
          data: {
            name: '佛拉克西纳斯副司令开局',
            draft: {
              schemaVersion: 8,
              playerKind: 'existing',
              identity: 'ratatoskr-staff',
              name: '{{user}}',
              nameOverride: '',
              gender: '男',
              age: '18',
              appearance: '干练的拉塔托斯克深色制服与战术耳麦',
              personality: '沉着冷静，擅长临场谈判与危机公关',
              background: '受五河琴里特聘调入天宫市空中舰佛拉克西纳斯的特别外勤分析官',
              world: 'none',
              stage: '天宫市',
              startPoint: '4月10日·新学期清晨',
              customSpirits: [
                {
                  id: 'oc-1',
                  name: '星野纱雾',
                  codename: 'Stargazer',
                  angel: '天球仪（Astrolabe）',
                  dress: '神威灵装·十一番',
                  powerTier: 'AA-AAA',
                  encounter: 's1',
                  avatar: `avatar:${av1.hash}`,
                  appearance: '银蓝色及腰长发，瞳色深邃如夜海。',
                  personality: '安静慢热，习惯在手账里记录星轨。',
                  background: '常在天宫塔顶观测空间震余波的夜行精灵。',
                  ability: '重构局部引力方向与折射星幕。',
                  limit: '连续展开超过五分钟会短暂失重眩晕。',
                },
              ],
            },
          },
        },
      ],
    },
    {
      title: '时崎狂三 & 夜刀神十香 · 约会留影与头像精选包',
      summary: '内置小手机朋友圈相册图 + 高清方形头像扩充，导入即刻在小手机与正文生效',
      cover: `/api/images/${cg1.hash}.webp`,
      intro: '演示双写图片桥接：导入后同时写入酒馆本地图片目录与小手机 IndexedDB 缓存，无需改核心脚本即可在正文中触发插画并在小手机相册查看。',
      parts: [
        {
          kind: 'avatar',
          op: 'add',
          data: { roleName: '时崎狂三', variant: '工坊私服', image: av1.hash },
        },
        {
          kind: 'cg',
          op: 'add',
          data: {
            roleName: '时崎狂三',
            title: '午后咖啡馆对坐',
            kind: 'cg',
            stageMin: '熟络',
            rating: 'safe',
            cue: '与时崎狂三在天宫市复古咖啡馆靠窗座位共度午后',
            image: cg1.hash,
            width: 1280,
            height: 720,
          },
        },
        {
          kind: 'cg',
          op: 'add',
          data: {
            roleName: '夜刀神十香',
            title: '商店街黄豆粉面包巡礼',
            kind: 'sp',
            stageMin: '相识',
            rating: 'safe',
            cue: '十香在商店街买到刚出炉的黄豆粉面包时发来的自拍动态',
            image: cg2.hash,
            width: 960,
            height: 1280,
          },
        },
      ],
    },
    {
      title: '天宫市夜间约会地点扩充（展望台·水族馆夜场·旧书街）',
      summary: '新增 3 条地点与氛围世界书，触发夜间外出与雨天避雨细节描写',
      cover: BUILTIN_MAP_COVERS[2],
      wbMode: 'merge',
      parts: [
        {
          kind: 'entry',
          op: 'add',
          data: {
            name: '[地点] 天宫塔星空展望台与夜场水族馆',
            enabled: true,
            strategy: { type: 'selective', keys: ['展望台', '水族馆', '夜场', '观星', '旧书街'], scan_depth: 4 },
            position: { type: 'before_character_definition', order: 135 },
            content:
              '【天宫市夜间约会动线补充】\n1. 天宫塔顶层星空展望台：每晚 19:30 后熄灭主照明，仅保留地面微光导引带，适合安静倾听精灵心事。\n2. 临海水族馆周末夜场：巨型水母幕墙映出幽蓝光影，冷气充足，可触发并肩避开人流的亲近细节。\n3. 站前旧书街茶屋：雨天提供热焙茶与借伞服务，适合与二亚、狂三或安静型精灵深入交谈。',
          },
        },
      ],
    },
    {
      title: '空间震警报横幅美化正则',
      summary: '将正文中的【空间震警报】渲染为精简暗金提示条，手机窄屏自适应',
      cover: BUILTIN_SPIRITS[1]?.previewArt || BUILTIN_MAP_COVERS[3],
      parts: [
        {
          kind: 'regex',
          op: 'add',
          data: {
            id: `dal-ws-demo-alert-${randomId(6)}`,
            script_name: '工坊·空间震警报横幅美化',
            enabled: true,
            find_regex: '/【空间震警报[：:]([^】\\n]{1,80})】/g',
            replace_string:
              '<div style="margin:8px 0;padding:8px 12px;border-left:3px solid #dfc07c;background:rgba(223,192,124,0.1);border-radius:6px;font-size:13px;"><strong>空间震警报</strong> · $1</div>',
            source: { ai_output: true, user_input: false, slash_command: false, world_info: false },
            destination: { display: true, prompt: false },
            run_on_edit: true,
          },
        },
      ],
    },
  ];

  for (const item of samples) {
    const r = await fetch(`${base}/api/works`, {
      method: 'POST',
      headers,
      body: JSON.stringify(item),
    });
    if (!r.ok) {
      const err = await r.text();
      throw new Error(`注入样板「${item.title}」失败: ${err}`);
    }
    const saved = await r.json();
    // 赋予自然的初始导入与点赞计数便于检验排序
    const dl = Math.floor(18 + Math.random() * 90);
    const lk = Math.floor(6 + Math.random() * 38);
    db.prepare('UPDATE works SET download_count = ?, like_count = ?, updated_at = ? WHERE id = ?').run(dl, lk, t - Math.floor(Math.random() * 3600), saved.id);
  }

  await new Promise(r => server.close(r));
  db.close();
  console.log(`[seed] 已注入 ${samples.length} 件样板作品。`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
