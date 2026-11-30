// 发布与版本更新工作台：三大极简入口（角色建档 / 图包裁切上传 / 智能文件拆包），支持卡内一键带草稿直达。
import { $, $$, esc, icon, toast } from '../lib/dom.js';
import { api } from '../lib/api.js';
import { authState, ensureAuth } from '../lib/auth.js';
import { callHost, embedded } from '../lib/bridge.js';
import { uploadImageFile } from '../lib/image-webp.js';
import { buildHref, navigate } from '../lib/router.js';
import { renderSpiritDossier } from './work.js';
import { BUILTIN_AVATARS, BUILTIN_SPIRITS } from '/shared/card-catalog.js';
import { KIND_LABEL, OP_LABEL, POWER_TIERS, ROMANCE_STAGES } from '/shared/parts.js';
import { buildAiPrompt } from '/shared/ai-protocol.js';

export async function renderStudio(container, { editWorkId = null, query }) {
  let existingWork = null;
  if (editWorkId) {
    try {
      existingWork = await api(`/api/works/${encodeURIComponent(editWorkId)}`);
    } catch (err) {
      container.innerHTML = `<div class="ws-empty"><p>${esc(err.message)}</p></div>`;
      return;
    }
  }

  let activeTab = query.get('tab') || (existingWork ? inferTabFromWork(existingWork) : 'spirit');
  if (!['spirit', 'art', 'file'].includes(activeTab)) activeTab = 'spirit';

  // 状态模型
  const spiritForm = {
    name: '',
    codename: '',
    angel: '',
    dress: '',
    powerTier: 'B-A',
    encounter: 's1',
    aliases: '',
    avatar: BUILTIN_AVATARS[0] ? `preset:${BUILTIN_AVATARS[0].key}` : '',
    appearance: '',
    personality: '',
    background: '',
    ability: '',
    limit: '',
    summary: '',
    intro: '',
  };

  let artItems = [];
  let artTitle = '';
  let artSummary = '';
  let artUploadKind = 'avatar';

  let parsedParts = [];
  let fileTitle = '';
  let fileSummary = '';
  let fileIntro = '';
  let wbMode = 'merge';
  let bookName = '';
  let changelog = '';

  // 若是更新已有作品，预填现有数据
  if (existingWork) {
    fileTitle = artTitle = existingWork.title;
    fileSummary = artSummary = spiritForm.summary = existingWork.summary || '';
    fileIntro = spiritForm.intro = existingWork.intro || '';
    wbMode = existingWork.wbMode || 'merge';
    bookName = existingWork.bookName || '';
    if (existingWork.parts.length === 1 && existingWork.parts[0].kind === 'spirit') {
      Object.assign(spiritForm, existingWork.parts[0].data || {});
    } else if (existingWork.parts.every(p => p.kind === 'avatar' || p.kind === 'cg')) {
      artItems = existingWork.parts.map(p => ({
        kind: p.kind,
        op: p.op,
        targetKey: p.targetKey,
        ...p.data,
        previewUrl: `/api/images/${p.data.image}.webp`,
      }));
    } else {
      parsedParts = existingWork.parts.map(p => ({
        checked: true,
        kind: p.kind,
        op: p.op,
        name: p.name,
        target_key: p.targetKey,
        target_alt: p.targetAlt,
        data: p.data,
      }));
    }
  }

  // 检查是否从角色卡开场页一键带草稿跳转（?from=card-spirit 或 ?from=card-save）
  const fromCard = query.get('from') || '';
  if (!existingWork && fromCard) {
    const incoming = await pullIncomingCardDraft();
    if (incoming?.type === 'spirit' && incoming.spirit) {
      activeTab = 'spirit';
      const s = incoming.spirit;
      Object.assign(spiritForm, {
        name: s.name || '',
        codename: s.codename || '',
        angel: s.angel || '',
        dress: s.dress || '',
        powerTier: s.powerTier || 'B-A',
        encounter: s.encounter || 's1',
        aliases: s.aliases || '',
        avatar: String(s.avatar || '').replace(/^avatar:/, '') || spiritForm.avatar,
        appearance: s.appearance || '',
        personality: s.personality || '',
        background: s.background || '',
        ability: s.ability || '',
        limit: s.limit || '',
      });
    } else if (incoming?.type === 'save' && incoming.save) {
      activeTab = 'file';
      fileTitle = incoming.save.name || '自定义开局存档';
      parsedParts = [
        {
          checked: true,
          kind: 'save',
          op: 'add',
          name: fileTitle,
          data: { name: fileTitle, draft: incoming.save.draft },
        },
      ];
    }
  }

  const draw = () => {
    const loggedInHint = authState.user
      ? `<span style="font-size:12.5px;color:var(--ink-3)">单次上限 ${authState.user.maxUploadMb || 20} MB</span>`
      : `<button type="button" class="btn" id="btnStudioLogin">先登录再发布</button>`;

    container.innerHTML = `
      <div class="ws-studio">
        <div class="ws-detail-nav">
          <a data-nav href="${esc(buildHref(existingWork ? `/w/${existingWork.id}` : '/'))}" class="ws-back">
            ${icon('back')}<span>${existingWork ? '返回作品' : '返回列表'}</span>
          </a>
          ${loggedInHint}
        </div>

        <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px">
          <div class="ws-tabs" role="tablist">
            <button type="button" data-st-tab="spirit" class="${activeTab === 'spirit' ? 'is-active' : ''}">新建角色</button>
            <button type="button" data-st-tab="art" class="${activeTab === 'art' ? 'is-active' : ''}">上传图包</button>
            <button type="button" data-st-tab="file" class="${activeTab === 'file' ? 'is-active' : ''}">导入文件</button>
          </div>
          ${
            activeTab === 'spirit'
              ? `<div style="display:flex;gap:8px;flex-wrap:wrap">
                  <button type="button" class="btn" id="btnCopyAiSpec">${icon('copy')}<span>复制 AI 生成协议</span></button>
                  <button type="button" class="btn" id="btnPasteSpiritJson">粘贴 JSON 填入</button>
                </div>`
              : ''
          }
        </div>

        <div id="studioBody"></div>
      </div>`;

    $('#btnStudioLogin', container)?.addEventListener('click', async () => {
      await ensureAuth();
      draw();
    });

    $$('[data-st-tab]', container).forEach(btn => {
      btn.onclick = () => {
        activeTab = btn.dataset.stTab;
        draw();
      };
    });

    const body = $('#studioBody', container);
    if (activeTab === 'spirit') mountSpiritTab(body);
    else if (activeTab === 'art') mountArtTab(body);
    else mountFileTab(body);
  };

  function mountSpiritTab(root) {
    const presetOptions = BUILTIN_AVATARS.slice(0, 48)
      .map(a => {
        const val = `preset:${a.key}`;
        const label = `${a.roleName}${a.variant ? ` · ${a.variant}` : ''}`;
        return `<option value="${esc(val)}" ${spiritForm.avatar === val ? 'selected' : ''}>内置预设 · ${esc(label)}</option>`;
      })
      .join('');
    const customHashOpt = /^[0-9a-f]{64}$/i.test(spiritForm.avatar)
      ? `<option value="${esc(spiritForm.avatar)}" selected>已上传专属头像 (${esc(spiritForm.avatar.slice(0, 8))})</option>`
      : '';

    root.innerHTML = `
      <div class="ws-studio-split">
        <form id="spiritFormEl" class="ws-panel">
          <div class="ws-row-2">
            <div class="ws-field">
              <label>角色姓名 *</label>
              <input class="ws-input" name="name" maxlength="24" placeholder="如：星野纱雾（勿与原作精灵重名）" value="${esc(spiritForm.name)}" required>
            </div>
            <div class="ws-field">
              <label>识别代号</label>
              <input class="ws-input" name="codename" maxlength="32" placeholder="如：Stargazer / 观星者" value="${esc(spiritForm.codename)}">
            </div>
          </div>

          <div class="ws-row-2">
            <div class="ws-field">
              <label>显现天使</label>
              <input class="ws-input" name="angel" maxlength="48" placeholder="如：星象仪（Astrolabe）" value="${esc(spiritForm.angel)}">
            </div>
            <div class="ws-field">
              <label>神威灵装</label>
              <input class="ws-input" name="dress" maxlength="80" placeholder="如：神威灵装·十一番" value="${esc(spiritForm.dress)}">
            </div>
          </div>

          <div class="ws-row-2">
            <div class="ws-field">
              <label>灵力阶位</label>
              <select class="ws-select" name="powerTier">
                ${POWER_TIERS.map(t => `<option value="${esc(t)}" ${spiritForm.powerTier === t ? 'selected' : ''}>${t ? `${t} 阶` : '不指定'}</option>`).join('')}
              </select>
            </div>
            <div class="ws-field">
              <label>推荐登场阶段</label>
              <select class="ws-select" name="encounter">
                <option value="s1" ${spiritForm.encounter === 's1' ? 'selected' : ''}>早期相遇</option>
                <option value="s2" ${spiritForm.encounter === 's2' ? 'selected' : ''}>中期介入</option>
                <option value="s3" ${spiritForm.encounter === 's3' ? 'selected' : ''}>后期终局</option>
              </select>
            </div>
          </div>

          <div class="ws-field">
            <label>角色头像（可上传立绘自动裁切为 256×256 WebP）</label>
            <div style="display:flex;gap:8px;align-items:center">
              <select class="ws-select" name="avatar" style="flex:1">${customHashOpt}${presetOptions}</select>
              <label class="btn" style="cursor:pointer;margin:0">
                <input type="file" id="spiritAvatarFile" accept="image/*" hidden>
                <span>上传头像</span>
              </label>
            </div>
          </div>

          <div class="ws-field">
            <label>外貌特征</label>
            <textarea class="ws-textarea" name="appearance" placeholder="发色、瞳色、常服与灵装视觉细节…">${esc(spiritForm.appearance)}</textarea>
          </div>

          <div class="ws-field">
            <label>性格侧写</label>
            <textarea class="ws-textarea" name="personality" placeholder="说话语气、日常反差、对待人类的态度…">${esc(spiritForm.personality)}</textarea>
          </div>

          <div class="ws-field">
            <label>身世背景与相遇契机</label>
            <textarea class="ws-textarea" name="background" placeholder="现界原因、过往经历、在天宫市的活动轨迹…">${esc(spiritForm.background)}</textarea>
          </div>

          <div class="ws-row-2">
            <div class="ws-field">
              <label>核心能力</label>
              <textarea class="ws-textarea" name="ability" placeholder="天使权能与战斗表现…">${esc(spiritForm.ability)}</textarea>
            </div>
            <div class="ws-field">
              <label>限制与代价</label>
              <textarea class="ws-textarea" name="limit" placeholder="反转风险、消耗或弱点…">${esc(spiritForm.limit)}</textarea>
            </div>
          </div>

          <div class="ws-field">
            <label>列表简介（可选）</label>
            <input class="ws-input" name="summary" maxlength="120" placeholder="一句话展示在工坊卡片上" value="${esc(spiritForm.summary)}">
          </div>

          ${
            existingWork
              ? `<div class="ws-field"><label>更新说明</label><input class="ws-input" id="spiritChangelog" maxlength="200" value="${esc(changelog)}"></div>`
              : ''
          }

          <button type="submit" class="btn primary" style="height:38px">
            ${existingWork ? `发布 v${existingWork.version + 1} 更新` : '立即发布角色'}
          </button>
        </form>

        <div style="position:sticky;top:72px;display:flex;flex-direction:column;gap:12px">
          <div id="spiritLivePreview">${renderSpiritDossier(spiritForm)}</div>
        </div>
      </div>`;

    const formEl = $('#spiritFormEl', root);
    formEl.addEventListener('input', e => {
      const t = e.target;
      if (t.name && t.name in spiritForm) {
        spiritForm[t.name] = t.value;
        $('#spiritLivePreview', root).innerHTML = renderSpiritDossier(spiritForm);
      }
    });

    $('#spiritAvatarFile', root)?.addEventListener('change', async e => {
      const file = e.target.files?.[0];
      if (!file) return;
      const user = await ensureAuth();
      if (!user) return;
      try {
        const uploaded = await uploadImageFile(file, 'avatar');
        spiritForm.avatar = uploaded.hash;
        toast('头像已裁切并上传');
        draw();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('#btnCopyAiSpec', container)?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(buildAiPrompt('spirit'));
        toast('已复制 AI 生成协议，发给任意 AI 即可生成角色 JSON');
      } catch {
        toast('复制失败，请检查剪贴板权限', 'error');
      }
    });

    $('#btnPasteSpiritJson', container)?.addEventListener('click', () => {
      const raw = prompt('粘贴 AI 输出的角色 JSON（支持单个角色对象或工坊包 JSON）：');
      if (!raw) return;
      try {
        const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
        const obj = JSON.parse(cleaned);
        const sp = obj.parts?.[0]?.data || obj.spirit || obj;
        for (const k of ['name', 'codename', 'angel', 'dress', 'powerTier', 'encounter', 'aliases', 'appearance', 'personality', 'background', 'ability', 'limit']) {
          if (sp[k] != null) spiritForm[k] = String(sp[k]);
        }
        if (obj.summary) spiritForm.summary = String(obj.summary);
        toast('已填入角色设定');
        draw();
      } catch {
        toast('JSON 格式无法识别，请确认复制完整', 'error');
      }
    });

    formEl.addEventListener('submit', async e => {
      e.preventDefault();
      const user = await ensureAuth();
      if (!user) return;
      const title = spiritForm.codename ? `${spiritForm.name} 〈${spiritForm.codename}〉` : spiritForm.name;
      const payload = {
        title,
        summary: spiritForm.summary || [spiritForm.angel, spiritForm.dress].filter(Boolean).join(' · '),
        intro: spiritForm.intro || '',
        cover: /^[0-9a-f]{64}$/i.test(spiritForm.avatar) ? spiritForm.avatar : null,
        changelog: $('#spiritChangelog', root)?.value || '',
        revision: existingWork?.revision,
        parts: [{ kind: 'spirit', op: 'add', data: { ...spiritForm } }],
      };
      await submitWork(payload, existingWork);
    });
  }

  function mountArtTab(root) {
    const roleDatalist = BUILTIN_SPIRITS.map(s => `<option value="${esc(s.name)}"></option>`).join('');
    const builtinRoleSet = new Set(BUILTIN_SPIRITS.map(s => s.name));

    root.innerHTML = `
      <datalist id="dalRoleList">${roleDatalist}</datalist>
      <div class="ws-panel">
        <div class="ws-row-2">
          <div class="ws-field">
            <label>图包标题 *</label>
            <input id="artTitleInp" class="ws-input" maxlength="80" placeholder="如：时崎狂三 · 私服与约会插画集" value="${esc(artTitle)}">
          </div>
          <div class="ws-field">
            <label>上传模式（自动转 WebP 省流格式）</label>
            <select id="artKindSel" class="ws-select">
              <option value="avatar" ${artUploadKind === 'avatar' ? 'selected' : ''}>方形头像（256×256，用于聊天与手机头像）</option>
              <option value="cg" ${artUploadKind === 'cg' ? 'selected' : ''}>正文插画（CG，随好感阶段在正文中演出）</option>
              <option value="sp" ${artUploadKind === 'sp' ? 'selected' : ''}>小手机相册动态图（SP，出现在角色朋友圈与相册）</option>
            </select>
          </div>
        </div>

        <label class="ws-dropzone" id="artDropzone">
          <input type="file" id="artFileInput" accept="image/*" multiple hidden>
          <div style="font-weight:500;margin-bottom:4px">点击或拖拽图片到此处批量添加</div>
          <div style="font-size:12.5px;color:var(--ink-3)">支持 PNG / JPG / WebP，浏览器本地自动裁切压缩后上传</div>
        </label>

        <div id="artItemsList" style="display:flex;flex-direction:column;gap:10px">
          ${artItems
            .map(
              (it, idx) => `
            <div class="ws-part-row" style="border:1px solid var(--line);border-radius:var(--r-sm);background:var(--bg-1)">
              <div style="display:flex;gap:12px;align-items:flex-start;flex-wrap:wrap">
                <img src="${esc(it.previewUrl)}" alt="" style="width:68px;height:68px;border-radius:6px;object-fit:cover;flex-shrink:0">
                <div style="flex:1;min-width:200px;display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px">
                  <input class="ws-input" list="dalRoleList" data-art-idx="${idx}" data-art-f="roleName" placeholder="角色姓名 *" value="${esc(it.roleName || '')}">
                  ${
                    it.kind === 'avatar'
                      ? `<input class="ws-input" data-art-idx="${idx}" data-art-f="variant" placeholder="变体名（留空可替换默认）" value="${esc(it.variant || '')}">
                         <select class="ws-select" data-art-idx="${idx}" data-art-f="op">
                           <option value="add" ${it.op === 'add' ? 'selected' : ''}>作为新候选头像</option>
                           <option value="replace" ${it.op === 'replace' ? 'selected' : ''}>替换原作默认头像</option>
                         </select>`
                      : `<input class="ws-input" data-art-idx="${idx}" data-art-f="title" placeholder="插画标题 *" value="${esc(it.title || '')}">
                         <select class="ws-select" data-art-idx="${idx}" data-art-f="stageMin">
                           ${ROMANCE_STAGES.map(s => `<option value="${s}" ${it.stageMin === s ? 'selected' : ''}>解锁：${s}</option>`).join('')}
                         </select>
                         <select class="ws-select" data-art-idx="${idx}" data-art-f="rating">
                           <option value="safe" ${it.rating === 'safe' ? 'selected' : ''}>日常全年龄</option>
                           <option value="ecchi" ${it.rating === 'ecchi' ? 'selected' : ''}>微醺亲密（默认模糊）</option>
                           <option value="nsfw" ${it.rating === 'nsfw' ? 'selected' : ''}>深度亲密（默认模糊）</option>
                         </select>
                         <input class="ws-input" data-art-idx="${idx}" data-art-f="cue" placeholder="画面触发情境描述" value="${esc(it.cue || '')}">`
                  }
                </div>
                <button type="button" class="btn danger" data-art-del="${idx}" style="height:30px;padding:0 10px">移除</button>
              </div>
            </div>`,
            )
            .join('')}
        </div>

        <div class="ws-field">
          <label>列表简介（可选）</label>
          <input id="artSumInp" class="ws-input" maxlength="120" value="${esc(artSummary)}" placeholder="简要说明包含哪些角色的头像或插画">
        </div>

        <button type="button" class="btn primary" id="btnPublishArt" style="height:38px" ${artItems.length ? '' : 'disabled'}>
          ${existingWork ? `发布 v${existingWork.version + 1} 更新` : `发布图包（${artItems.length} 张）`}
        </button>
      </div>`;

    $('#artTitleInp', root).oninput = e => {
      artTitle = e.target.value;
    };
    $('#artSumInp', root).oninput = e => {
      artSummary = e.target.value;
    };
    $('#artKindSel', root).onchange = e => {
      artUploadKind = e.target.value;
    };

    const handleFiles = async fileList => {
      const files = Array.from(fileList || []).filter(f => f.type.startsWith('image/'));
      if (!files.length) return;
      const user = await ensureAuth();
      if (!user) return;
      for (const f of files) {
        try {
          const serverKind = artUploadKind === 'avatar' ? 'avatar' : 'cg';
          const up = await uploadImageFile(f, serverKind);
          const baseName = f.name.replace(/\.[^.]+$/, '');
          const hitSpirit = BUILTIN_SPIRITS.find(s => baseName.includes(s.name));
          const roleName = hitSpirit ? hitSpirit.name : BUILTIN_SPIRITS[3]?.name || '时崎狂三';
          if (artUploadKind === 'avatar') {
            artItems.push({
              kind: 'avatar',
              op: 'add',
              roleName,
              variant: hitSpirit ? baseName.replace(hitSpirit.name, '').replace(/^[-_·\s]+/, '').slice(0, 16) : baseName.slice(0, 16),
              image: up.hash,
              previewUrl: up.url,
            });
          } else {
            artItems.push({
              kind: 'cg',
              subKind: artUploadKind,
              op: 'add',
              roleName,
              title: baseName.slice(0, 28) || '约会留影',
              stageMin: '心动',
              rating: 'safe',
              cue: baseName.slice(0, 80),
              image: up.hash,
              width: up.width,
              height: up.height,
              previewUrl: up.url,
            });
          }
        } catch (err) {
          toast(`${f.name}: ${err.message}`, 'error');
        }
      }
      if (!artTitle && artItems[0]) {
        artTitle = `${artItems[0].roleName} · 图包 (${artItems.length}P)`;
      }
      draw();
    };

    $('#artFileInput', root).onchange = e => handleFiles(e.target.files);
    const dz = $('#artDropzone', root);
    dz.ondragover = e => {
      e.preventDefault();
      dz.classList.add('is-drag');
    };
    dz.ondragleave = () => dz.classList.remove('is-drag');
    dz.ondrop = e => {
      e.preventDefault();
      dz.classList.remove('is-drag');
      handleFiles(e.dataTransfer?.files);
    };

    $$('[data-art-idx]', root).forEach(el => {
      el.oninput = el.onchange = () => {
        const item = artItems[Number(el.dataset.artIdx)];
        if (item) item[el.dataset.artF] = el.value;
      };
    });
    $$('[data-art-del]', root).forEach(btn => {
      btn.onclick = () => {
        artItems.splice(Number(btn.dataset.artDel), 1);
        draw();
      };
    });

    $('#btnPublishArt', root).onclick = async () => {
      const user = await ensureAuth();
      if (!user) return;
      if (!artTitle.trim()) {
        toast('请填写图包标题', 'error');
        return;
      }
      const parts = artItems.map(it => {
        if (it.kind === 'avatar') {
          const isReplace = it.op === 'replace' && builtinRoleSet.has(it.roleName);
          return {
            kind: 'avatar',
            op: isReplace ? 'replace' : 'add',
            target_key: isReplace ? `${it.roleName}|` : null,
            data: {
              roleName: it.roleName,
              variant: isReplace ? '' : it.variant || '',
              image: it.image,
            },
          };
        }
        return {
          kind: 'cg',
          op: 'add',
          data: {
            roleName: it.roleName,
            title: it.title || '新插画',
            kind: it.subKind === 'sp' ? 'sp' : 'cg',
            stageMin: it.stageMin || '相识',
            rating: it.rating || 'safe',
            cue: it.cue || it.title || '',
            image: it.image,
            width: it.width,
            height: it.height,
          },
        };
      });

      await submitWork(
        {
          title: artTitle.trim(),
          summary: artSummary.trim(),
          cover: artItems[0]?.image || null,
          revision: existingWork?.revision,
          parts,
        },
        existingWork,
      );
    };
  }

  function mountFileTab(root) {
    const hasEntries = parsedParts.some(p => p.kind === 'entry' && p.checked !== false);

    root.innerHTML = `
      <div class="ws-panel">
        <label class="ws-dropzone" id="fileDropzone">
          <input type="file" id="pkgFileInput" accept=".json,.png,application/json,image/png" hidden>
          <div style="font-weight:500;margin-bottom:4px">拖入或选择 .json / .png 文件自动拆包对比</div>
          <div style="font-size:12.5px;color:var(--ink-3)">支持：世界书 JSON、酒馆助手脚本 JSON、正则 JSON、开局存档 JSON、或修改后的整张角色卡 JSON/PNG（自动提取与原版差异）</div>
        </label>

        ${
          parsedParts.length
            ? `
          <div class="ws-row-2">
            <div class="ws-field">
              <label>作品标题 *</label>
              <input id="fileTitleInp" class="ws-input" maxlength="80" value="${esc(fileTitle)}">
            </div>
            <div class="ws-field">
              <label>列表简介</label>
              <input id="fileSumInp" class="ws-input" maxlength="140" value="${esc(fileSummary)}" placeholder="简要说明改动点或玩法">
            </div>
          </div>

          ${
            hasEntries
              ? `<div class="ws-row-2">
                  <div class="ws-field">
                    <label>世界书挂载方式</label>
                    <select id="wbModeSel" class="ws-select">
                      <option value="merge" ${wbMode === 'merge' ? 'selected' : ''}>并入角色主世界书（推荐，开箱即生效）</option>
                      <option value="separate" ${wbMode === 'separate' ? 'selected' : ''}>新建独立世界书并附加到本卡</option>
                    </select>
                  </div>
                  ${
                    wbMode === 'separate'
                      ? `<div class="ws-field"><label>独立世界书名称</label><input id="wbBookNameInp" class="ws-input" maxlength="64" value="${esc(bookName || `约战工坊·${fileTitle}`)}"></div>`
                      : '<div></div>'
                  }
                </div>`
              : ''
          }

          <div class="ws-field">
            <label>详细介绍（可选）</label>
            <textarea id="fileIntroInp" class="ws-textarea" placeholder="适用路线、触发关键词或注意事项…">${esc(fileIntro)}</textarea>
          </div>

          <div class="ws-parts-box">
            <div class="ws-parts-bar">
              <span>识别到 ${parsedParts.length} 个变更部件（取消勾选可排除不需要发布的项）</span>
            </div>
            ${parsedParts
              .map(
                (p, i) => `
              <label class="ws-part-row" style="cursor:pointer">
                <div class="ws-part-line">
                  <input type="checkbox" data-parse-idx="${i}" ${p.checked !== false ? 'checked' : ''}>
                  <span class="ws-part-tag">${esc(OP_LABEL[p.op] || p.op)} · ${esc(KIND_LABEL[p.kind] || p.kind)}</span>
                  <span class="ws-part-name">${esc(p.name)}</span>
                </div>
              </label>`,
              )
              .join('')}
          </div>

          ${
            existingWork
              ? `<div class="ws-field"><label>版本更新说明</label><input id="fileChangelogInp" class="ws-input" maxlength="200" value="${esc(changelog)}"></div>`
              : ''
          }

          <button type="button" class="btn primary" id="btnPublishFile" style="height:38px">
            ${existingWork ? `发布 v${existingWork.version + 1} 更新` : '立即发布'}
          </button>`
            : ''
        }
      </div>`;

    const uploadAndParse = async file => {
      if (!file) return;
      const user = await ensureAuth();
      if (!user) return;
      try {
        const buf = await file.arrayBuffer();
        const res = await api('/api/parse', {
          method: 'POST',
          body: buf,
          rawBody: true,
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-Filename': encodeURIComponent(file.name),
          },
        });
        parsedParts = (res.parts || []).map(p => ({ ...p, checked: true }));
        if (!parsedParts.length) {
          toast('该文件与原版 v1.6.0 完全一致，没有检测到新增或修改的部件', 'error');
          return;
        }
        if (!fileTitle) fileTitle = res.suggestedTitle || file.name.replace(/\.[^.]+$/, '');
        toast(`已识别 ${parsedParts.length} 个部件`);
        draw();
      } catch (err) {
        toast(err.message, 'error');
      }
    };

    $('#pkgFileInput', root).onchange = e => uploadAndParse(e.target.files?.[0]);
    const dz = $('#fileDropzone', root);
    dz.ondragover = e => {
      e.preventDefault();
      dz.classList.add('is-drag');
    };
    dz.ondragleave = () => dz.classList.remove('is-drag');
    dz.ondrop = e => {
      e.preventDefault();
      dz.classList.remove('is-drag');
      uploadAndParse(e.dataTransfer?.files?.[0]);
    };

    $('#fileTitleInp', root)?.addEventListener('input', e => (fileTitle = e.target.value));
    $('#fileSumInp', root)?.addEventListener('input', e => (fileSummary = e.target.value));
    $('#fileIntroInp', root)?.addEventListener('input', e => (fileIntro = e.target.value));
    $('#fileChangelogInp', root)?.addEventListener('input', e => (changelog = e.target.value));
    $('#wbBookNameInp', root)?.addEventListener('input', e => (bookName = e.target.value));
    $('#wbModeSel', root)?.addEventListener('change', e => {
      wbMode = e.target.value;
      draw();
    });

    $$('[data-parse-idx]', root).forEach(chk => {
      chk.onchange = () => {
        parsedParts[Number(chk.dataset.parseIdx)].checked = chk.checked;
      };
    });

    $('#btnPublishFile', root)?.addEventListener('click', async () => {
      const user = await ensureAuth();
      if (!user) return;
      const chosen = parsedParts.filter(p => p.checked !== false);
      if (!chosen.length) {
        toast('请至少保留一个部件', 'error');
        return;
      }
      if (!fileTitle.trim()) {
        toast('请填写作品标题', 'error');
        return;
      }
      await submitWork(
        {
          title: fileTitle.trim(),
          summary: fileSummary.trim(),
          intro: fileIntro.trim(),
          wbMode,
          bookName: wbMode === 'separate' ? bookName.trim() : null,
          changelog,
          revision: existingWork?.revision,
          parts: chosen.map(p => ({
            kind: p.kind,
            op: p.op,
            target_key: p.target_key ?? p.targetKey ?? null,
            target_alt: p.target_alt ?? p.targetAlt ?? null,
            data: p.data,
          })),
        },
        existingWork,
      );
    });
  }

  draw();
}

async function submitWork(payload, existingWork) {
  try {
    if (existingWork) {
      await api(`/api/works/${encodeURIComponent(existingWork.id)}/versions`, { method: 'POST', body: payload });
      toast(`已更新至 v${existingWork.version + 1}`);
      navigate(`/w/${existingWork.id}`);
    } else {
      const res = await api('/api/works', { method: 'POST', body: payload });
      toast('发布成功');
      navigate(`/w/${res.id}`);
    }
  } catch (err) {
    toast(err.message, 'error');
  }
}

function inferTabFromWork(w) {
  if (w.parts.length === 1 && w.parts[0].kind === 'spirit') return 'spirit';
  if (w.parts.every(p => p.kind === 'avatar' || p.kind === 'cg')) return 'art';
  return 'file';
}

async function pullIncomingCardDraft() {
  if (embedded) {
    try {
      const d = await callHost('takePublishDraft');
      if (d) return d;
    } catch {}
  }
  try {
    const raw = sessionStorage.getItem('dal_preview_publish_draft');
    if (raw) {
      sessionStorage.removeItem('dal_preview_publish_draft');
      return JSON.parse(raw);
    }
  } catch {}
  return null;
}
