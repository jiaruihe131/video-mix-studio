/* 混剪工作台 前端（无依赖，原生 JS） */
const $ = (s, r = document) => r.querySelector(s);
const app = $('#app');
let JOB = null, POLL = null, MODELS = [], ENV = null, SEL_MODEL = 'rules';
let PENDING_CUTS = {};   // 复核页跨原片暂存的切点改动：{ 原片名: [切点...] }。统一在最后一次性应用。
let REV_ITEMS = [];      // 复核页每条原片的原始切点（算段数用）
let REV_EXCLUDE = new Set();  // 客户手动勾选「不参与混剪」的原片名
let REV_EXCL_CHANGED = false; // 手动排除名单有没有被客户改过（决定「应用全部改动」要不要亮）

/* ── API 地址 ─────────────────────────────────────────────────────
   本机部署：同源，API_BASE 留空。
   GitHub Pages 部署：页面在 https://xxx.github.io，后端在本机 http://127.0.0.1:8765，
   需要把 API_BASE 指到本机。三处配置（优先级从高到低）：
     1) URL 参数 ?api=http://127.0.0.1:8765   （一次性，分享链接带参数最方便）
     2) localStorage.mix_api                  （浏览器记住）
     3) 默认：同源（''）                       （本机直接开 localhost 时）
   这样同一份前端既能放 GitHub Pages，也能直接由本机后端托管。
*/
let API_BASE = '';
try {
  const q = new URLSearchParams(location.search).get('api');
  API_BASE = q || localStorage.getItem('mix_api') || '';
} catch (_) { }
if (API_BASE.endsWith('/')) API_BASE = API_BASE.slice(0, -1);
const apiUrl = path => API_BASE + path;   // path 一律以 / 开头
const IS_CLOUD = !!API_BASE && !['localhost', '127.0.0.1', '::1'].includes(location.hostname);  // 页面在 GitHub Pages 等云端

/* 安装包：客户从这里下载，交给 WorkBuddy 安装。文件约 80 MB。
   ⚠️ 2026-12-03：加上?v=版本号，一是让客户一眼看到版本、二是防浏览器/CDN 缓存旧包。
   每次升版本，改这里的 SETUP_VER 和 SETUP_DATE 两个常量（和 VERSION 文件保持一致）。 */
const SETUP_VER = 'v23';
const SETUP_DATE = '2026-12-04';
/* ⚠️ 资产名本身就带版本号（setup-v19.zip）。
   以前资产叫 setup.zip，靠 <a download> 想改成中文名，但 GitHub 是跨域下载，
   浏览器会忽略 download 属性、直接用 URL 里的 setup.zip —— 客户重复下载就变成
   setup (1).zip，看着像没更新。资产名带版本后，下载下来就是 setup-v19.zip，一眼可见。
   每次升版：上传新名字的资产 + 改 SETUP_VER（资产名和这个常量必须一致）。 */
const SETUP_ZIP_URL = 'https://github.com/jiaruihe131/video-mix-studio/releases/download/setup-v1/setup-' + SETUP_VER + '.zip';
const VOICE_KIT_URL = 'https://github.com/jiaruihe131/video-mix-studio/releases/download/setup-v1/voice-kit-' + SETUP_VER + '.zip';
const setupLink = label => `<a href="${SETUP_ZIP_URL}" target="_blank" rel="noopener">${label}</a>`;
const voiceKitLink = label => `<a href="${VOICE_KIT_URL}" target="_blank" rel="noopener">${label}</a>`;
/* 首页下载说明：把版本、日期、两个包的区别一次说清（客户是小白，别让他猜） */
function setupNotice() {
  return `<div class="notice info" style="margin:0 0 12px">
    <b>还没装工具？</b>${setupLink('点这里下载安装包（约 80 MB）')}，下载后交给 WorkBuddy 装好就能用。
    <span class="hint">当前版本 ${SETUP_VER}（${SETUP_DATE} 更新）。已经装过的，看到这个版本就不用再下了。</span><br>
    <span class="hint">只是<span style="color:#c0392b">声纹没装 / 切不了</span>？不用重下整套，${voiceKitLink('单独下载声纹组件（约 83 MB）')} 就行。</span>
  </div>`;
}

/* GitHub Pages 上打开时，自动探一遍本机工具在哪个地址上，并自己把地址修好。
   ⚠️ 2026-12-10 改法：客户打开就红框，绝大多数是「本机工具没开 / 地址缓存过期」。
      旧版两个坑：① localStorage 里有地址就无条件相信、根本不验证，地址过期了也照用；
                  ② 只探一轮，WorkBuddy 刚把工具拉起来、端口还没 bind 完就误判红框。
      现在：缓存地址也要真探一次；探不通就自动换候选；一轮全不通等 1.2 秒再探一轮
      （覆盖工具正在启动的情况）；全不通才清掉过期缓存并显示引导。
   本机直接开 localhost 时同源，不需要探测。 */

/* 探一个地址通不通，加超时，避免某个地址卡住拖死整轮 */
function timeoutSignal(ms) {
  try { return AbortSignal.timeout(ms); } catch (_) { return undefined; }
}
async function probeBase(base, ms = 1800) {
  try {
    const r = await fetch(base + '/api/env', { cache: 'no-store', signal: timeoutSignal(ms) });
    return !!r.ok;
  } catch (e) { return false; }
}
/* 多地址、多轮探测。哪个通就记住哪个，下次直接用。 */
async function probeWithRetry(order, rounds = 2, gap = 1200) {
  for (let round = 0; round < rounds; round++) {
    for (const c of order) {
      if (await probeBase(c)) {
        if (c !== API_BASE) {
          API_BASE = c;
          try { localStorage.setItem('mix_api', c); } catch (_) { }
        }
        return true;
      }
    }
    if (round < rounds - 1) await new Promise(r => setTimeout(r, gap));  // 等工具启动完
  }
  return false;
}
async function ensureApiBase(force = false) {
  const localHost = ['localhost', '127.0.0.1', '::1'].includes(location.hostname);
  if (localHost) return true;
  // 候选顺序：URL 参数 / 缓存里记的地址优先，其次三个常见本机地址；去重
  let saved = '';
  try { saved = (new URLSearchParams(location.search).get('api') || localStorage.getItem('mix_api') || '').replace(/\/+$/, ''); } catch (_) { }
  const order = [];
  if (saved) order.push(saved);
  for (const c of LOCAL_CANDIDATES) if (!order.includes(c)) order.push(c);
  if (await probeWithRetry(order)) return true;
  // 全不通：缓存里的地址多半过期了，清掉，免得下次继续被它带偏
  try { localStorage.removeItem('mix_api'); } catch (_) { }
  API_BASE = '';
  showConnectError();
  return false;
}
async function resetApiBase() {
  try { localStorage.removeItem('mix_api'); } catch (_) { }
  API_BASE = '';
  if (await ensureApiBase(true)) location.reload();
  else showConnectError('连不上你电脑上的混剪工具。');
}
/* 「地址不对，重新填」——真的让客户填地址（2026-12-04 修）。
   旧版这个按钮只清缓存+自动探测，探测失败又被 showConnectError 的防重复 guard 吞掉，
   客户点了没有任何视觉变化；按钮叫「重新填」却不给填，名实不符。
   现在弹一个自定义输入框（不用 prompt：丑、部分浏览器会拦、客户看不懂），
   大白话说明 + 预填默认地址，填完存起来重连，每步都有 toast 反馈。
   ⚠️ Chrome 138+ 拦「公网页面 → 本机 fetch」，云端填了也可能连不上；
      所以卡片里明说「不知道就点打开本机工作台」，给客户正确出路。 */
function askApiBase() {
  let mask = $('#api-mask');
  if (!mask) {
    mask = document.createElement('div');
    mask.id = 'api-mask';
    mask.className = 'api-mask hidden';
    document.body.appendChild(mask);
  }
  let urlApi = '', saved = '';
  try { urlApi = new URLSearchParams(location.search).get('api') || ''; } catch (_) { }
  try { saved = localStorage.getItem('mix_api') || ''; } catch (_) { }
  const cur = urlApi || saved || 'http://127.0.0.1:8765';
  mask.innerHTML = `
    <div class="api-card">
      <div class="api-title">填一下你电脑上混剪工具的地址</div>
      <div class="api-tip">一般是下面这个，不用改。不确定就点「用默认地址」。</div>
      <input id="api-input" class="api-input" type="text" spellcheck="false"
             value="${esc(cur)}" placeholder="http://127.0.0.1:8765">
      <div class="api-tip" style="margin-top:10px">不知道地址？点最下面的<b>「打开本机工作台」</b>最省事，不用填。</div>
      <div class="row" style="margin-top:16px;justify-content:flex-end">
        <button class="btn sm" id="api-cancel">取消</button>
        <button class="btn sm" id="api-default">用默认地址</button>
        <button class="btn primary sm" id="api-ok">用这个地址重新连</button>
      </div>
    </div>`;
  mask.classList.remove('hidden');
  const inp = $('#api-input');
  try { inp.focus(); inp.select(); } catch (_) { }
  const close = () => mask.classList.add('hidden');
  $('#api-cancel').onclick = close;
  $('#api-default').onclick = () => { inp.value = 'http://127.0.0.1:8765'; inp.focus(); };
  mask.onclick = e => { if (e.target === mask) close(); };
  const submit = guard(async () => {
    let v = (inp.value || '').trim().replace(/\/+$/, '');
    if (!v) { toast('地址别留空', true); return; }
    if (!/^https?:\/\//i.test(v)) v = 'http://' + v;
    close();
    // 清掉 URL 里的 ?api= 参数：它优先级最高，不清的话填了也被它盖掉
    try { history.replaceState(null, '', location.pathname); } catch (_) { }
    try { localStorage.setItem('mix_api', v); } catch (_) { }
    API_BASE = v;
    clearConnectError();          // 先清 guard，否则探测失败时错误框不刷新
    toast('正在用你填的地址连接…');
    let ok = false;
    try { await api('/api/env'); ok = true; } catch (_) { ok = false; }
    if (ok) { toast('连上了，正在刷新'); setTimeout(() => location.reload(), 400); }
    else {
      clearConnectError();        // api() 内部可能已 show 过，再清一次
      showConnectError('你填的地址连不上。最省事：点「打开本机工作台」，或者让 WorkBuddy 把工具重启一下。');
    }
  });
  $('#api-ok').onclick = submit;
  inp.onkeydown = e => { if (e.key === 'Enter') submit(); };
}

const CONNECT_TIP = '连不上你电脑上的混剪工具。可能是工具没启动，也可能是浏览器拦住了。';

/* 本机工具地址候选：依次试，哪个通用哪个。
   为什么要有多个：浏览器对 loopback 的处理不一致 ——
   127.0.0.1 / localhost / [::1] 有时被系统或代理挡掉一个。 */
const LOCAL_CANDIDATES = ['http://127.0.0.1:8765', 'http://localhost:8765', 'http://[::1]:8765'];
const isLocalApi = b => !b || /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(b);
function apiCandidates() {
  const list = [];
  if (API_BASE) list.push(API_BASE);
  if (isLocalApi(API_BASE)) for (const c of LOCAL_CANDIDATES) if (!list.includes(c)) list.push(c);
  return list;
}
/* 打开本机工作台（浏览器新标签）。
   ⚠️ 这是 Chrome「本地网络访问」限制下最靠谱的出路：
   那个限制只挡**网页里的子资源请求**（fetch / 视频 / 图片），
   **顶级导航**（地址栏打开、window.open）到本机地址是允许的。
   所以让客户直接在本机页面里用，功能全都不受影响。 */
function openLocalApp() {
  const url = 'http://127.0.0.1:8765/';
  const w = window.open(url, '_blank');
  if (!w) { toast('浏览器拦住了新窗口，请手动在地址栏打开：' + url, true); return; }
  toast('已打开本机工作台（新标签），在那上面用就行');
}

const api = async (path, opt = {}) => {
  const cands = apiCandidates();
  let netFail = 0;
  for (const base of cands) {
    let r;
    try { r = await fetch(base + path, opt); }
    catch (e) { netFail++; continue; }   // 网络层不通 → 换下一个地址试
    const t = await r.text();
    let j; try { j = JSON.parse(t); } catch { j = { error: t.slice(0, 200) }; }
    if (!r.ok) throw new Error(j.error || ('请求失败 ' + r.status));
    if (base !== API_BASE) {            // 记住这次能通的地址，下次直接用
      API_BASE = base;
      try { localStorage.setItem('mix_api', base); } catch (_) { }
    }
    return j;
  }
  showConnectError();
  const err = new Error(CONNECT_TIP); err.net = true; throw err;
};
const post = (p, b = {}) => api(p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* 连不上本机工具时，别再把英文 Failed to fetch 丢给客户。直接给他能照做的步骤。
   ⚠️ 2026-12-02 用户反馈（「我电脑里有安装包啊……」）：
      原来第 1 步就是「先下载安装包」，默认客户没装 →
      客户明明早就装好了，看到这句话反而困惑。
      改成：**主推「让 WorkBuddy 重启工具」**（绝大多数情况只是工具没开着），
      把「重新安装」降级成第 3 步的兜底。 */
function showConnectError(msg) {
  const box = $('#connect-alert'); if (!box || box.dataset.on) return;
  box.dataset.on = '1';
  box.className = 'connect-alert';
  box.innerHTML = `<b>⚠️ ${esc(msg || CONNECT_TIP)}</b>
    <div style="margin-top:8px;background:#fff8e6;border-left:4px solid #f59e0b;padding:10px 12px;border-radius:6px">
      <div style="font-size:15px;font-weight:700;color:#92400e">👉 双击「打开混剪工作台」图标，一下就好</div>
      <div style="margin-top:6px;line-height:1.8">本机常驻服务暂时没连上。<b>网页这边点什么都没用</b>：回到桌面双击一次<b>「打开混剪工作台」</b>，它会自动把常驻服务重新注册并打开工作台，之后不用再管。</div>
      <div style="margin-top:6px;line-height:1.8">双击后<b>回到这个网页刷新一下</b>就行。要是双击也打不开，再跟 WorkBuddy 说：<b>「混剪工具连不上了，帮我重启一下」</b>。</div>
      <div class="row" style="margin-top:10px"><button class="btn primary sm" id="conn-copy">复制这句话发给 WorkBuddy</button></div>
    </div>
    <div style="margin-top:10px;font-size:13px;color:#5a6675;line-height:1.8">
      <b>几点说明：</b><br>
      · 服务装好后是<b>系统常驻</b>的，不依赖 WorkBuddy 开着，关掉 WorkBuddy 也不会断。<br>
      · 你上传的视频、做好的成片都还在，重启不会丢。<br>
      · 还是连不上？可能是浏览器拦了本机访问，<b>直接用本机地址打开工作台</b>（下面第一个按钮）。
    </div>
    <div class="row" style="margin-top:10px"><button class="btn sm" id="conn-local">打开本机工作台</button><button class="btn sm" id="conn-retry">重新连接（工具已开再点）</button><button class="btn sm" id="conn-reset">地址不对，重新填</button></div>`;
  $('#conn-retry').onclick = () => { clearConnectError(); probeConnection(); };
  $('#conn-local').onclick = openLocalApp;
  $('#conn-reset').onclick = askApiBase;
  $('#conn-copy').onclick = copySupportInfo;
}
/* 客户不用懂技术，点一下就把「让 WorkBuddy 重启工具」这句话复制好。
   2026-12-07 改：红框主推找 WorkBuddy，不再让客户干点「重新连接」——
   工具没开时那个按钮点一百次也没用，只会让人越点越烦。 */
function copySupportInfo() {
  const text = '混剪工具连不上了，帮我重启一下';
  const ok = () => toast('这句话已复制，发给 WorkBuddy 就行');
  const fallback = () => {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); ok(); }
    catch (e) { toast('复制不了，请把这句话发给 WorkBuddy：' + text, true); }
    ta.remove();
  };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(ok).catch(fallback);
  else fallback();
}
function fallbackCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select();
  try { document.execCommand('copy'); toast('已复制，发给 WorkBuddy 就行'); }
  catch (e) { toast('复制不了，请把这段话发给 WorkBuddy：' + text, true); }
  ta.remove();
}
function clearConnectError() {
  const box = $('#connect-alert'); if (!box) return;
  box.dataset.on = ''; box.className = 'hidden'; box.innerHTML = '';
}
async function probeConnection() {
  // 用带重试的探测：一轮不通时，工具可能正在启动，等一下再探一轮，别急着甩红框
  const cands = apiCandidates();
  if (await probeWithRetry(cands)) { clearConnectError(); return true; }
  showConnectError(); return false;
}
const fmtSize = n => n > 1e9 ? (n / 1e9).toFixed(1) + ' GB' : n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB';
const fmtT = s => { s = Math.round(s); return s >= 60 ? Math.floor(s / 60) + ' 分 ' + (s % 60) + ' 秒' : s + ' 秒'; };
/* 切割耗时预估。
   ⚠️ 客户的电脑和开发机完全不是一回事（Windows / 4 核 / 无独显 vs 8 核 Mac），
   速度能差好几倍。拿开发机的秒数去报，客户等半天没动静会以为卡死。
   所以：后端每切完一批就把「这台电脑切一条要多少秒」记进 _speed.json，
   前端优先用**本机实测值**；没测过才退回保守默认值。 */
const DEF_SPLIT_PER = 300;   // 首次切割，默认 5 分钟/条（含转写文案）
const DEF_RECUT_PER = 90;    // 重切（转写有缓存），默认 1.5 分钟/条
function measuredPer() {
  const s = ENV && ENV.speed && Number(ENV.speed.per_video);
  return (s && s > 1) ? s : null;
}
const splitEta = n => fmtT(Math.max(90, measuredPer() || DEF_SPLIT_PER) * n + 60);
const recutEta = n => fmtT(Math.max(60, (measuredPer() || DEF_RECUT_PER)) * 0.75 * n + 150);
/* 用了实测值就告诉客户「这是按你这台电脑算的」，别让他以为是拍脑袋的数 */
const etaNote = () => measuredPer() ? '（按你这台电脑实测的速度算）' : '';

/* 环境检查：缺「声纹组件」时**必须在客户点开始之前**就告诉他。
   教训（2026-12-02）：环境提示原来只在首页显示，客户一进任务页就看不到，
   于是点了「开始自动切割」干等 15 分钟 —— 实际上一条都没跑成
   （后台在无限重启崩溃的子进程）。现在切割第一步也拦一道。 */

/* 「复制安装指令」：客户点了把这段话发给 WorkBuddy。
   ⚠️ **这段话必须自带全部上下文**（2026-12-02 客户环境实测）：
   客户那边的 WorkBuddy 从来没读过这个项目，没有 memory、没有这次对话历史，
   不知道工具叫什么、装在哪、装完要干什么。所以必须写清楚：
     ① 缺什么、不装会怎样
     ② 安装脚本的**绝对路径**（后端给的，客户那边路径不一定一样）
     ③ 装完要做什么、下一步别做什么
   以前这段话只说「装组件」，WorkBuddy 收到只能猜 → 来回问三轮。 */
function bindEnvFix(sel) {
  const fix = $(sel);
  if (!fix) return;
  fix.onclick = () => {
    const inst = (ENV && ENV.installer) || '';
    let text = '请帮我给「混剪工具」装运行组件。\n'
      + '情况：这台电脑缺组件，不装的话「原片自动切割」会直接失败（原片切不了；已经切好的片段不受影响）。\n'
      + '工具已经在这台电脑上了，安装脚本是这个文件：\n';
    text += inst ? '  ' + inst + '\n' : '  （在工具目录的 scripts/ 下面，文件名 install_all.py）\n';
    text += '\n请运行它，把最后的输出发我。\n'
      + '装之前先别点「开始自动切割」，点了会直接失败。\n'
      + '装完这一步就不用管别的了，网页会自己继续。';
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => toast('已复制，发给 WorkBuddy 就行'), () => fallbackCopy(text));
    else fallbackCopy(text);
  };
}
/* 缺「声纹组件」时能不能开始切割？
   ⚠️ 缺了是**必然失败**，不是「效果差一点」→ 按钮直接拦住，别让客户点了白等十几分钟。
      （2026-12-02 客户真实经历：点了以后转圈 15 分钟，一条都没切出来。） */
/* 探测本身失败（机器刚睡醒、文件被占用、子进程起不来）≠ 组件没装。
   ⚠️ 2026-12-03 实测踩到：工具连开十几个小时后，探测会失败，
      网页就报「你的电脑还缺组件，引导去重装 2GB」—— 纯误报，组件一直都在。
      所以探测失败时：不报缺组件、不禁用按钮，只提示「再检查一次」。 */
function envProbeFailed() { return !!(ENV && (ENV.probe_error || ENV.stale)); }
function needVoice() { return !!(ENV && !ENV.voice && !ENV.probe_error && !ENV.stale); }

/* 重新检查环境的按钮（首页 + 切割第一步 + 正在切割页都有） */
function bindEnvRecheck(sel) {
  const b = $(sel);
  if (!b) return;
  b.onclick = () => recheckEnv(b);
}

/* ⚠️ 2026-12-04：进程失效时的「重启工具」按钮。
   跟「装组件」是两回事 —— 组件都在，只要重启一下进程。
   话术里必须写清楚「不用重装」，不然客户又去下 80MB 安装包。 */
function bindEnvRestart(sel) {
  const b = $(sel);
  if (!b) return;
  b.onclick = () => {
    const dir = (ENV && ENV.skill_dir) || '';
    let text = '请帮我把「混剪工具」重启一下。\n'
      + '情况：网页提示进程已经失效（开着太久会这样，不是缺组件，**不需要重装**）。\n'
      + '工具目录：\n  ' + (dir || '（在技能目录 video-mix-studio 下）') + '\n'
      + '请运行里面的 webapp/restart.sh（Windows 用 restart.bat）重启，'
      + '或者直接重新起 server.py --port 8765。\n'
      + '重启完我刷新网页就行，已上传的视频和成片都不会丢。';
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => toast('已复制，发给 WorkBuddy 就行'), () => fallbackCopy(text));
    else fallbackCopy(text);
  };
}

/* ── 工具版本体检 ────────────────────────────────────────────────
   客户手上的工具可能是几周前装的旧版，在他们电脑上会出各种问题
   （Windows 找不到声纹、切不出片段、缺 start.bat…）。
   网页要能自己发现「装的是旧版」，直接告诉他怎么修，而不是等他撞墙。 */
function toolProblem() {
  const t = ENV && ENV.tool;
  if (!t) return null;
  // 体检没跑通 ≠ 工具有问题。先让客户重新检查，别急着让他重装。
  if (t.probe_error) return null;
  if (t.missing && t.missing.length)
    return { kind: 'incomplete', text: `你的混剪工具不完整，缺 ${t.missing.length} 个文件（少了就功能不全）。` };
  if (t.broken && t.broken.length)
    return { kind: 'incomplete', text: '你的混剪工具有几个文件没装全（可能是解压没解完）。' };
  if (t.latest && t.version && t.version !== t.latest)
    return { kind: 'old', text: `你的混剪工具是旧版本（现在 ${t.version}，最新 ${t.latest}），有些功能用不了。` };
  return null;
}
function toolWarnBlock() {
  const p = toolProblem();
  if (!p) return '';
  return `<div class="notice warn" style="margin:12px 0 0">
    <b class="need">⚠️ ${esc(p.text)}</b>
    <div class="hint" style="margin-top:6px">解决办法：<b>重新下载安装包</b>（这个网页首页有下载链接，当前是 ${SETUP_VER} · ${SETUP_DATE}），
      把下载的 zip 发给 WorkBuddy，跟他说一句「重新安装混剪工具」，他覆盖装一下就好了。
      你已经上传的视频和做好的成片不会丢（那些不在工具包里）。</div>
    <div class="row" style="margin-top:10px">
      <button class="btn sm" id="tool-fix">复制重装说明，发给 WorkBuddy</button>
      <button class="btn sm" id="tool-recheck">装好了，重新检查</button></div>
  </div>`;
}
function bindToolFix(sel) {
  const b = $(sel);
  if (!b) return;
  b.onclick = () => {
    const t = (ENV && ENV.tool) || {};
    const miss = (t.missing || []).concat(t.broken || []);
    let text = '请帮我把混剪工具重新安装一下。\n'
      + '情况：客户电脑上装的版本太旧 / 文件不完整'
      + (miss.length ? '（缺：' + miss.join('、') + '）' : '')
      + (t.version ? `（当前版本 ${t.version}${t.latest ? '，最新 ' + t.latest : ''}）` : '')
      + '。\n'
      + '怎么办：让客户重新下载安装包（网页首页有下载链接），把新的 zip 解压覆盖到原来的工具目录即可。\n'
      + '注意：不要动客户的数据目录（默认 ~/MixStudioData），视频素材和做好的成片都在那里，覆盖工具包不会丢。';
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => toast('已复制，发给 WorkBuddy 就行'), () => fallbackCopy(text));
    else fallbackCopy(text);
  };
}
function bindToolRecheck(sel) {
  const b = $(sel);
  if (!b) return;
  b.onclick = () => recheckEnv(b);
}

function envWarnBlock() {
  if (!ENV) return '';
  /* 探测没跑通 → 不是缺组件，别吓客户去重装。 */
  if (ENV.probe_error) {
    return `<div class="notice warn" style="margin:12px 0 0">
    <b class="need">⚠️ 刚才没检测成功（<b>不是</b>缺组件，别急着重装）</b>
    <div class="hint" style="margin-top:6px">多半是电脑刚睡醒、或者文件被别的程序占着。点「重新检查」再试一次就行。
      一直不行，就让 WorkBuddy 把混剪工具重启一下（工具开着的时候有时候会这样，关掉重开就好）。</div>
    <div class="row" style="margin-top:10px">
      <button class="btn sm" id="env-recheck2">重新检查</button></div>
  </div>`;
  }
  const miss = [];
  if (!ENV.voice) miss.push('声纹组件（认出哪里换了人要用，原片入口必需）');
  if (!ENV.ffmpeg) miss.push('视频处理组件（ffmpeg）');
  if (!miss.length) return '';
  return `<div class="notice bad" style="margin:12px 0 0">
    <b class="need">⚠️ 你的电脑还缺组件，现在开始切会失败</b>
    <div style="margin-top:6px">缺：${miss.map(esc).join('；')}</div>
    <div class="hint" style="margin-top:6px">这不是网页的问题，是这台电脑上少装了一个组件。
      先让 WorkBuddy 把它装上（只装缺的那部分，装一次就好），然后点「装好了，重新检查」，
      检查通过就能开始切了。</div>
    <div class="row" style="margin-top:10px">
      <button class="btn sm" id="env-fix2">复制安装指令，发给 WorkBuddy</button>
      <button class="btn sm" id="env-recheck">装好了，重新检查</button></div>
  </div>`;
}

/* 重新检查环境：客户装完组件后点一下就能继续，不用自己刷新整个页面。
   （环境探测要起 Python 子进程，慢机器上要几秒，所以按钮给个提示。） */
async function recheckEnv(btn) {
  if (btn) { btn.disabled = true; btn.textContent = '正在检查…'; }
  // fresh=1：让后端重新探一遍，别拿 5 分钟前的旧缓存骗人
  try { ENV = await api('/api/env?fresh=1'); } catch (_) { }
  if (JOB) render(); else viewHome();   // 首页没有 JOB，render() 会直接返回
  if (envProbeFailed()) toast('还是没检测成功。让 WorkBuddy 把混剪工具重启一下（关掉重开就好）', true);
  else if (needVoice()) toast('还是缺组件，让 WorkBuddy 把安装脚本跑完再试');
  else toast('检查通过，可以开始了');
}
const L = i => String.fromCharCode(65 + i);

/* ── 区间锁定播放器 ───────────────────────────────────────────────
   原生 video controls 的进度条走的是整条原片，拖一下就跑到别的段，客户迷惑。
   这里去掉原生 controls，自绘一条只在本段 [start,end] 内走的进度条：
     · 进度条 0~1000 映射本段起止，显示"片段内时间 / 段长"
     · 拖动 seek 锁死在区间内，拖不出去
     · 播放到 end 自动暂停（rAF 逐帧盯，不用低频 timeupdate）
   getBounds() 返回 [start,end]，可动态（红线拖动后段边界会变）。
*/
function wireSegPlayer(video, getBounds, opt = {}) {
  if (!video) return null;
  video.removeAttribute('controls');
  video.playsInline = true;
  const bar = document.createElement('div');
  bar.className = 'rp';
  bar.innerHTML = `<button type="button" class="rp-play" title="播放/暂停">▶</button>
    <input type="range" class="rp-seek" min="0" max="1000" value="0" step="1">
    <span class="rp-time">0:00 / 0:00</span>`;
  video.insertAdjacentElement('afterend', bar);
  const playBtn = bar.querySelector('.rp-play');
  const seek = bar.querySelector('.rp-seek');
  const timeEl = bar.querySelector('.rp-time');
  const mmss = s => { s = Math.max(0, Math.round(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  const bounds = () => { const [a, b] = getBounds(); return [Math.max(0, a || 0), Math.max((a || 0) + 0.5, b || (a || 0) + 1)]; };
  let raf = null, dragging = false;

  const paintTime = () => {
    const [a, b] = bounds();
    const cur = Math.max(a, Math.min(b, video.currentTime || a));
    timeEl.textContent = mmss(cur - a) + ' / ' + mmss(b - a);
    if (!dragging) seek.value = String(Math.round((cur - a) / (b - a) * 1000));
  };
  const stopWatch = () => { if (raf) { cancelAnimationFrame(raf); raf = null; } };
  const watch = () => {
    raf = null;
    const [a, b] = bounds();
    if (video.paused || video.ended) { paintTime(); return; }
    if (video.currentTime >= b - 0.05) {
      video.pause(); playBtn.textContent = '▶'; paintTime();
      if (opt.onEnd) opt.onEnd();
      return;
    }
    paintTime();
    raf = requestAnimationFrame(watch);
  };
  const startWatch = () => { stopWatch(); if (!video.paused) raf = requestAnimationFrame(watch); };
  const playFrom = t => {
    const [a, b] = bounds();
    let to = t == null ? video.currentTime : t;
    if (to < a || to >= b - 0.05) to = a;       // 停在段尾就从头播
    try { video.currentTime = to; } catch (_) {}
    video.play().then(() => { playBtn.textContent = '❚❚'; startWatch(); }).catch(() => {});
  };
  playBtn.onclick = () => {
    if (video.paused) playFrom(); else { video.pause(); playBtn.textContent = '▶'; stopWatch(); }
  };
  seek.addEventListener('pointerdown', () => { dragging = true; });
  seek.addEventListener('pointerup', () => { dragging = false; });
  seek.addEventListener('input', () => {
    const [a, b] = bounds();
    const to = a + (+seek.value / 1000) * (b - a);
    try { video.currentTime = Math.max(a, Math.min(b - 0.02, to)); } catch (_) {}
    paintTime();
  });
  video.addEventListener('timeupdate', () => {
    const [a, b] = bounds();
    // 兜底：万一越界（如被外部 seek），直接停在本段尾，不让它跑到下一段
    if (video.currentTime >= b + 0.02) { video.pause(); try { video.currentTime = b - 0.05; } catch (_) {} playBtn.textContent = '▶'; stopWatch(); }
    paintTime();
  });
  video.addEventListener('ended', () => { playBtn.textContent = '▶'; stopWatch(); paintTime(); });
  video.addEventListener('play', () => { playBtn.textContent = '❚❚'; startWatch(); });
  video.addEventListener('pause', () => { playBtn.textContent = '▶'; stopWatch(); paintTime(); });
  if (opt.ready) opt.ready(() => { const [a] = bounds(); try { video.currentTime = a; } catch (_) {} paintTime(); });
  else paintTime();
  return { playFrom, refresh: paintTime, video };
}

function toast(msg, bad) {
  const t = $('#toast'); t.textContent = msg; t.className = 'toast' + (bad ? ' bad' : '');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add('hidden'), bad ? 5000 : 2600);
}
const guard = fn => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message, true); } };

/* ───────── 步骤条 ───────── */
const FLOW = {
  raw: ['上传原片', '确认素材框架', '自动切割', '确认切割效果', '选择模型混剪', '更换背景音乐'],
  packed: ['打包指引', '上传切片', '体检', '选择模型混剪', '更换背景音乐'],
};
function stepIndex(job) {
  const s = job.stage;
  if (job.mode === 'raw') {
    if (s === 'queued' || s === 'splitting' || s === 'recutting') return 2;
    if (s === 'review') return 3;
    if (['ready', 'mixing'].includes(s)) return 4;
    if (s === 'done') return 5;
    return job.framework_ack ? 1 : (job.files.length ? 1 : 0);
  }
  if (s === 'done') return 4;
  if (['ready', 'mixing'].includes(s)) return 3;
  return job.files.length ? 2 : 1;
}
function stepsBar(job) {
  const cur = stepIndex(job);
  const last = FLOW[job.mode].length - 1;
  return `<ol class="steps">${FLOW[job.mode].map((n, i) =>
    `<li class="${i < cur ? 'done' : i === cur ? 'cur' : ''}"${i === last && job.stage === 'done' ? ' id="step-bgm" style="cursor:pointer"' : ''}>${n}</li>`).join('')}</ol>`;
}

/* ───────── 首页：两个入口 ───────── */
function viewHome() {
  stopPoll(); JOB = null; location.hash = '';
  app.innerHTML = `
  <h1>短视频混剪工作台</h1>
  <p class="lead">上传素材，自动切成段落，确认后再按段位随机拼接出一批互不重复的成片。</p>
  <p class="hint" style="margin:-4px 0 10px">安装包版本 ${SETUP_VER}（${SETUP_DATE} 更新）</p>
  <div id="local-banner"></div>
  <div id="cloud-guide"></div>
  <div id="active-banner"></div>
  <div id="cmd-banner"></div>
  <div class="entry">
    <div class="card" id="e-raw">
      <span class="tag">入口一</span>
      <h2>我有原片，帮我切割</h2>
      <p class="muted" style="margin:0">上传多条原片，自动按「换人 / 换镜头」切成段落。</p>
      <ul>
        <li>自动识别换人点，刀口落在话说完、画面整刀切换的位置</li>
        <li>切完在网页上给你<b>原片时间条 + 每个片段</b>，你确认后才开始混剪</li>
        <li>建议一次上传 5–15 条：条数越多，能拼出的不重复成片越多；太多则切割等待久</li>
      </ul>
      <div class="notice warn" style="margin:0"><b>前提：</b>这批原片的内容框架要基本一致（同样的段落顺序），否则拼出来内容不连贯。</div>
      <div class="cta"><button class="btn primary big">上传原片 →</button></div>
    </div>
    <div class="card" id="e-packed">
      <span class="tag">入口二</span>
      <h2>我已经切好并打包了</h2>
      <p class="muted" style="margin:0">自己按段落切好、按 A1 / B3 命名，直接上传混剪。</p>
      <ul>
        <li>页面里有打包指引，照着命名即可</li>
        <li>自动体检：缺段、重名、读不了的文件都会提示</li>
        <li>体检通过后直接进入混剪，不需要再确认切割</li>
      </ul>
      <div class="cta"><button class="btn big">查看指引并上传 →</button></div>
    </div>
  </div>
  <div id="home-env"></div>
  <div id="home-tool"></div>
  ${IS_CLOUD ? `<p class="hint" style="margin-top:18px">你现在用的是<b>网上的网页版地址</b>，也能正常操作。
    不过切视频、做混剪都在你自己电脑上跑，<b>建议到本机工作台操作</b>：<a href="http://127.0.0.1:8765/" target="_blank" rel="noopener">http://127.0.0.1:8765</a>
    —— 功能完全一样，而且更稳。点上面的<b>「打开本机工作台」</b>也可以。</p>`
    : `<p class="hint" style="margin-top:18px">你现在打开的是<b>本机地址</b>，功能都齐全。<b>平时就用这个地址</b>，
    记到收藏栏里最方便（网上那个地址也能用，不过本机更稳）。</p>`}`;
  $('#e-raw').onclick = guard(() => createJob('raw'));
  $('#e-packed').onclick = guard(() => createJob('packed'));
  /* 「打开本机工作台」按钮：Chrome 138+ 会拦公网页面 → 本机的子资源请求，
     但顶级导航到本机地址是允许的 —— 所以这一键是客户最省事的出路。 */
  const lb = $('#local-banner');
  if (lb) {
    lb.innerHTML = `<div class="notice info" style="margin:12px 0 0">
      <b>日常干活建议到本机工作台操作</b>（<span class="code">http://127.0.0.1:8765</span>）——
      这个网页也能正常用，不过视频和成片都在本机处理，用本机地址更稳、更顺手。
      <div class="row" style="margin-top:8px"><button class="btn sm" id="open-local">打开本机工作台</button>
      <span class="hint">新标签打开，功能完全一样</span></div></div>`;
    const ob = $('#open-local');
    if (ob) ob.onclick = openLocalApp;
  }
  // 进行中的任务：返回首页后还能一键回到运行页，不会"找不到任务"
  const RUNNING = { queued: '等 WorkBuddy', splitting: '切割中', recutting: '重切中', mixing: '混剪中', review: '待确认切割', ready: '待混剪' };
  api('/api/jobs').then(jobs => {
    const live = jobs.filter(j => RUNNING[j.stage]);
    if (!live.length) return;
    $('#active-banner').innerHTML = `<div class="notice info" style="margin:0 0 18px">
      <b>你有 ${live.length} 个任务还在进行中，点一下就能回到它的进度页：</b><br>
      ${live.map(j => `<a href="javascript:void(0)" class="active-job" data-job="${j.id}">→ ${esc(j.title)}（${RUNNING[j.stage]}）</a>`).join('<br>')}
    </div>`;
    $('#active-banner').querySelectorAll('.active-job').forEach(a => a.onclick = () => openJob(a.dataset.job));
  }).catch(() => { });
  updateNavBadge();
  api('/api/commands').then(c => {
    if (c.mode === 'workbuddy' && c.pending > 0) {
      $('#cmd-banner').innerHTML = `<div class="notice warn" style="margin:12px 0"><b>有 ${c.pending} 个任务等 WorkBuddy 处理。</b>
        请打开本机 WorkBuddy 说一句「处理混剪任务」，处理完这里会自动更新。</div>`;
    }
  }).catch(() => { });
  api('/api/env').then(e => {
    ENV = e; const miss = [];
    if (!e.ffmpeg) miss.push('ffmpeg');
    if (!e.voice) miss.push('声纹组件（识别换人点需要，原片入口不可用）');
    if (!e.asr) miss.push('文案转写组件（不影响使用，但无法检查「话说完」）');
    /* ⚠️ 2026-12-04：进程失效 ≠ 缺组件。
       开着太久的进程会被系统收回文件访问权 → 页面 403、探测全 false。
       这时候组件其实都在，**千万别让客户去重装 2GB**，只要重启工具。 */
    $('#home-env').innerHTML = e.stale
      ? `<div class="notice warn" style="margin-top:18px"><b>混剪工具的进程已经失效了</b>（开着太久会这样，不是你操作的问题）。
         组件都还在，<b>不用重装</b>。让 WorkBuddy 把混剪工具重启一下就能接着用。
         <div class="row" style="margin-top:8px"><button class="btn sm" id="env-restart">复制重启说明，发给 WorkBuddy</button><button class="btn sm" id="env-recheck-home">重新检查</button></div></div>`
      : e.probe_error
      ? `<div class="notice warn" style="margin-top:18px">刚才<b>没检测成功</b>（不是缺组件）：多半是电脑刚睡醒或文件被占用。
         点「重新检查」再试一次；一直不行就让 WorkBuddy 把混剪工具重启一下。
         <div class="row" style="margin-top:8px"><button class="btn sm" id="env-recheck-home">重新检查</button></div></div>`
      : miss.length
      ? `<div class="notice warn" style="margin-top:18px">运行环境缺少：${miss.map(esc).join('；')}。让 WorkBuddy 装好组件后刷新这个网页。<div class="row" style="margin-top:8px"><button class="btn sm" id="env-fix">复制安装指令，发给 WorkBuddy</button><button class="btn sm" id="env-recheck-home">装好了，重新检查</button></div></div>`
      : `<p class="hint" style="margin-top:16px">运行环境正常 · 可用磁盘 ${e.free_gb} GB · ${e.cpu} 核${e.speed && e.speed.per_video ? ' · 实测约 ' + fmtT(e.speed.per_video) + '切一条' : ''}</p>`;
    bindEnvFix('#env-fix');
    bindEnvRestart('#env-restart');
    bindEnvRecheck('#env-recheck-home');
    // 工具版本体检：老版本 / 缺文件 → 提醒客户重装
    const ht = document.getElementById('home-tool');
    if (ht) {
      ht.innerHTML = toolWarnBlock();
      bindToolFix('#tool-fix');
      bindToolRecheck('#tool-recheck');
    }
  }).catch(() => { });
  if (IS_CLOUD) {
    // ⚠️ 2026-12-02 用户反馈（「我电脑里有安装包啊……」）：
    //    原来第 2 步就是「下载安装包」，默认客户没装 → 已装的老客户看着困惑。
    //    改成：**先说「让 WorkBuddy 把工具打开」**（已装客户的唯一动作），
    //    「还没装」降级成第 2 步的括号补充。
    $('#cloud-guide').innerHTML = `<div class="notice warn" style="margin:0 0 18px">
      <b>这个网页只是操作窗口，真正干活的软件装在你自己电脑上——<b>视频不会上传到网上，全在你自己电脑上处理</b>。</b><br>
      按下面几步准备一次就行：
      <ol style="margin:10px 0 0;padding-left:20px;line-height:1.9">
        <li><b>让 WorkBuddy 把工具打开</b>：跟他说一声要开始用混剪工具（或者「帮我重启一下混剪工具」），他会帮你启动。<b>用的时候别把他关掉。</b></li>
        <li><b>（如果他说什么都没装）</b>${setupLink('点这里下载安装包（约 80 MB）')}，下载的文件叫 <b>setup-${SETUP_VER}.zip</b>，在 WorkBuddy 里发给他，让他装好。<b>这一步没做，后面切视频、做混剪都没法用。</b><span class="hint">文件名里 ${SETUP_VER} 就是版本号；重复下载时看到「(1)」，那只是浏览器怕覆盖旧文件，不是版本不对。</span></li>
        <li><b>（如果只是「声纹没装 / 提示切不了」）</b>不用重下整套，${voiceKitLink('单独下载声纹组件（约 83 MB）')}，文件名叫 <b>voice-kit-${SETUP_VER}.zip</b>，同样发给 WorkBuddy 装一下就行。</li>
        <li><b>建议到本机工作台操作</b>：点下面的<b>「打开本机工作台」</b>按钮（新标签打开 <span class="code">http://127.0.0.1:8765</span>）。
          <b>这个网页也能正常用</b>，不过切视频、下载成片都在本机跑，用本机地址更稳、更顺手，建议平时收藏这个地址。</li>
      </ol>
      <div class="row" style="margin-top:10px"><button class="btn primary" id="open-local2">打开本机工作台</button></div>
    </div>`;
    const ol2 = $('#open-local2');
    if (ol2) ol2.onclick = openLocalApp;
  }
  // 本机地址自检已由启动时 ensureApiBase() 在后台统一做，这里不再重复探
}
async function createJob(mode) {
  const j = await post('/api/jobs', { mode });
  openJob(j.id);
}

/* ───────── 任务页 ───────── */
function openJob(id) { location.hash = '#/job/' + id; }
async function loadJob(id) { JOB = await api('/api/jobs/' + id); return JOB; }
function stopPoll() { clearInterval(POLL); POLL = null; }

async function viewJob(id) {
  stopPoll();
  await loadJob(id);
  MODELS = await api('/api/models');
  // 环境检查要在**任何页面**都拿到，不能只在首页 —— 客户直接打开任务链接进来时，
  // 看不到「缺声纹组件」就会点开始，然后白等十几分钟。
  if (!ENV) { try { ENV = await api('/api/env'); } catch (_) { } }
  render();
  POLL = setInterval(async () => {
    try {
      const prev = JOB.stage + JOB.progress;
      await loadJob(id);
      const busy = ['queued', 'splitting', 'recutting', 'mixing'].includes(JOB.stage);
      if (busy) { patchBusy(); }
      else if (prev !== JOB.stage + JOB.progress) render();
      if (!busy && prev.startsWith('splitting') || !busy && prev.startsWith('mixing')) render();
    } catch { }
  }, 1500);
}

/* 每个阶段能退回到哪一步。两个入口共用，口径一致。 */
function backStep(j) {
  if (j.stage === 'done') return { label: '返回上一步，重新混剪', act: 'reuse' };
  if (j.stage === 'error') return { label: '返回上一步，重新调整', act: 'cancel' };
  // 复核页也要能退回切割第一步 —— 客户看完切点不满意时，
  // 顺手写一句「哪里没剪好」，我（WorkBuddy）照着改再重切。
  if (j.stage === 'review') return { label: '返回上一步，重新切割', act: 'back-cut' };
  return null;
}
function render() {
  if (!JOB) return;
  const j = JOB;
  const bs = backStep(j);
  const head = `<div class="row" style="margin-bottom:6px">
      <button class="btn sm" id="back">← 返回首页</button>
      ${bs ? `<button class="btn primary sm" id="back-step">← ${bs.label}</button>` : ''}
      <span class="muted">${j.mode === 'raw' ? '入口一 · 原片切割' : '入口二 · 已打包切片'}</span></div>
      <div id="tool-warn"></div>`;
  let body = '';
  if (j.stage === 'error') body = viewError();
  else if (j.mode === 'raw') body = viewRaw();
  else body = viewPacked();
  app.innerHTML = head + stepsBar(j) + body + bgmPanelShell(j);
  $('#back').onclick = viewHome;
  bind();
  bindEnvFix('#env-fix2');     // 切割第一步的环境提示按钮
  bindEnvFix('#env-fix3');     // 正在切割页（缺组件跑不起来时）
  bindEnvRecheck('#env-recheck');
  bindEnvRecheck('#env-recheck2');
  bindEnvRecheck('#env-recheck3');
  bindToolFix('#tool-fix');
  bindToolRecheck('#tool-recheck');
  // 工具版本体检：客户装的是旧版/缺文件时，直接告诉他怎么修
  const tw = $('#tool-warn');
  if (tw) tw.innerHTML = toolWarnBlock();
  updateNavBadge();
}

function viewError() {
  return `<div class="notice bad"><b>这一步没有成功</b><br>${esc(JOB.error)}
    <div class="hint" style="margin-top:8px">点「返回上一步」会回到可以重新操作的地方，改完再试一次即可。</div>
    <div class="row" style="margin-top:10px"><button class="btn primary sm" id="retry">返回上一步，重新调整</button></div></div>
    ${logBox()}`;
}
const logBox = () => JOB.log && JOB.log.length ? `<div class="logbox">${esc(JOB.log.join('\n'))}</div>` : '';

/* ───── 入口一 ───── */
function viewRaw() {
  const j = JOB, s = j.stage;
  const nFiles = (j.files || []).length;
  if (s === 'queued') return busyCard('已投递，等待 WorkBuddy',
    '任务已交给本机 WorkBuddy，它会完成切割。本页面会自动更新。',
    `${nFiles} 条原片，${j.has_cache ? `重切约 ${recutEta(nFiles)}（转写有缓存）` : `首次切割约 ${splitEta(nFiles)}（含转写文案，这一步最慢）`}${etaNote()}；需先在 WorkBuddy 里触发`,
    '打开本机 WorkBuddy，说一句「处理混剪任务」');
  if (s === 'recutting') return busyCard('只重切片段', '识别结果不变，只按新切点重切片段 + 验证接缝',
    `约 40 秒（一次重切全部改动过的原片）`);
  if (s === 'splitting') return busyCard('正在自动切割', '识别换人点 → 转写文案（最慢） → 校准刀口 → 切段 → 逐帧验证。切完你确认后，下一步才轮到「选模型混剪」',
    `${nFiles} 条原片，${j.has_cache ? `这次重切约 ${recutEta(nFiles)}（转写文案有缓存，只重跑识别和切段）` : `首次切割约 ${splitEta(nFiles)}。转写文案最耗时；同一批片重复切割会快很多`}${etaNote()}。实际随片长浮动`);
  if (s === 'review') return viewReview();
  if (s === 'ready' || s === 'mixing' || s === 'done') return viewMix();
  const n = j.files.length;
  return `
  <div class="card">
    <div class="card-h"><div><h2>① 上传原片</h2>
      <p class="muted" style="margin:0">建议 5 条以上、15 条以下。<br>
        <span class="hint">为什么：混剪是把每条原片的同一段互相替换，原片越多，每段能替换的版本就越多，能拼出的不重复成片也越多；但切割要一条条处理，条数太多等待会很久，所以建议一次别超过 15 条。</span></p></div></div>
    ${IS_CLOUD ? setupNotice() : ''}
    ${uploader('原片')}
  </div>
  <div class="card">
    <h2>② 确认这批素材的框架一致</h2>
    <p class="muted">混剪是把「每条原片的第 A 段、第 B 段……」互相替换。如果各条原片的段落顺序不同，拼出来会前言不搭后语。</p>
    <div class="framework">
      <div class="fw good"><b>框架一致（可以用）</b>
        <div class="seq"><span>开场痛点</span><span>产品介绍</span><span>成分卖点</span><span>试用号召</span></div>
        <div class="seq"><span>开场痛点</span><span>产品介绍</span><span>成分卖点</span><span>试用号召</span></div>
        <span class="hint">每条都是同样的段落顺序，只是换了人和说法。</span></div>
      <div class="fw badc"><b>框架不一致（会不连贯）</b>
        <div class="seq"><span>开场痛点</span><span>产品介绍</span><span>成分卖点</span><span>试用号召</span></div>
        <div class="seq"><span>产品介绍</span><span>试用号召</span><span>开场痛点</span><span>成分卖点</span></div>
        <span class="hint">顺序对不上，A 段互换后上下文会断掉。</span></div>
    </div>
    <label class="check ${j.framework_ack ? 'on' : ''}">
      <input type="checkbox" id="ack" ${j.framework_ack ? 'checked' : ''} ${n ? '' : 'disabled'}>
      <span><b class="need">👉 需要你确认：勾选这里</b><br>
      <span class="hint">我确认这批原片的素材框架基本一致（都是同样的段落顺序：开场 → 介绍 → 卖点 → 号召 …，只是换了人 / 换了说法）。</span></span>
    </label>
    <div class="segblock">
      <label id="seglabel"><b class="need">👉 需要你确认：这批原片一般切成几段</b></label>
      <div class="segpick" id="segpick">
        ${[4, 5, 6, 8, 10].map(v => `<button type="button" class="segbtn${v === 6 ? ' on' : ''}" data-seg="${v}">${v} 段</button>`).join('')}
        <button type="button" class="segbtn" data-seg="0">让它自己判断</button>
      </div>
      <input type="hidden" id="segs" value="6">
      <p class="hint" id="seghint"><b class="need">这一步很关键，一定要选：</b>混剪是「同位置互换」——第 A 段换第 A 段、第 B 段换第 B 段。所以每条原片必须切出<b>同样多段</b>，才能互相替换。
        切得不一样多的话，段数对不上的那几条会被直接排除，素材池就白白少一半。
        <br>不确定的话，选<b>6 段</b>（多数同类素材的常规段数），切完在下一步还能手动加减。</p>
    </div>
    <details style="margin-top:14px"><summary class="muted" style="cursor:pointer">高级：我对切点有要求（可选）</summary>
      <div class="form" style="margin-top:10px">
        <label>必须保留的切点</label><input id="inc" placeholder="秒数，逗号分隔，例如 18.9, 45.5">
        <label>不要的切点</label><input id="exc" placeholder="秒数，逗号分隔，例如 9.0, 64.2">
      </div>
      <p class="hint">第一次一般不用填。看过切割结果后，再来这里指定。</p>
    </details>
    <div class="fbblock" id="fbblock" data-fb-scope="cut">
      <div id="fb-prev-wrap" style="display:none">
        <label><b class="need">你上次的问题（我会照着改）</b></label>
        <div class="fb-prev" id="fb-prev"></div>
      </div>
      <div id="fb-types2">${fbTypesHTML()}</div>
      <textarea id="fb-again" rows="3" placeholder="补充说明（可选）：这次想怎么改"></textarea>
      <div class="row" style="margin-top:8px">
        <button class="btn sm" id="fb-send2" data-fb-send>发给 WorkBuddy</button>
        <span class="hint">选个类型再点这个，我就知道该改哪儿了。</span>
      </div>
    </div>
    ${envWarnBlock()}
    <div class="row" style="margin-top:18px">
      <button class="btn primary big" id="go-split" ${(n >= 2 && j.framework_ack && !needVoice()) ? '' : 'disabled'}>开始自动切割</button>
      <span class="hint">${n < 2 ? '少于 2 条没法互相替换，至少传 2 条；建议 5–15 条'
        : !j.framework_ack ? '请先勾选上面的确认'
        : needVoice() ? '你的电脑还缺组件，先让 WorkBuddy 装上再开始'
        : `共 ${n} 条原片${n > 15 ? '（超过 15 条，切割等待会比较久）' : n < 5 ? '（建议再补到 5 条以上，成片选择更多）' : ''}，${j.has_cache ? `这批原片上次切过，这次重切预计 ${recutEta(n)} 左右（转写文案有缓存，只重跑识别和切段；最坏情况切点全变要 11 分钟）${etaNote()}` : `首次切割预计 ${splitEta(n)} 左右（转写文案最慢，视片长而定）${etaNote()}`}`}</span>
    </div>
  </div>`;
}

function uploader(kind) {
  const j = JOB;
  return `<div class="drop" id="drop"><b>把${kind}拖到这里，或点击选择</b>
      <span class="hint">支持 mp4 / mov 等，可多选；文件只保存在你自己的电脑上</span>
      <input type="file" id="file" multiple accept="video/*,.mkv,.avi,.flv"></div>
    <div class="files" id="files" ${j.files.length ? '' : 'style="display:none"'}>
      ${j.files.map(f => `<div class="file"><span class="nm">${esc(f.name)}</span><span class="sz">${fmtSize(f.size)}</span>
        <button class="x" data-del="${esc(f.name)}" title="删除">×</button></div>`).join('')}
    </div>`;
}

function busyCard(title, sub, eta, action) {
  // ⚠️ 已经在跑，但发现缺组件 → 明确告诉客户「这条跑不起来，点取消」，别让他干等。
  // ⚠️ 2026-12-04：进程失效（stale）或探测失败时**不能**说缺组件 ——
  //    那时候组件其实都在，会把客户引去白装一遍。改成只提示重启。
  const stuck = (ENV && !ENV.voice && !ENV.stale && !ENV.probe_error && JOB.stage === 'splitting')
    ? `<div class="notice bad" style="margin:12px 0 4px">
        <b class="need">⚠️ 这条任务其实跑不起来：你的电脑缺「声纹组件」</b>
        <div class="hint" style="margin-top:6px">它会一直停在「识别换人点」，一条都切不出来。
          请先点下面的「取消」，让 WorkBuddy 把组件装上，装完再重新开始。</div>
        <div class="row" style="margin-top:8px"><button class="btn sm" id="env-fix3">复制安装指令，发给 WorkBuddy</button><button class="btn sm" id="env-recheck3">装好了，重新检查</button></div>
      </div>` : '';
  return `<div class="card"><h2><span class="spin"></span>${esc(title)}</h2>
    <p class="muted" style="margin:0">${esc(sub)}</p>
    ${stuck}
    ${action ? `<div class="notice bad" style="margin:12px 0 4px"><span class="need">👉 需要你操作：${esc(action)}</span></div>` : ''}
    ${eta ? `<div class="notice info" style="margin:12px 0 4px"><b>预计耗时：</b>${esc(eta)}。页面显示「已用时间」和当前步骤，不用干等；处理完会自动进入下一步。</div>` : ''}
    <div class="progress ind"><i></i></div>
    <div class="row"><b id="busy-step">${esc(JOB.progress || '准备中')}</b><span class="grow"></span>
      ${eta ? `<span class="hint" id="busy-elapsed">已用 0 秒</span>` : ''}
      <button class="btn sm danger" id="cancel">取消</button></div>
    <div class="logbox" id="busy-log">${esc((JOB.log || []).join('\n'))}</div>
    <p class="hint">声纹识别会占用较多内存，期间请不要同时运行其他大型软件。</p></div>`;
}
function patchBusy() {
  const a = $('#busy-step'); if (a) a.textContent = JOB.progress || '处理中';
  const l = $('#busy-log'); if (l) { l.textContent = (JOB.log || []).join('\n'); l.scrollTop = l.scrollHeight; }
  const m = $('#mix-prog'); if (m) renderMixProgress();
  const e = $('#busy-elapsed'); if (e) {
    const t0 = +(localStorage.getItem('mix_busy_start_' + JOB.id) || 0);
    if (t0) e.textContent = '已用 ' + fmtT((Date.now() - t0) / 1000);
  }
}

/* ───── 复核（确认闸门） ───── */
/* 原片时间条：每一段一个色块，宽度按段长比例；切点是**可拖动、可加、可删的红色竖线**。
   点色块 → 在完整原片里从该段起点播到终点（含前后切线）；
   拖红线 → 直接改这一刀的位置，客户拖到哪就切到哪（不再自动校准）；
   红线上的 ✕ → 删掉这一刀；「＋加一刀」→ 在时间条上点位置加一刀。*/

const segCode = i => String.fromCharCode(65 + i);   // 第 0 段 = A

/* 时间条内容：色块（每段一个）+ 红线（每刀一个，带 ✕ 删除）。
   刀数会变（客户能加刀/删刀），所以这个函数要能反复调用重建整条。 */
function tlBarHTML(cuts, total) {
  const bounds = [0, ...cuts, total];
  const blocks = [];
  for (let i = 0; i < bounds.length - 1; i++) {
    const a = bounds[i], e = bounds[i + 1], dur = e - a;
    const pct = Math.max(0.5, (dur / total) * 100);
    blocks.push(`<button type="button" class="tl-block" data-i="${i}" data-code="${segCode(i)}"
        data-start="${a.toFixed(3)}" data-end="${e.toFixed(3)}"
        style="width:${pct.toFixed(3)}%" title="${segCode(i)} ${a.toFixed(1)}–${e.toFixed(1)}s">
        <span class="tl-code">${segCode(i)}</span>${dur >= 8 ? `<span class="tl-dur">${dur.toFixed(0)}s</span>` : ''}</button>`);
  }
  const marks = cuts.map((c, i) => {
    const l = Math.min(99.9, (+c / total) * 100);
    return `<span class="tl-cut" data-i="${i}" style="left:${l.toFixed(3)}%"
        title="第${i + 1}刀 ${(+c).toFixed(2)}s · 左右拖动可改位置">
        <i>${i + 1}</i><b class="tl-x" title="删掉这一刀">✕</b></span>`;
  }).join('');
  return blocks.join('') + marks;
}

function timelineHTML(it, jid) {
  const total = it.duration || 1;
  return `<div class="tl-bar" data-total="${total}">${tlBarHTML(it.cuts || [], total)}</div>
    <div class="tl-axis"><span>0s</span><span>${(total / 2).toFixed(0)}s</span><span>${total.toFixed(0)}s</span></div>
    <div class="tl-tools">
      <button type="button" class="btn sm" data-addcut="1">＋ 加一刀</button>
      <button type="button" class="btn sm" data-delcut="1">－ 删掉最后一刀</button>
      <span class="hint" data-toolhint>要加一刀：点「＋ 加一刀」，再点时间条上想切的位置。要删：点红线上的 ✕。</span>
    </div>
    <div class="scrub">
      <div class="scrub-cell"><canvas class="scrub-cv before" width="180" height="320"></canvas>
        <b>刀口前一线</b><span class="scrub-t before">拖红线时显示</span></div>
      <div class="scrub-cell"><canvas class="scrub-cv after" width="180" height="320"></canvas>
        <b>刀口后一线</b><span class="scrub-t after">拖红线时显示</span></div>
      <div class="scrub-hint"><b>拖红线时看这里</b><br>左右两格是刀口前 / 后的真实画面。边拖边看，确定你想要的切割点。</div>
    </div>`;
}

/* ── 段数一致性：混剪按段位一一替换（A 段换 A 段、B 段换 B 段），
   所以每条原片必须切出同样多的段。段数不一样的少数派自动排除。 ── */
function revSegCounts() {
  const out = {};
  (REV_ITEMS || []).forEach(it => {
    const c = PENDING_CUTS[it.name] || it.cuts || [];
    out[it.name] = c.length + 1;
  });
  return out;
}

function revAlignInfo() {
  const counts = revSegCounts();
  const live = (REV_ITEMS || []).filter(it => !REV_EXCLUDE.has(it.name));
  if (!live.length) return { counts, majority: 0, oddNames: new Set(), live, joiners: [] };
  const tally = {};
  live.forEach(it => { tally[counts[it.name]] = (tally[counts[it.name]] || 0) + 1; });
  let majority = null;
  Object.keys(tally).map(Number).sort((a, b) => a - b).forEach(k => {
    if (majority === null || tally[k] > tally[majority]) majority = k;
  });
  const oddNames = new Set(live.filter(it => counts[it.name] !== majority).map(it => it.name));
  // 真正参与混剪的：段数 = 多数段数的那些（少数派自动排除，这跟后端一套口径）
  const joiners = live.filter(it => counts[it.name] === majority);
  return { counts, majority, oddNames, live, joiners };
}

/* 顶部「段数一致性」面板 + 每条原片的状态角标 */
function refreshAlignBar() {
  const box = $('#rev-align'); if (!box) return;
  const info = revAlignInfo();
  document.querySelectorAll('.rev-item').forEach(el => {
    const nm = el.getAttribute('data-src');
    const st = el.querySelector('.rev-state');
    if (!st) return;
    const n = info.counts[nm] || 0;
    if (REV_EXCLUDE.has(nm)) {
      st.innerHTML = `<span class="badge">不参与混剪</span> <span class="muted">${n} 段</span>`;
      st.className = 'rev-state dim';
    } else if (info.oddNames.has(nm)) {
      st.innerHTML = `<span class="badge bad">段数不一致</span> <span class="muted">${n} 段（多数 ${info.majority} 段）· 不参与混剪</span>`;
      st.className = 'rev-state warn';
    } else {
      st.innerHTML = `<span class="muted">${n} 段</span>`;
      st.className = 'rev-state';
    }
  });
  if (!REV_ITEMS.length) { box.innerHTML = ''; return; }
  const rows = REV_ITEMS.map(it => {
    const n = info.counts[it.name] || 0;
    let st = '参与混剪', cls = '';
    if (REV_EXCLUDE.has(it.name)) { st = '你勾了「不参与混剪」'; cls = 'dim'; }
    else if (info.oddNames.has(it.name)) {
      const diff = n - info.majority;
      st = `段数不一致，${diff > 0 ? '多' : '少'} ${Math.abs(diff)} 刀 → 不参与混剪`;
      cls = 'bad';
    }
    return `<tr><td>${esc(it.name)}</td><td>${n} 段</td><td class="${cls}">${st}</td></tr>`;
  }).join('');
  const odd = info.oddNames.size;
  const enough = info.joiners.length >= 2;
  const title = enough
    ? (odd ? `可以进入混剪：参与混剪的 ${info.joiners.length} 条都是 ${info.majority} 段`
            : `段数已统一（每条 ${info.majority} 段），可以进入混剪`)
    : `参与混剪的原片只有 ${info.joiners.length} 条，太少了（至少要 2 条才能互相替换）`;
  box.innerHTML = `<div class="notice ${enough ? (odd ? 'warn' : 'ok') : 'bad'}">
    <b>${title}</b>
    <div class="hint" style="margin:4px 0 8px">混剪是按段位一一替换的（A 段换 A 段、B 段换 B 段），
      所以<b>参与混剪的原片必须切出同样多的段</b>。段数不一样的那几条会被自动排除、不参与混剪。</div>
    <table class="mini-tbl"><tr><th>原片</th><th>段数</th><th>状态</th></tr>${rows}</table>
    ${odd ? `<div class="hint">想把被排除的用上：在那条原片上点「＋ 加一刀」补上缺的刀，或点红线上的 ✕ 删掉多的刀，
      改成和多数一样，点页面顶部「应用全部改动」后就会自动全部纳入。
      不想改就让它排除着，混剪照常能做。</div>` : ''}
  </div>`;
}

function wireTimelines() {
  document.querySelectorAll('.rev-item').forEach(item => {
    const wrap = item.querySelector('.tl-wrap');
    if (!wrap) return;
    const name = item.getAttribute('data-src') || '';
    const bar = wrap.querySelector('.tl-bar');
    const video = wrap.querySelector('.srcvideo');
    const cur = wrap.querySelector('.tl-cur');
    const range = wrap.querySelector('.tl-range');
    if (!bar || !video) return;
    const total = +bar.dataset.total || 1;
    const src = apiUrl(`/api/jobs/${JOB.id}/packed/${encodeURIComponent(name)}`);
    const segBase = src;
    const cutRow = item.querySelector('.cutedit');
    const segsBox = item.querySelector('.segs');

    // 切点数组：客户可以加刀、删刀，所以是可增可减的
    let cuts = (item.getAttribute('data-cuts') || '').split(',')
      .filter(s => s !== '').map(Number).filter(v => isFinite(v));
    let addMode = false, dirty = false, dragI = -1;
    const bounds = () => [0, ...cuts, total];

    let loaded = false;
    let curRange = [0, total];   // 主播放器当前段区间，点色块时更新
    const mainPlayer = wireSegPlayer(video, () => curRange, {
      ready: cb => video.addEventListener('loadedmetadata', cb, { once: true }),
      onEnd: () => { range.textContent = '已停在本段结尾（切线前）'; },
    });

    // ⚠️ 主播放器一进来就先挂上整段原片（2026-12-01 修）。
    //   以前 src 只在「点色块」时才赋值，所以页面刚打开时播放器是 0:00 / 0:00 的黑屏，
    //   客户以为服务器坏了、素材传不上去 —— 其实只是还没点。
    //   现在进页面就能看到原片第一帧（preload=metadata 只拉元数据，不整片下载）。
    if (!video.getAttribute('src')) {
      video.src = src;
      loaded = true;
      video.load();
    }

    const markChanged = () => {
      PENDING_CUTS[name] = cuts.slice();
      dirty = true;
      refreshAlignBar();
      if (typeof window.__refreshApplyBar === 'function') window.__refreshApplyBar();
    };
    const tip = t => { if (range) range.textContent = t; };

    // ---- 擦洗预览：一个隐藏 video 逐帧 seek，画到「刀前/刀后」两个 canvas ----
    const cvBefore = wrap.querySelector('.scrub-cv.before');
    const cvAfter = wrap.querySelector('.scrub-cv.after');
    const tBefore = wrap.querySelector('.scrub-t.before');
    const tAfter = wrap.querySelector('.scrub-t.after');
    const scrubV = document.createElement('video');
    scrubV.preload = 'auto'; scrubV.muted = true; scrubV.playsInline = true;
    let scrubReady = false, scrubBusy = false, scrubPending = null;
    if (cvBefore && cvAfter) {
      scrubV.addEventListener('loadeddata', () => { scrubReady = true; if (scrubPending != null) { const t = scrubPending; scrubPending = null; scrub(t); } });
      scrubV.src = src; scrubV.load();
    }
    function paint(t, canvas) {
      if (!canvas || scrubV.readyState < 2) return;
      const ctx = canvas.getContext('2d');
      const vw = scrubV.videoWidth, vh = scrubV.videoHeight;
      if (!vw || !vh) return;
      // 等比缩放到 canvas，居中留黑边
      const scale = Math.min(canvas.width / vw, canvas.height / vh);
      const w = vw * scale, h = vh * scale;
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(scrubV, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
    }
    function scrub(t) {
      if (!cvBefore || !scrubReady) { scrubPending = t; return; }
      if (scrubBusy) { scrubPending = t; return; }
      scrubBusy = true;
      const FRAME = 0.04;   // 一帧约 0.033s，取 0.04 刚好跨过切点
      const seekTo = tt => new Promise(res => {
        const done = () => { scrubV.removeEventListener('seeked', done); res(); };
        scrubV.addEventListener('seeked', done);
        try { scrubV.currentTime = Math.max(0, Math.min(total - 0.05, tt)); }
        catch (_) { done(); }
      });
      (async () => {
        await seekTo(t - FRAME); paint(t - FRAME, cvBefore);
        tBefore.textContent = (t - FRAME).toFixed(2) + 's';
        await seekTo(t + FRAME); paint(t + FRAME, cvAfter);
        tAfter.textContent = (t + FRAME).toFixed(2) + 's';
        scrubBusy = false;
        if (scrubPending != null) { const n = scrubPending; scrubPending = null; scrub(n); }
      })();
    }

    // ---- 重建：刀数变了要重画色块 / 红线 / 秒数行 / 各段片段 ----
    function renderBar() {
      bar.innerHTML = tlBarHTML(cuts, total);
      bar.classList.toggle('adding', addMode);
    }
    function renderCutRow() {
      const head = `<span class="hint" style="align-self:center">切点(秒)：</span>`;
      const body = cuts.map((c, i) => `<span class="c">第${i + 1}刀
          <input data-i="${i}" value="${(+c).toFixed(2)}">
          <button type="button" class="x-del" data-di="${i}" title="删掉这一刀">✕</button></span>`).join('');
      cutRow.innerHTML = head + body +
        (cuts.length ? '' : '<span class="hint">这一条现在没有切点（整条算 1 段）</span>');
      cutRow.querySelectorAll('input').forEach(inp => {
        inp.addEventListener('change', () => {
          const i = +inp.dataset.i;
          let v = +inp.value;
          if (!isFinite(v)) return;
          const lo = i === 0 ? 0.5 : cuts[i - 1] + 1;
          const hi = i === cuts.length - 1 ? total - 0.5 : cuts[i + 1] - 1;
          cuts[i] = Math.max(lo, Math.min(hi, Math.round(v * 100) / 100));
          renderBar(); markChanged(); syncSegments();
          tip('已暂存改动，各段片段已同步；所有原片调好后，在页面顶部一次性应用');
        });
      });
      cutRow.querySelectorAll('.x-del').forEach(b => {
        b.onclick = () => removeCut(+b.dataset.di);
      });
    }
    let segRange = [], segPlayers = [];
    function renderSegs() {
      const b = bounds();
      const html = [];
      for (let i = 0; i < b.length - 1; i++) {
        html.push(`<div class="seg"><video class="segvid" data-segidx="${i}" preload="metadata" playsinline
              src="${segBase}#t=${b[i].toFixed(3)},${b[i + 1].toFixed(3)}"></video>
            <div class="cap"><b>${segCode(i)}</b><span class="segcap">${b[i].toFixed(1)}–${b[i + 1].toFixed(1)}s · ${(b[i + 1] - b[i]).toFixed(1)}s</span></div></div>`);
      }
      segsBox.innerHTML = html.join('');
      segRange = [];
      segsBox.querySelectorAll('.segvid').forEach((v, i) => { segRange[i] = [b[i], b[i + 1]]; });
      segPlayers = [...segsBox.querySelectorAll('.segvid')].map((v, i) => wireSegPlayer(v, () => segRange[i] || [0, total]));
    }
    function syncSegments() {
      const b = bounds();
      segsBox.querySelectorAll('.segvid').forEach((v, i) => {
        const a = b[i], e = b[i + 1];
        if (a == null || e == null) return;
        segRange[i] = [a, e];
        const want = `${segBase}#t=${a.toFixed(3)},${e.toFixed(3)}`;
        if (v.getAttribute('src') !== want) { v.src = want; v.load(); }
        const cap = v.parentElement.querySelector('.segcap');
        if (cap) cap.textContent = `${a.toFixed(1)}–${e.toFixed(1)}s · ${(e - a).toFixed(1)}s`;
        if (segPlayers[i]) segPlayers[i].refresh();
      });
    }
    // 只改位置/宽度（拖动时用，不重建 DOM）
    function redraw() {
      const b = bounds();
      bar.querySelectorAll('.tl-block').forEach((el, i) => {
        const a = b[i], e = b[i + 1], dur = e - a;
        el.style.width = (dur / total * 100).toFixed(3) + '%';
        el.dataset.start = a.toFixed(3); el.dataset.end = e.toFixed(3);
        el.title = `${el.dataset.code} ${a.toFixed(1)}–${e.toFixed(1)}s`;
        const dl = el.querySelector('.tl-dur');
        if (dl) dl.textContent = dur.toFixed(0) + 's';
      });
      bar.querySelectorAll('.tl-cut').forEach((h, i) => {
        h.style.left = (cuts[i] / total * 100).toFixed(3) + '%';
        h.title = `第${i + 1}刀 ${cuts[i].toFixed(2)}s · 左右拖动可改位置`;
      });
      cutRow.querySelectorAll('input').forEach(inp => {
        const i = +inp.dataset.i;
        if (i < cuts.length) inp.value = cuts[i].toFixed(2);
      });
    }
    function renderAll() { renderBar(); renderCutRow(); renderSegs(); }

    // ---- 加刀 / 删刀 ----
    function removeCut(i) {
      if (i < 0 || i >= cuts.length) return;
      cuts.splice(i, 1);
      renderAll(); markChanged(); syncSegments();
      tip(`已删掉第${i + 1}刀，这条现在是 ${cuts.length + 1} 段；所有原片调好后，在页面顶部一次性应用`);
    }
    function addCutAt(t) {
      let idx = cuts.findIndex(c => c > t);
      if (idx < 0) idx = cuts.length;
      const prev = idx > 0 ? cuts[idx - 1] : 0;
      const next = idx < cuts.length ? cuts[idx] : total;
      if (t - prev < 1.0 || next - t < 1.0) {
        toast('离旁边的切点太近了，每一段至少留 1 秒', true);
        return;
      }
      // 注意 splice 的参数：(起点, 删除个数, 插入值)。写错会变成「删掉后面所有刀」。
      cuts.splice(idx, 0, Math.round(t * 100) / 100);
      addMode = false;
      const addBtn = wrap.querySelector('[data-addcut]');
      if (addBtn) addBtn.textContent = '＋ 加一刀';
      renderAll(); markChanged(); syncSegments();
      tip(`已在 ${t.toFixed(2)}s 加了一刀，这条现在是 ${cuts.length + 1} 段；所有原片调好后，在页面顶部一次性应用`);
    }
    const timeAt = e => {
      const rect = bar.getBoundingClientRect();
      return Math.max(0.5, Math.min(total - 0.5, (e.clientX - rect.left) / rect.width * total));
    };

    // ---- 拖红线改切点（事件委托，刀数变了也不用重绑）----
    bar.addEventListener('pointerdown', e => {
      if (e.target.closest('.tl-x')) return;   // ✕ 是删刀，不当拖动
      const x = e.target.closest('.tl-cut');
      if (!x) return;
      e.preventDefault(); e.stopPropagation();
      bar.dataset.dragging = '1';
      dragI = +x.dataset.i;
      x.classList.add('drag');
      try { x.setPointerCapture(e.pointerId); } catch (_) { }
      tip('正在拖动…（看下方刀前/刀后画面）');
      scrub(cuts[dragI]);
    });
    bar.addEventListener('pointermove', e => {
      if (bar.dataset.dragging !== '1' || dragI < 0) return;
      let t = timeAt(e);
      const lo = dragI === 0 ? 0.5 : cuts[dragI - 1] + 1;
      const hi = dragI === cuts.length - 1 ? total - 0.5 : cuts[dragI + 1] - 1;
      t = Math.max(lo, Math.min(hi, t));
      cuts[dragI] = Math.round(t * 100) / 100;
      cur.textContent = `第${dragI + 1}刀 → ${cuts[dragI].toFixed(2)}s`;
      redraw();
      scrub(cuts[dragI]);   // 边拖边刷新刀口两侧画面
      markChanged();    // 暂存改动，统一在顶部应用
    });
    const endDrag = e => {
      if (bar.dataset.dragging !== '1') return;
      try { bar.querySelector('.tl-cut.drag')?.releasePointerCapture(e.pointerId); } catch (_) { }
      bar.querySelectorAll('.tl-cut.drag').forEach(h => h.classList.remove('drag'));
      bar.dataset.dragging = '0';
      bar.dataset.justDragged = '1';
      setTimeout(() => { bar.dataset.dragging = ''; bar.dataset.justDragged = ''; }, 250);
      dragI = -1;
      if (dirty) {
        syncSegments();   // 松手即让下方各段片段一起按新切点更新
        tip('已暂存改动，各段片段已同步；所有原片调好后，在页面顶部一次性应用');
      }
    };
    bar.addEventListener('pointerup', endDrag);
    bar.addEventListener('pointercancel', endDrag);

    // ---- 点击：删刀 / 放新刀 / 播放某段 ----
    bar.addEventListener('click', e => {
      const x = e.target.closest('.tl-x');
      if (x) {
        e.stopPropagation();
        removeCut(+x.closest('.tl-cut').dataset.i);
        return;
      }
      if (bar.dataset.justDragged) return;
      const blk = e.target.closest('.tl-block');
      if (blk) {
        if (addMode) { addCutAt(timeAt(e)); return; }
        // 点色块 → 在完整原片里只播这一段
        const st = +blk.dataset.start, en = +blk.dataset.end;
        curRange = [st, en];
        mainPlayer.refresh();
        bar.querySelectorAll('.tl-block').forEach(x2 => x2.classList.remove('on'));
        blk.classList.add('on');
        cur.textContent = `${blk.dataset.code} · ${st.toFixed(1)}–${en.toFixed(1)}s`;
        tip('只播这一段，进度条拖不出去；到切线自动停');
        const play = () => mainPlayer.playFrom(st - 0.3);
        if (video.readyState >= 1) {
          play();
        } else {
          // 元数据还没到：等 loadedmetadata 再播。
          // ⚠️ 不能只写 `video.addEventListener('loadedmetadata', play, {once:true})` ——
          //   事件可能在监听之前就触发过，结果点了没反应（2026-12-01 实测踩过）。
          const onMeta = () => { video.removeEventListener('loadedmetadata', onMeta); play(); };
          video.addEventListener('loadedmetadata', onMeta);
          video.load();
        }
        return;
      }
      if (addMode) addCutAt(timeAt(e));
    });

    // ---- 工具条：加一刀 / 删最后一刀 ----
    const addBtn = wrap.querySelector('[data-addcut]');
    if (addBtn) addBtn.onclick = () => {
      addMode = !addMode;
      bar.classList.toggle('adding', addMode);
      addBtn.textContent = addMode ? '点时间条选位置（再点此取消）' : '＋ 加一刀';
      tip(addMode ? '现在点时间条上想切的位置，就在那里加一刀' : '');
    };
    const delBtn = wrap.querySelector('[data-delcut]');
    if (delBtn) delBtn.onclick = () => {
      if (!cuts.length) { toast('这一条已经没有刀了', true); return; }
      removeCut(cuts.length - 1);
    };

    renderAll();
  });
}

async function viewReviewLoad() {
  const d = await api(`/api/jobs/${JOB.id}/review`);
  const box = $('#review-body'); if (!box) return;
  const jid = JOB.id;
  REV_ITEMS = (d.items || []).map(it => ({ name: it.name, cuts: (it.cuts || []).slice() }));
  REV_EXCLUDE = new Set(d.exclude_manual || []);
  REV_EXCL_CHANGED = false;
  box.innerHTML = (d.items || []).map(it => `
    <div class="rev-item" data-src="${esc(it.name)}"
         data-cuts="${(it.cuts || []).join(',')}" data-excluded="${it.excluded ? 1 : 0}">
      <div class="rev-h"><b>${esc(it.name)}</b>
        <span class="muted">${(it.cuts || []).length} 刀 · 原片 ${(it.duration || 0).toFixed(1)}s</span>
        <span class="rev-state"></span>
        <label class="check mini"><input type="checkbox" data-excl="${esc(it.name)}"
          ${REV_EXCLUDE.has(it.name) ? 'checked' : ''}> 不参与混剪</label>
      </div>
      <div class="tl-wrap">
        <div class="tl-title"><b>原片时间条</b><span class="hint">点任意一段，在完整原片里播放这一段——到切线会自动停，用来确认切点落在换人 / 话说完的地方</span></div>
        ${timelineHTML(it, jid)}
        <div class="tl-player">
          <video class="srcvideo" preload="metadata" playsinline></video>
          <div class="tl-info"><span class="hint">当前：<b class="tl-cur">整段原片（点上方色块播放某一段）</b></span><span class="hint tl-range"></span></div>
        </div>
      </div>
      <div class="cutedit"></div>
      <div class="tl-detail">
        <div class="tl-title" style="padding:12px 16px 6px"><b>各段片段</b><span class="hint">拖动上方红线、加油或删刀后，这里的画面会跟着一起变；点某段可播放该段完整内容</span></div>
        <div class="segs"></div>
      </div>
    </div>`).join('');
  wireTimelines();
  $('#rev-meta').innerHTML = `用时 ${fmtT(d.seconds || 0)}` +
    (d.verify_ok === false ? ' · <span style="color:var(--bad)">接缝验证发现问题，请重点看下方各段片段</span>' : ' · 接缝验证全部通过');
  refreshAlignBar();
  let warn = '';
  if (d.guard_fail && d.guard_fail.length) {
    const rows = d.guard_fail.map(r => `<li><b>${esc(r.name)}</b> 第${r.cut_no}刀（约 ${(+r.original).toFixed(2)}s）—— 附近画面切不开</li>`).join('');
    warn += `<div class="notice bad"><b>这几刀自动切不开，需要你手动挪一下：</b><ul>${rows}</ul>
      在下面对应的原片上<b>拖红线</b>（或直接改秒数）挪到能切开的位置，再点顶部「应用全部改动」。</div>`;
  }
  if (d.dropped && d.dropped.length)
    warn += `<div class="notice warn"><b>这几条原片的段数和大多数不一样，已经自动排除、不参与混剪：</b>${d.dropped.map(esc).join('、')}<br>
      两种改法：<b>①</b> 在下面的「段数一致性」表里看差几刀，然后在那条原片上<b>加刀 / 删刀</b>改成一致，
      再点顶部「应用全部改动」——一致后会自动全部纳入。<b>②</b> 点顶部「重新切割」，
      回到第一步把「切成几段」改成和大多数一样的段数，整批重切——<b>推荐这个</b>，一次到位、每条段长也均衡。</div>`;
  if (warn) $('#rev-warn').innerHTML = warn;
  refreshFeedbackBox(d);
  box.querySelectorAll('[data-excl]').forEach(ck => ck.onchange = () => {
    const nm = ck.getAttribute('data-excl');
    if (ck.checked) REV_EXCLUDE.add(nm); else REV_EXCLUDE.delete(nm);
    REV_EXCL_CHANGED = true;
    refreshAlignBar();
    if (typeof window.__refreshApplyBar === 'function') window.__refreshApplyBar();
  });
}

/* ── 反馈区：把「机器发现的问题」自动列出来，客户补一句人话 ──
   为什么要自动列：客户看图能看出「哪儿不对」但不一定说得清是哪一刀。
   机器这边知道「哪几刀切不开」「哪几条段数不齐」「客户勾了不参与」，
   自动列出来 + 客户自己写的那句，一起交给我，我就不用再反推了。 */
function refreshFeedbackBox(d) {
  const box = $('#fb-auto');
  if (!box) return;
  const bits = [];
  if (d.guard_fail && d.guard_fail.length) {
    bits.push(`机器发现 ${d.guard_fail.length} 刀自动切不开：`
      + d.guard_fail.map(r => `${r.name} 第${r.cut_no}刀(${(+r.original).toFixed(1)}s)`).join('、'));
  }
  if (d.dropped && d.dropped.length) {
    bits.push(`段数和大多数不一样、已被排除：${d.dropped.join('、')}`);
  }
  if (d.verify_ok === false) bits.push('接缝验证发现问题（有片段接不上）');
  const man = [...REV_EXCLUDE];
  if (man.length) bits.push(`你勾了不参与混剪：${man.join('、')}`);
  const obj = [...Object.keys(PENDING_CUTS)];
  if (obj.length) bits.push(`你已改过切点：${obj.join('、')}`);
  box.innerHTML = bits.length
    ? `<div class="fb-auto-title">自动查出来的问题（不用你重复说）：</div>`
      + bits.map(b => `<div class="fb-auto-item">· ${esc(b)}</div>`).join('')
    : `<div class="fb-auto-title">机器这边没查出问题。哪里不对就写哪里，我照着改。</div>`;
  // 存一份，给「发给 WorkBuddy」用：客户不用重复描述机器已经发现的东西
  FB_AUTO_BITS = bits.join('\n');
  const ta = $('#fb-text');
  if (ta && !ta.value && d.feedback) ta.value = d.feedback;
}
function viewReview() {
  PENDING_CUTS = {};   // 进入确认页先清空暂存
  REV_EXCLUDE = new Set();
  REV_EXCL_CHANGED = false;
  setTimeout(() => { viewReviewLoad(); refreshApplyBar(); }, 0);
  return `
  <div class="card">
    <div class="card-h"><div><h2>确认切割效果</h2>
      <p class="muted" style="margin:0">在<b>原片时间条</b>上点每段播放确认；切点不对就<b>直接拖红线</b>、<b>加刀或删刀</b>调整。<b>确认之后才能开始混剪。</b></p></div>
      <span class="hint" id="rev-meta"></span></div>
    <div class="notice info"><b>怎么用：</b><ul>
      <li><b>点色块</b>＝播放确认。点任意一块，播放器<b>只播这一段</b>：进度条锁在本段内、拖不出去，到切线自动停——看切点是不是落在换人 / 话说完的地方。</li>
      <li><b>拖红线</b>＝改切点。红色竖线是切点，<b>用鼠标左右拖动</b>就能挪位置（不用填小数秒数）。边拖边看刀口前 / 后的画面，松手后下方各段片段会跟着一起变。</li>
      <li><b>加刀 / 删刀</b>＝改段数。少切了一刀就点「<b>＋ 加一刀</b>」再点时间条上想切的位置；多切了一刀就点红线上的 <b>✕</b>。段数变了下面的表格会立刻告诉你够不够一致。</li>
      <li><b>先把所有原片都调好</b>，再在下方点一次「应用全部改动」——一次重切所有原片，不用每条都等一遍。下方已<b>展开全部片段</b>，可直接播放确认。</li></ul></div>
    <div id="rev-align"></div>
    <div class="feedback-box" data-fb-scope="review">
      <div class="fb-head"><b class="need">👉 有没剪好的地方？选个类型 + 写一句，我照着改</b>
        <span class="hint">不用描述技术细节，说「哪个位置、什么问题」就行。比如「第 2 条片子 45 秒那刀，话没说完就断了」。</span></div>
      <div class="fb-auto" id="fb-auto"></div>
      <div id="fb-types">${fbTypesHTML()}</div>
      <textarea id="fb-text" rows="3" placeholder="例：11-26-3.mp4 的第 3 刀（55 秒）切早了，人还在说话；11-26-4 整体段数比别的少一刀。"></textarea>
      <div class="row" style="margin-top:8px">
        <button class="btn primary sm" id="fb-send" data-fb-send>发给 WorkBuddy</button>
        <button class="btn sm" id="fb-save">只保存反馈</button>
        <button class="btn sm" id="fb-back">写好了，退回切割这步</button>
        <span class="hint" id="fb-hint"></span>
      </div>
    </div>
    <div id="apply-bar" class="apply-bar">
      <span id="apply-info" class="hint">还没有改动切点。拖动任意原片的红线后可在这里统一应用。</span>
      <button class="btn primary" id="apply-all" disabled>应用全部改动</button>
      <button class="btn sm" id="apply-undo" style="display:none">撤销未应用的改动</button>
    </div>
    <div id="rev-warn"></div>
  </div>
  <div id="review-body"><p class="muted"><span class="spin"></span>加载中…</p></div>
  <div class="card">
    <label class="check" id="ck-wrap"><input type="checkbox" id="ck-ok">
      <span><b class="need">👉 需要你确认：勾选这里，才能进入混剪</b><br>
      <span class="hint" id="confirm-hint">确认后进入混剪；如果想重切，点上面的「退回切割这步」。</span></span></label>
    <div class="row" style="margin-top:12px">
      <button class="btn primary big" id="do-confirm" disabled>确认，进入混剪</button>
      <button class="btn" id="resplit">重新切割（调整参数）</button></div>
  </div>`;
}

/* 顶部统一应用条：显示暂存了几条原片的改动，一次提交所有原片。 */
function refreshApplyBar() {
  const bar = $('#apply-bar'); if (!bar) return;
  const names = Object.keys(PENDING_CUTS);
  const n = names.length;
  const exN = REV_EXCLUDE.size;
  const changed = n > 0 || REV_EXCL_CHANGED;
  const parts = [];
  if (n) parts.push(`${n} 条原片的切点改动（${names.map(esc).join('、')}）`);
  if (exN) parts.push(`勾了 ${exN} 条「不参与混剪」`);
  $('#apply-info').innerHTML = changed
    ? `<span class="need">👉 需要你操作：已暂存${parts.join('，')}。都调好后点右侧「应用全部改动」（约 40 秒）。</span>`
    : '还没有改动切点。拖动任意原片的红线后可在这里统一应用。';
  const btn = $('#apply-all'); if (btn) btn.disabled = !changed;
  const undo = $('#apply-undo'); if (undo) undo.style.display = changed ? '' : 'none';
  const hint = $('#confirm-hint');
  if (hint) hint.textContent = changed
    ? `注意：还有没应用的改动（${parts.join('，') || '切点'}）。请先点「应用全部改动」，再确认。`
    : '确认后进入混剪；如果想重切，需要新建任务。';
}
window.__refreshApplyBar = refreshApplyBar;

/* 右上角「历史任务」角标：显示有几个任务正在跑，醒目提醒客户点进去看进度 */
const LIVE_STAGES = ['queued', 'splitting', 'recutting', 'mixing', 'review', 'ready'];
function updateNavBadge() {
  api('/api/jobs').then(jobs => {
    const n = jobs.filter(j => LIVE_STAGES.includes(j.stage)).length;
    const b = $('#nav-live'); if (!b) return;
    if (n > 0) { b.textContent = n > 99 ? '99+' : String(n); b.classList.remove('hidden'); }
    else b.classList.add('hidden');
  }).catch(() => { });
}

/* ───── 入口二 ───── */
function viewPacked() {
  const j = JOB, s = j.stage;
  if (s === 'queued') return busyCard('已投递，等待 WorkBuddy',
    '混剪任务已交给本机 WorkBuddy。本页面会自动更新。', null,
    '打开本机 WorkBuddy，说一句「处理混剪任务」');
  if (s === 'ready' || s === 'mixing' || s === 'done') return viewMix();
  const pc = j.packed_check;
  return `
  <div class="card"><h2>① 打包指引</h2>
    <p class="muted">把原片按<b>同样的段落</b>切好，每个片段用「段位字母 + 版本号」命名后上传。</p>
    <ol class="guide">
      <li><h3>先定好段落</h3><p class="muted" style="margin:0">所有原片用同一套段落，比如 A=开场痛点、B=产品介绍、C=成分卖点、D=试用号召。建议段数 5–10 个，每段最好 10 秒以上。</p></li>
      <li><h3>每条原片按段落切开，并命名</h3>
        <p class="muted" style="margin:0 0 8px">文件名 = <b>段位字母</b> + <b>第几条原片</b>。第 1 条原片的 4 段就是：</p>
        <div class="tree">原片 1 → <b>A1.mp4</b>　<b>B1.mp4</b>　<b>C1.mp4</b>　<b>D1.mp4</b><br>
        原片 2 → <b>A2.mp4</b>　<b>B2.mp4</b>　<b>C2.mp4</b>　<b>D2.mp4</b><br>
        原片 3 → <b>A3.mp4</b>　<b>B3.mp4</b>　<b>C3.mp4</b>　<b>D3.mp4</b></div></li>
      <li><h3>检查三件事</h3>
        <p class="muted" style="margin:0">① 同一个字母的片段是<b>同一个位置</b>的内容（所有 A 都是开场，所有 B 都是介绍）；② 切点落在<b>话说完</b>的地方；③ <span style="color:var(--bad);font-weight:600">每个原片的片段间请勿重叠，否则影响混剪素材去重率。</span></p></li>
      <li style="padding-bottom:0"><h3>一次性拖进下面上传</h3>
        <p class="muted" style="margin:0">不用建文件夹，全部文件一起选就行。上传完点「开始体检」。</p></li>
    </ol>
  </div>
  <div class="card"><h2>② 上传切片</h2>
    ${IS_CLOUD ? setupNotice() : ''}
    ${uploader('切片')}
    <div class="row" style="margin-top:16px"><button class="btn primary big" id="do-check" ${j.files.length ? '' : 'disabled'}>开始体检</button>
      <span class="hint">已上传 ${j.files.length} 个文件</span></div>
    <div class="need" style="margin-top:8px">👉 需要你操作：文件传完后点「开始体检」，通过才能进入混剪。</div></div>
  ${pc ? packedResult(pc) : ''}`;
}
function packedResult(pc) {
  const g = Object.entries(pc.groups || {}).map(([k, v]) => `<span class="badge">${k}：${v} 个版本 · 平均 ${pc.seg_seconds[k]} 秒</span>`).join(' ');
  return `<div class="card"><h2>③ 体检结果</h2>
    ${pc.ok ? `<div class="notice ok"><b>通过</b>，可以进入混剪。</div>` : `<div class="notice bad"><b>有问题需要先处理</b><ul>${pc.problems.map(p => `<li>${esc(p)}</li>`).join('')}</ul>
      <div class="hint" style="margin-top:6px">处理后重新上传，再点「开始体检」。</div></div>`}
    ${pc.warnings.length ? `<div class="notice warn"><b>提醒</b><ul>${pc.warnings.map(p => `<li>${esc(p)}</li>`).join('')}</ul></div>` : ''}
    <div class="row">${g}</div>
    ${pc.ok ? `<div class="row" style="margin-top:14px"><button class="btn primary big" id="to-mix">进入混剪 →</button></div>` : ''}</div>`;
}

/* ───── 混剪（两入口共用） ───── */
function assessSuggest(a) {
  if (!a) return 0;
  const cap = Math.max(1, a.count_floor || 0);
  return Math.max(1, Math.min(cap, a.count_recommended || cap));
}
function viewMix() {
  const j = JOB;
  if (j.stage === 'queued') return busyCard('已投递，等待 WorkBuddy',
    '混剪任务已交给本机 WorkBuddy。本页面会自动更新。', null,
    '打开本机 WorkBuddy，说一句「处理混剪任务」');
  if (j.stage === 'mixing') return busyMix();
  if (j.stage === 'done') { setTimeout(loadOutputs, 0); return doneView(); }
  const a = j.assess, mx = j.mix || {};
  // 模型分两类：主推（大白话）与高级（API 类，收进折叠）
  const primary = MODELS.filter(m => m.kind !== 'api');
  const advanced = MODELS.filter(m => m.kind === 'api');
  const modelCard = m => {
    const wb = m.kind === 'workbuddy';
    const name = m.kind === 'local' ? '自动拼接（推荐）' : wb ? '让我电脑上的 WorkBuddy 给建议' : esc(m.name);
    const desc = m.kind === 'local'
      ? '不用任何设置，直接把片段拼成成片。出片快，效果稳定。一般就用这个。'
      : wb ? '让你电脑上的 WorkBuddy 帮忙看一下各段怎么接更好，建议会附在结果里；不用额外花钱。想让接法更讲究再选它。'
      : esc(m.desc || '');
    return `<div class="model ${SEL_MODEL === m.id ? 'sel' : ''} ${m.configured ? '' : 'dis'}" data-model="${esc(m.id)}">
      <div class="t"><b>${name}</b>${m.kind === 'local' ? '<span class="badge ok">推荐</span>' : ''}${!m.configured && m.kind === 'workbuddy' ? '<span class="badge warn">未启用</span>' : ''}</div>
      <p class="hint" style="margin:6px 0 0">${desc}</p></div>`;
  };
  const dedupeVal = a ? a.dedupe : 50;
  const target0 = assessSuggest(a);
  return `
  <div class="card"><div class="card-h"><div><h2>要不要智能建议</h2>
    <p class="muted" style="margin:0">这一步只影响「结果页附加的建议」，不会改变成片本身。直接出片用第一种就行。</p></div></div>
    <div class="notice bad" style="margin:10px 0"><span class="need">👉 需要你选：点下面一个，拿不准就选第一种「自动拼接」。</span></div>
    <div class="models">${primary.map(modelCard).join('')}</div>
    ${advanced.length ? `<details style="margin-top:10px"><summary class="hint" style="cursor:pointer">高级：用我自己的接口（一般不用）</summary>
      <div class="models" style="margin-top:10px">${advanced.map(modelCard).join('')}</div></details>` : ''}
    <p class="hint" style="margin-top:10px"><button class="link" id="open-settings" style="padding:0">高级设置：管理自己的接口</button></p>
  </div>
  <div class="card"><h2>要出多少条</h2>
    <div class="form" style="max-width:560px">
      <label>画面去重要求</label><select id="dedupe">
        <option value="40" ${dedupeVal == 40 ? 'selected' : ''}>40%（平台底线，条数最多）</option>
        <option value="50" ${dedupeVal == 50 ? 'selected' : ''}>50%（推荐，默认选它）</option>
        <option value="60" ${dedupeVal == 60 ? 'selected' : ''}>60%（更稳，条数少一些）</option>
        <option value="75" ${dedupeVal == 75 ? 'selected' : ''}>75%（最稳，条数最少）</option></select>
      <label>画面怎么切</label><select id="mode"><option value="cut">直接切（快，推荐）</option><option value="fade">柔和过渡（慢很多）</option></select>
      <div class="hint" style="margin-top:6px">去重同时算两种重复：<b>同一段被用了两次</b>；<b>不同素材但拍的是同一段内容</b>（逐帧比对画面，重复几秒就按几秒算，两边时长不一样也没关系）。</div>
    </div>
    <div class="row" style="margin-top:14px"><button class="btn" id="do-assess">看看能出多少条</button>
      <span class="hint">只是算一下，不会出片；几秒钟</span></div>
    <div id="assess-out">${a ? assessView(a) : ''}</div>
  </div>
  <div class="card" style="position:sticky;bottom:12px;box-shadow:0 -6px 18px rgba(16,24,40,.08)">
    <div class="row"><button class="btn primary big" id="do-mix" ${a && a.status !== 'fix_first' ? '' : 'disabled'}>开始混剪</button>
      <label class="row" style="gap:6px"><input type="checkbox" id="sample" checked> 先只出 3 条样片看效果</label>
      <span class="need" id="sample-hint">${a ? `不勾选就直接出全部 ${target0} 条混剪` : ''}</span>
      <span class="hint">${a ? '' : '请先点「看看能出多少条」'}</span></div></div>`;
}
function assessView(a) {
  // 目标条数档位：从素材实际能出的条数里选，不让客户瞎填
  const cap = Math.max(1, a.count_floor || 0);
  const st = a.blockers && a.blockers.length ? ['bad', '素材有问题，先看下面']
    : cap >= 10 ? ['ok', '素材够用，可以出片'] : cap >= 1 ? ['warn', '能出，但条数不多；想更多就得补素材'] : ['bad', '目前排不出，需要补素材'];

  const suggest = assessSuggest(a);
  // 只列客户真能出的条数，不给超过上限的选项（选了也出不来）
  const picks = [...new Set([1, 3, 5, 10, 20, 50, 100, suggest, cap])].filter(x => x >= 1 && x <= cap).sort((x, y) => x - y);
  const opt = picks.map(n => `<option value="${n}" ${n === suggest ? 'selected' : ''}>${n} 条${n === cap ? '（最多）' : ''}${n === suggest && n !== cap ? '（建议）' : ''}</option>`).join('');
  return `<div class="sep"></div>
    <div class="notice ok" style="margin-top:12px"><b>算好了：</b>你提供了 <b>${a.segments}</b> 个段落、每段 <b>${Math.min(...a.versions)}–${Math.max(...a.versions)}</b> 个不同版本。
      按你选的 <b>${a.dedupe}%</b> 去重要求，<b>最多能出 ${cap} 条</b>${a.count_recommended && a.count_recommended !== cap ? `；想更有把握、留余量的话出 <b>${a.count_recommended} 条</b>` : ''}。</div>
    <div class="kpis" style="margin-top:12px">
      <div class="kpi"><div class="n">${cap}</div><div class="l">最多能出（条）</div></div>
      <div class="kpi"><div class="n">${a.count_recommended || cap}</div><div class="l">稳妥建议（条）</div></div>
      <div class="kpi"><div class="n">${a.dedupe}%</div><div class="l">画面去重要求</div></div>
    </div>
    <div class="form" style="max-width:560px;margin-top:14px">
      <label><b class="need">👉 需要你选：</b>想出多少条</label>
      <select id="target">${opt}</select></div>
    <div class="notice ${st[0]}" style="margin-top:12px"><b>${st[1]}</b>
      ${a.advice.length ? `<ul>${a.advice.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</div>
    ${a.blockers.length ? `<div class="notice bad"><b>必须先修复</b><ul>${a.blockers.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
    ${a.warnings.length ? `<div class="notice warn"><ul style="margin:0">${a.warnings.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
    ${a.structure_tips.length ? `<div class="notice info"><b>段落调整建议</b><ul>${a.structure_tips.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}`;
}
function busyMix() {
  return `<div class="card"><h2><span class="spin"></span>正在混剪</h2>
    <p class="muted" style="margin:0">模型评审 → 生成清单 → 拼接出片</p>
    <div id="mix-prog"></div>
    <div class="row" style="margin-top:6px"><span class="grow"></span><button class="btn sm danger" id="cancel">取消</button></div>
    <div class="logbox" id="busy-log">${esc((JOB.log || []).join('\n'))}</div></div>`;
}
function renderMixProgress() {
  const m = JOB.mix || {}, el = $('#mix-prog'); if (!el) return;
  const pct = m.total ? Math.round(100 * (m.done || 0) / m.total) : 0;
  el.innerHTML = `<div class="progress ${m.total ? '' : 'ind'}"><i style="width:${m.total ? pct : 35}%"></i></div>
    <b>${esc(JOB.progress || '处理中')}</b>${m.total ? ` · ${pct}%` : ''}`;
}
function dedupeNotice(m) {
  const d = m.dedupe_check;
  const title = d
    ? `清单实测：成片两两最低 <b>${d.pairwise}%</b> 不重复，与任一原片最低 <b>${d.original}%</b>（要求 ${d.required}%）`
    : '已按所选去重档位生成清单，实测数字见「下载清单」里的「去重校验」页';
  const cd = m.cross_dup
    ? `<div class="hint" style="margin-top:6px"><b>跨素材查重：</b>${esc(m.cross_dup)}</div>` : '';
  return `<div class="notice warn" style="margin:12px 0"><b>关于去重，先说清楚</b><br>${title}
    <div class="hint" style="margin-top:6px">去重算的是两种重复：<br>
      ① <b>同一段被用了两次</b>（同一条原片的同一个位置）；<br>
      ② <b>不同素材、但拍的是同一段内容</b> —— 逐帧比对画面，算出这两段里有几秒是重复的，按实际重复的秒数算进去。
      像「同一场素材录了两遍」「改了口播字幕或调色」这种，<b>两边时长不一样也没关系</b>，重复几秒就按几秒算。</div>
    ${cd}
    <div class="hint" style="margin-top:6px"><b>下面每条成片都列出了用了哪几段，请对着片段画面看一遍</b>：<span class="need">同一段位的几个版本画面要真的不一样才算数</span>。投放前再挑 3–5 条用平台自己的工具测一次。</div></div>`;
}
function doneView() {
  const m = JOB.mix || {};
  const isRaw = JOB.mode === 'raw';
  const dlBtn = `<a class="btn" href="${apiUrl(`/api/jobs/${JOB.id}/manifest`)}">下载清单</a>`;
  // 入口一才有本工具切出来的片段可下载；入口二的片段是客户自己传的，不给这个按钮
  const clipBtn = isRaw
    ? `<a class="btn" href="${apiUrl(`/api/jobs/${JOB.id}/clips-zip`)}" title="把切好的片段全部打包下载，附赠一张对照表说明每段来自哪条原片">下载切片</a>`
    : '';
  const bgmStepNo = FLOW[JOB.mode].length;
  return `<div class="card"><div class="card-h"><div><h2>混剪完成</h2>
    <p class="muted" style="margin:0">共 ${m.done || 0} 条${m.used_model && m.used_model !== 'rules' ? ' · 已用模型评审' : ' · 内置规则引擎'}</p></div>
    <div class="row">${dlBtn}${clipBtn}<a class="btn primary" href="${apiUrl(`/api/jobs/${JOB.id}/download`)}">下载成片</a></div></div>
    <div class="notice info step6-cta"><div><b>第 ${bgmStepNo} 步 · 更换背景音乐（可选）</b>
      <div class="hint" style="margin-top:4px">部分成片要换 BGM？挑出来直接在网页配好再下载，不用导出去别的平台加工；原成片保持不变。</div></div>
      <button class="btn primary big" id="bgm-open">下一步：更换背景音乐 →</button></div>
    ${isRaw ? `<p class="hint" style="margin:0 0 12px"><b>三个下载的区别：</b>「下载清单」= 混剪用了哪几段、每条成片怎么拼的；「下载切片」= 切好的片段原样打包（字母是第几个位置、数字是第几条原片，同一字母的片段可以互相替换）；「下载成片」= 拼好的成片视频。</p>` : ''}
    ${m.llm_error ? `<div class="notice warn">所选模型调用失败（${esc(m.llm_error)}），已自动改用内置规则引擎，成片不受影响。</div>` : ''}
    ${m.advice ? `<div class="notice info"><b>模型评审意见</b><div style="white-space:pre-wrap;margin-top:6px">${esc(m.advice)}</div></div>` : ''}
    ${m.limit ? `<div class="notice warn" style="border-color:#fedf89"><b>这只是 3 条样片，还没批量出全部。</b>
      <div class="need" style="margin-top:6px">👉 需要你操作：先看下面的样片效果。满意了就点下面按钮，直接把剩下的补出来（已出的样片不会重做）。</div>
      <div class="row" style="margin-top:10px"><button class="btn primary big" id="again">继续出全部（共 ${m.target || '—'} 条）</button></div></div>` : ''}
    ${dedupeNotice(m)}
    <div class="outgrid" id="outgrid"><p class="muted">加载中…</p></div>
    <div class="notice info" style="margin-top:14px"><b>这批片段还能反复用。</b>想再出一版（换条数 / 换去重口径 / 换模型），点下面按钮回到混剪页，<b>不用重新上传、不用重新切割</b>。
      <div class="row" style="margin-top:8px"><button class="btn" id="reuse">用这批片段重新混剪 →</button></div>
      <span class="hint" style="display:block;margin-top:6px">前提：本机的工作数据目录要保留。请不要删除它，否则历史片段找不回来。</span></div>
    <p class="hint" style="margin-top:12px">投放前建议挑 3–5 条用平台自己的去重检测试一次。</p></div>`;
}
async function loadOutputs() {
  const g = $('#outgrid'); if (!g) return;
  const [list, rows] = await Promise.all([
    api(`/api/jobs/${JOB.id}/outputs`),
    api(`/api/jobs/${JOB.id}/manifest-rows`).catch(() => [])
  ]);
  const bySeq = {}; rows.forEach(r => bySeq[r.seq] = r.segs || []);
  g.innerHTML = list.slice(0, 60).map(f => {
    const n = parseInt(f.name, 10);
    const segs = bySeq[n] || [];
    const bar = segs.length
      ? `<div class="mk-bar" title="这条由 ${segs.join(' → ')} 拼成">${segs.map(s =>
          `<span class="mk-block" title="${s}">${esc(s)}</span>`).join('')}</div>`
      : '';
    return `<div class="out"><video preload="none" controls playsinline src="${apiUrl(`/api/jobs/${JOB.id}/output/${f.name}`)}"></video>
      <div class="cap"><b>${f.name.replace('.mp4', '')}</b><a href="${apiUrl(`/api/jobs/${JOB.id}/output/${f.name}?dl=1`)}">下载</a></div>
      ${bar}</div>`;
  }).join('') +
    (list.length > 60 ? `<p class="hint" style="grid-column:1/-1">仅预览前 60 条，全部请点「下载成片」（共 ${list.length} 条）。</p>` : '');
  initBgmPanel();
}

/* ───────── 成片重新配音乐（独立子功能，默认折叠，不影响原成片与主流程） ───────── */
const BGM = { cfg: null, open: false, timer: null, picked: new Set(), mode: 'whole',
              rows: [{ start: '0', end: '60', file: '' }], segMap: {} };
let bgmSetOpen = null;
function bgmPanelShell(j) {
  if (!j || j.stage !== 'done') return '';
  const n = FLOW[j.mode].length;
  return `<div class="card step6-card" id="bgm-card"><div class="card-h"><div><h2>第 ${n} 步 · 更换背景音乐</h2>
    <p class="muted" style="margin:0">挑几条成片换背景音乐，配好直接在网页下载，不用再导出去别的平台加工。原成片不会变。</p></div>
    <button class="btn primary" id="bgm-toggle">展开第 ${n} 步配乐</button></div>
    <div id="bgm-body" style="display:none"><p class="muted">正在读取…</p></div></div>`;
}
function bgmUrl(path) { return apiUrl(`/api/jobs/${JOB.id}/bgm${path}`); }
function bgmStopPoll() { if (BGM.timer) { clearInterval(BGM.timer); BGM.timer = null; } }
async function initBgmPanel() {
  const host = $('#bgm-body'); if (!host) return;
  try { BGM.cfg = await api(`/api/jobs/${JOB.id}/bgm/config`); }
  catch (e) { host.innerHTML = `<p class="muted">配乐功能暂时读不到：${esc(e.message || '请稍后再试')}</p>`; return; }
  const btn = $('#bgm-toggle');
  bgmSetOpen = (open, scroll) => {
    BGM.open = !!open;
    host.style.display = BGM.open ? 'block' : 'none';
    if (btn) btn.textContent = BGM.open ? '收起配乐' : `展开第 ${FLOW[JOB.mode].length} 步配乐`;
    if (BGM.open) renderBgmBody();
    if (scroll && BGM.open) {
      const card = $('#bgm-card');
      if (card && card.scrollIntoView) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };
  if (btn) btn.onclick = () => bgmSetOpen(!BGM.open, false);
  const top = $('#bgm-open');
  if (top) top.onclick = () => bgmSetOpen(true, true);
  if (BGM.open) renderBgmBody();
}
function bgmMusicOptions(sel, placeholder) {
  const files = (BGM.cfg && BGM.cfg.files) || [];
  return `<option value="">${esc(placeholder || '不配音乐')}</option>` +
    files.map(f => `<option value="${esc(f)}" ${sel === f ? 'selected' : ''}>${esc(f)}</option>`).join('');
}
function renderBgmBody() {
  const host = $('#bgm-body'); if (!host || !BGM.cfg) return;
  const cfg = BGM.cfg, st = cfg.status || {};
  const outputList = (st.outputs || cfg.outputs || []).slice().reverse();
  const segs = cfg.segments || [];
  const pickedN = BGM.picked.size;
  const musicList = (cfg.files || []).map(f =>
    `<span class="pill-line">${esc(f)} <a href="javascript:;" data-bgm-del="${esc(f)}">删</a></span>`).join(' ');
  host.innerHTML = `
    <div style="padding:14px 2px 4px">
      <div style="font-weight:700;margin-bottom:6px">① 勾选要重新配音乐的成片（只配你挑的，默认一条不选）</div>
      <div class="row" style="margin-bottom:8px">
        <button class="btn sm" id="bgm-all">全选</button>
        <button class="btn sm" id="bgm-none">清空</button>
        <span class="hint">共 ${cfg.output_count || 0} 条成片，已选 ${pickedN} 条</span></div>
      <div id="bgm-names" style="max-height:190px;overflow:auto;border:1px solid #e2e8f0;border-radius:6px;padding:8px;display:grid;grid-template-columns:repeat(auto-fill,minmax(105px,1fr));gap:6px;font-size:12.5px">
        ${Array.from({length: cfg.output_count || 0}, (_, i) => {
          const n = String(i + 1).padStart(4, '0') + '.mp4';
          return `<label><input type="checkbox" data-bgm-name="${n}" ${BGM.picked.has(n) ? 'checked' : ''}> ${n.replace('.mp4','')}</label>`;
        }).join('') || '<span class="muted">还没有成片</span>'}
      </div>

      <div style="font-weight:700;margin:16px 0 6px">② 上传背景音乐（用你自己有授权的音乐）</div>
      <div class="row"><input type="file" id="bgm-file" accept="audio/*" multiple>
        <span class="hint">支持 mp3 / wav / m4a / aac，单个不超过 200 MB</span></div>
      <div id="bgm-files" style="margin-top:8px;font-size:12.5px">${musicList || '<span class="muted">还没上传音乐</span>'}</div>

      <div style="font-weight:700;margin:16px 0 6px">③ 怎么配</div>
      <div class="row" style="gap:16px;flex-wrap:wrap;font-size:13px">
        <label><input type="radio" name="bgm-mode" value="whole" ${BGM.mode === 'whole' ? 'checked' : ''}> 整段配一首</label>
        <label><input type="radio" name="bgm-mode" value="by_segments" ${BGM.mode === 'by_segments' ? 'checked' : ''}> 按混剪段位自动配</label>
        <label><input type="radio" name="bgm-mode" value="by_seconds" ${BGM.mode === 'by_seconds' ? 'checked' : ''}> 按秒数分段配</label>
      </div>
      <div id="bgm-mode-box" style="margin-top:10px;padding:10px 12px;background:#f8fafc;border:1px solid #e8eef6;border-radius:6px"></div>

      <div style="font-weight:700;margin:16px 0 6px">④ 原声和音量</div>
      <div class="row" style="gap:16px;flex-wrap:wrap;align-items:center;font-size:13px">
        <label>原声：<select id="bgm-orig"><option value="lower">压低原声，留一点人声（推荐）</option>
          <option value="keep">保留原声</option><option value="replace">完全换成音乐</option></select></label>
        <label>音乐音量：<input type="range" id="bgm-vol" min="10" max="150" value="75"> <b id="bgm-vol-v">75%</b></label>
        <label id="bgm-orig-vol-box">原声音量：<input type="range" id="bgm-ovol" min="0" max="80" value="25"> <b id="bgm-ovol-v">25%</b></label>
      </div>
      <div class="row" style="margin-top:14px">
        <button class="btn primary big" id="bgm-start" ${pickedN ? '' : 'disabled'}>开始给选中的 ${pickedN} 条配乐</button>
        <span class="hint">只会新存一份配乐版，不会覆盖原成片</span></div>
      <div id="bgm-prog" style="margin-top:10px"></div>
      <div id="bgm-err" style="margin-top:8px;color:#c0392b;font-size:13px"></div>

      <div id="bgm-result" style="margin-top:16px">
        <div style="font-weight:700;margin-bottom:6px">已配乐成片（${outputList.length} 条）</div>
        ${outputList.length
          ? `<div class="row" style="margin-bottom:8px"><a class="btn sm" href="${bgmUrl('/download')}">打包下载配乐成片</a></div>
             <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:10px">
             ${outputList.map(n => `<div><video preload="none" controls playsinline style="width:100%;border-radius:6px" src="${bgmUrl('/output/' + encodeURIComponent(n))}"></video>
               <div class="cap"><b>${esc(n.replace('_bgm.mp4',''))}</b> <a href="${bgmUrl('/output/' + encodeURIComponent(n) + '?dl=1')}">下载</a></div></div>`).join('')}
             </div>`
          : '<p class="hint">还没有配乐版成片</p>'}
      </div>
    </div>`;
  renderBgmModeBox();
  bindBgmEvents();
  if (st.running) bgmPoll();
}
function renderBgmModeBox() {
  const box = $('#bgm-mode-box'); if (!box) return;
  const segs = (BGM.cfg && BGM.cfg.segments) || [];
  if (BGM.mode === 'whole') {
    box.innerHTML = `<div class="row" style="gap:14px;flex-wrap:wrap;align-items:center">
      <label>背景音乐：<select id="bgm-one">${bgmMusicOptions('', '请先上传音乐')}</select></label>
      <label>开头淡入 <input type="number" id="bgm-fi" min="0" max="10" step="0.5" value="0.5" style="width:64px"> 秒</label>
      <label>结尾淡出 <input type="number" id="bgm-fo" min="0" max="10" step="0.5" value="1" style="width:64px"> 秒</label></div>`;
  } else if (BGM.mode === 'by_seconds') {
    box.innerHTML = `<div class="hint" style="margin-bottom:8px">给不同时间段配不同音乐；结束秒填大了会自动到片尾。</div>
      <div id="bgm-rows">${BGM.rows.map((r, i) => `<div class="row" style="margin-bottom:6px;gap:6px">
        <span>第 ${i + 1} 段</span><input type="number" min="0" step="0.5" style="width:86px" data-bg-s="${i}" value="${esc(r.start)}"> 秒 到
        <input type="number" min="0" step="0.5" style="width:86px" data-bg-e="${i}" value="${esc(r.end)}"> 秒
        <select data-bg-f="${i}">${bgmMusicOptions(r.file, '选音乐')}</select>
        <button class="btn sm" data-bg-rm="${i}">删</button></div>`).join('')}</div>
      <button class="btn sm" id="bgm-add-row">＋ 加一段</button>`;
  } else {
    box.innerHTML = `<div class="hint" style="margin-bottom:8px">系统按每条成片的拼接段位自动切分，你只要给每个段位选一首音乐（可不配）。</div>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:8px">
      ${segs.map(s => `<label>${esc(s)} 段：<select data-bg-seg="${esc(s)}">${bgmMusicOptions(BGM.segMap[s] || '', '不配音乐')}</select></label>`).join('')}</div>`;
  }
}
function bgmSyncRows() {
  BGM.rows = BGM.rows.map((r, i) => {
    const s = document.querySelector(`[data-bg-s="${i}"]`), e = document.querySelector(`[data-bg-e="${i}"]`), f = document.querySelector(`[data-bg-f="${i}"]`);
    return { start: s ? s.value : r.start, end: e ? e.value : r.end, file: f ? f.value : r.file };
  });
}
function bindBgmEvents() {
  const $b = s => $('#' + s);
  if ($b('bgm-all')) $b('bgm-all').onclick = () => {
    document.querySelectorAll('[data-bgm-name]').forEach(el => { el.checked = true; BGM.picked.add(el.dataset.bgmName); });
    renderBgmBody();
  };
  if ($b('bgm-none')) $b('bgm-none').onclick = () => { BGM.picked.clear(); renderBgmBody(); };
  document.querySelectorAll('[data-bgm-name]').forEach(el => el.onchange = () => {
    el.checked ? BGM.picked.add(el.dataset.bgmName) : BGM.picked.delete(el.dataset.bgmName);
    const btn = $b('bgm-start');
    if (btn) { btn.disabled = !BGM.picked.size; btn.textContent = `开始给选中的 ${BGM.picked.size} 条配乐`; }
  });
  document.querySelectorAll('[data-bgm-del]').forEach(el => el.onclick = async () => {
    try { await post('/bgm/delete', { name: el.dataset.bgmDel }); BGM.cfg = await api(`/api/jobs/${JOB.id}/bgm/config`); renderBgmBody(); }
    catch (e) { toast(e.message || '删除失败', true); }
  });
  if ($b('bgm-file')) $b('bgm-file').onchange = async () => {
    const fs = Array.from($b('bgm-file').files || []); if (!fs.length) return;
    for (const f of fs) {
      try {
        await new Promise((ok, no) => {
          const x = new XMLHttpRequest(); x.open('POST', bgmUrl('/upload'));
          x.setRequestHeader('X-Filename', encodeURIComponent(f.name));
          x.onload = () => { let r = {}; try { r = JSON.parse(x.responseText); } catch (_) {} x.status < 300 ? ok() : no(new Error(r.error || '上传失败')); };
          x.onerror = () => no(new Error('电脑上的工具没连上'));
          x.send(f);
        });
      } catch (e) { toast(f.name + '：' + e.message, true); }
    }
    BGM.cfg = await api(`/api/jobs/${JOB.id}/bgm/config`);
    renderBgmBody();
  };
  document.querySelectorAll('input[name="bgm-mode"]').forEach(el => el.onchange = () => {
    bgmSyncRows(); BGM.mode = el.value; renderBgmModeBox();
  });
  if ($b('bgm-add-row')) $b('bgm-add-row').onclick = () => { bgmSyncRows(); BGM.rows.push({ start: '', end: '', file: '' }); renderBgmModeBox(); bindBgmModeEvents(); };
  document.querySelectorAll('[data-bg-rm]').forEach(el => el.onclick = () => { bgmSyncRows(); BGM.rows.splice(+el.dataset.bgRm, 1); renderBgmModeBox(); bindBgmModeEvents(); });
  document.querySelectorAll('[data-bg-seg]').forEach(el => el.onchange = () => { BGM.segMap[el.dataset.bgSeg] = el.value; });
  if ($b('bgm-orig')) $b('bgm-orig').onchange = () => {
    $b('bgm-orig-vol-box').style.display = $b('bgm-orig').value === 'lower' ? '' : 'none';
  };
  if ($b('bgm-vol')) $b('bgm-vol').oninput = () => { $b('bgm-vol-v').textContent = $b('bgm-vol').value + '%'; };
  if ($b('bgm-ovol')) $b('bgm-ovol').oninput = () => { $b('bgm-ovol-v').textContent = $b('bgm-ovol').value + '%'; };
  if ($b('bgm-start')) $b('bgm-start').onclick = bgmStart;
  bindBgmModeEvents();
}
function bindBgmModeEvents() {
  document.querySelectorAll('[data-bg-s],[data-bg-e],[data-bg-f]').forEach(el => el.onchange = bgmSyncRows);
}
async function bgmStart() {
  const err = $('#bgm-err'); if (err) err.textContent = '';
  try {
    const body = {
      names: Array.from(BGM.picked), mode: BGM.mode,
      orig_mode: ($('#bgm-orig') || {}).value || 'lower',
      bgm_volume: (+($('#bgm-vol') || {}).value || 75) / 100,
      orig_volume: (+($('#bgm-ovol') || {}).value || 25) / 100,
      tracks: [], seg_tracks: Object.assign({}, BGM.segMap)
    };
    if (BGM.mode === 'whole') {
      const f = ($('#bgm-one') || {}).value || '';
      if (!f) throw new Error('请先上传并选一首音乐');
      body.tracks = [{ file: f }];
      body.fade_in = +($('#bgm-fi') || {}).value || 0;
      body.fade_out = +($('#bgm-fo') || {}).value || 0;
    } else if (BGM.mode === 'by_seconds') {
      bgmSyncRows();
      body.tracks = BGM.rows.map(r => ({ file: r.file, start: +r.start, end: +r.end })).filter(r => r.file);
      if (!body.tracks.length) throw new Error('请至少配一个时间段并选音乐');
    } else {
      if (!Object.values(body.seg_tracks).some(Boolean)) throw new Error('请至少给一个段位选音乐');
    }
    await post('/bgm/start', body);
    bgmPoll();
  } catch (e) { if (err) err.textContent = e.message || '开始配乐失败'; }
}
function bgmPoll() {
  bgmStopPoll();
  const prog = $('#bgm-prog');
  const tick = async () => {
    try {
      const st = await api(`/api/jobs/${JOB.id}/bgm/status`);
      if (prog) prog.innerHTML = `<div class="progress ${st.total ? '' : 'ind'}"><i style="width:${st.total ? Math.round(100 * st.done / st.total) : 35}%"></i></div>
        <b>${st.running ? '正在配乐…' : '配乐完成'}</b>${st.total ? ` · ${st.done}/${st.total}` : ''}`;
      const err = $('#bgm-err'); if (err) err.textContent = st.error || '';
      if (!st.running) {
        bgmStopPoll();
        BGM.cfg = await api(`/api/jobs/${JOB.id}/bgm/config`);
        renderBgmBody();
      }
    } catch (e) { bgmStopPoll(); }
  };
  tick();
  BGM.timer = setInterval(tick, 2000);
}

/* ───────── 事件绑定 ───────── */
function bind() {
  const j = JOB;
  const on = (id, fn) => { const e = $(id); if (e) e.onclick = guard(fn); };
  on('#retry', async () => { await post(`/api/jobs/${j.id}/cancel`); await loadJob(j.id); render(); });
  on('#cancel', async () => { await post(`/api/jobs/${j.id}/cancel`); await loadJob(j.id); render(); });
  on('#back-step', async () => {
    const t = backStep(j);
    if (!t) return;
    if (t.act === 'back-cut') {
      // 退回切割第一步：先把手写的反馈存上去，再退回。
      // 这样我（WorkBuddy）在日志里能同时看到「客户说哪儿不好」和「本次参数」。
      const fb = ($('#fb-text') || {}).value || '';
      await post(`/api/jobs/${j.id}/feedback`, { text: fb, back_to_cut: true });
      await loadJob(j.id); render();
      toast('已退回切割这步。你的反馈已记下，改完参数点「开始自动切割」就行');
      return;
    }
    await post(`/api/jobs/${j.id}/${t.act}`);
    await loadJob(j.id); render();
    toast(t.act === 'reuse' ? '已回到选模型这步，片段不用重做' : '已退回，可以重新调整');
  });

  // 上传
  const drop = $('#drop'), file = $('#file');
  if (drop) {
    drop.onclick = () => file.click();
    drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
    drop.ondragleave = () => drop.classList.remove('over');
    drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); upload([...e.dataTransfer.files]); };
    file.onchange = () => upload([...file.files]);
  }
  document.querySelectorAll('[data-del]').forEach(b => b.onclick = guard(async () => {
    await api(`/api/jobs/${j.id}/file/${encodeURIComponent(b.dataset.del)}`, { method: 'DELETE' });
    await loadJob(j.id); render();
  }));

  const ack = $('#ack');
  if (ack) ack.onchange = guard(async () => {
    if (ack.checked) await post(`/api/jobs/${j.id}/ack`, { same_framework: true });
    else JOB.framework_ack = false;
    await loadJob(j.id); render();
  });
  // 「切成几段」按钮组
  const segpick = $('#segpick');
  // 上次的反馈：显示出来，客户能接着说
  const fbblock = $('#fbblock');
  if (fbblock) {
    const prev = (j.feedback || '').trim();
    const wrap = $('#fb-prev-wrap');
    if (prev) {
      if (wrap) wrap.style.display = '';
      const pv = $('#fb-prev');
      if (pv) pv.textContent = prev;
    } else if (wrap) {
      wrap.style.display = 'none';
    }
  }
  if (segpick) {
    segpick.onclick = (e) => {
      const b = e.target.closest('.segbtn');
      if (!b) return;
      segpick.querySelectorAll('.segbtn').forEach(x => x.classList.remove('on'));
      b.classList.add('on');
      const v = b.dataset.seg || '0';
      $('#segs').value = v;
      const hint = $('#seghint');
      if (hint) {
        hint.innerHTML = v === '0'
          ? '<b class="need">让它自己判断会怎样：</b>每条原片按「有多少换人点切多少刀」来切，'
            + '结果各条段数很可能不一样（比如一条 6 段、一条 9 段）。'
            + '<b>段数对不上的那几条会被直接排除，素材池就白白少一半。</b>'
            + '<br>建议直接选一个段数，切完在下一步还能手动加减。'
          : `<b class="need">已选：每条原片切 ${v} 段。</b>所有原片都按 ${v} 段切，段位一一对应，`
            + '每条都能参与混剪。切完在下一步还能手动加刀、减刀。';
      }
    };
  }
  on('#go-split', async () => {
    localStorage.setItem('mix_busy_start_' + j.id, String(Date.now()));   // 已用时计时起点
    // 反馈：上次的反馈 + 这次补充说明，一起带走
    const again = (($('#fb-again') || {}).value || '').trim();
    const prev = (j.feedback || '').trim();
    const fb = [prev, again].filter(Boolean).join('\n补充：');
    await post(`/api/jobs/${j.id}/split`, {
      include: ($('#inc') || {}).value || '',
      exclude: ($('#exc') || {}).value || '',
      segments: +(($('#segs') || {}).value || 0),
      feedback: fb,
    });
    await loadJob(j.id); render();
  });

  // 统一应用所有暂存的切点改动（后端 drag_cuts 本来就支持一次传多条原片）
  on('#apply-all', async () => {
    const n = Object.keys(PENDING_CUTS).length;
    const exN = REV_EXCLUDE.size;
    if (!n && !REV_EXCL_CHANGED) return;
    await post(`/api/jobs/${j.id}/drag-cuts`, {
      cuts: PENDING_CUTS, exclude_manual: [...REV_EXCLUDE],
    });
    PENDING_CUTS = {}; REV_EXCL_CHANGED = false;
    toast(`已一次应用 ${n ? `${n} 条原片的改动` : ''}${n && exN ? '和' : ''}${exN ? `${exN} 条排除设置` : ''}，正在重切（约 40 秒）`);
    await loadJob(j.id); render();
  });
  on('#apply-undo', async () => {
    PENDING_CUTS = {}; REV_EXCL_CHANGED = false;
    toast('已撤销未应用的改动');
    render();   // 重新拉取原始切点渲染
  });

  // ── 反馈区 ──
  const fbText = () => (($('#fb-text') || {}).value || '').trim();
  // 结构化问题类型：复核页一套、切割第一步一套
  fbBindChips($('#fb-types'));
  fbBindChips($('#fb-types2'));
  on('#fb-send', async () => {
    const box = $('#fb-send').closest('.feedback-box');
    if (box) await fbSend(box, { auto: () => FB_AUTO_BITS });
  });
  on('#fb-send2', async () => {
    const box = $('#fb-send2').closest('.fbblock');
    if (box) await fbSend(box, { auto: () => '' });
  });
  on('#fb-save', async () => {
    await post(`/api/jobs/${j.id}/feedback`, { text: fbText() });
    toast('反馈已记下。我（WorkBuddy）看到后会照着改。');
  });
  on('#fb-back', async () => {
    await post(`/api/jobs/${j.id}/feedback`, { text: fbText(), back_to_cut: true });
    await loadJob(j.id); render();
    toast('已退回切割这步，反馈也带上了。改完参数点「开始自动切割」就行');
  });

  // 确认闸门
  const ck = $('#ck-ok');
  if (ck) ck.onchange = () => { $('#do-confirm').disabled = !ck.checked; $('#ck-wrap').classList.toggle('on', ck.checked); };
  on('#do-confirm', async () => {
    if (Object.keys(PENDING_CUTS).length) { toast('还有没应用的切点改动，请先点「应用全部改动」', true); return; }
    await post(`/api/jobs/${j.id}/confirm`); await loadJob(j.id); render(); toast('已确认，可以开始混剪');
  });
  on('#resplit', async () => {
    // 退回切割第一步前，先把手写的反馈存上去（客户可能没点「写好了，退回」）
    const fb = ($('#fb-text') || {}).value || '';
    if (fb.trim()) await post(`/api/jobs/${j.id}/feedback`, { text: fb });
    await post(`/api/jobs/${j.id}/cancel`);
    JOB.stage = 'created'; JOB.framework_ack = true; render();
  });

  on('#do-check', async () => { await post(`/api/jobs/${j.id}/check-packed`); await loadJob(j.id); render(); });
  on('#to-mix', async () => { await loadJob(j.id); render(); });

  // 混剪
  document.querySelectorAll('[data-model]').forEach(el => el.onclick = () => {
    const m = MODELS.find(x => x.id === el.dataset.model);
    if (!m.configured) {
      toast(m.kind === 'workbuddy'
        ? '电脑上还没启用这个建议功能，请在 WorkBuddy 里启用「混剪评审信箱」，或选第一种「自动拼接」'
        : '这个接口还没设置好，请选第一种「自动拼接」', true);
      return;
    }
    SEL_MODEL = m.id; render();
  });
  on('#open-settings', async () => openSettings());
  on('#do-assess', async () => {
    const b = $('#do-assess'); b.disabled = true; b.textContent = '计算中…';
    const d = $('#dedupe').value, m = $('#mode').value;
    // quick 模式只算能出多少条，秒级返回；target 给个够用的上限即可
    try { await post(`/api/jobs/${j.id}/assess`, { target: 200, dedupe: +d, quick: true }); }
    finally { await loadJob(j.id); render();
      const dd = $('#dedupe'), mm = $('#mode'); if (dd) dd.value = d; if (mm) mm.value = m; }
  });
  on('#do-mix', async () => {
    const t = +$('#target').value;
    await post(`/api/jobs/${j.id}/mix`, { target: t, dedupe: +$('#dedupe').value, model: SEL_MODEL, mode: $('#mode').value, limit: $('#sample').checked ? 3 : 0, allow_floor: !!($('#allow-floor') && $('#allow-floor').checked) });
    await loadJob(j.id); render();
  });
  on('#again', async () => {
    const m = j.mix;
    await post(`/api/jobs/${j.id}/mix`, { target: m.target, dedupe: m.dedupe, model: m.model, mode: m.mode, limit: 0, allow_floor: !!m.allow_floor });
    await loadJob(j.id); render();
  });
  on('#reuse', async () => {
    await post(`/api/jobs/${j.id}/reuse`);
    await loadJob(j.id); render(); toast('已回到混剪页，片段直接复用，没有重新切割');
  });
  on('#step-bgm', () => { if (bgmSetOpen) bgmSetOpen(true, true); });
  const sh = $('#sample-hint');
  if (sh) {
    const box = $('#sample'), sel = $('#target');
    const upd = () => {
      if (!box || !sel) return;
      const n = +sel.value || 0;
      sh.textContent = box.checked
        ? `不勾选就直接出全部 ${n} 条混剪`
        : `已取消勾选：会直接出全部 ${n} 条混剪`;
    };
    if (box) box.onchange = upd;
    if (sel) sel.onchange = upd;
    upd();
  }
  const af = $('#allow-floor'); if (af) af.onchange = () => $('#floor-wrap').classList.toggle('on', af.checked);
  if (j.stage === 'mixing') renderMixProgress();
}

async function upload(files) {
  const j = JOB; if (!files.length) return;
  const box = $('#files'); box.style.display = '';
  for (const f of files) {
    const row = document.createElement('div'); row.className = 'file';
    row.innerHTML = `<span class="nm">${esc(f.name)}</span><span class="sz">${fmtSize(f.size)}</span><div class="bar"><i></i></div>`;
    box.appendChild(row);
    try {
      await new Promise((ok, no) => {
        const x = new XMLHttpRequest(); x.open('POST', apiUrl(`/api/jobs/${j.id}/upload`));
        x.setRequestHeader('X-Filename', encodeURIComponent(f.name));
        x.upload.onprogress = e => { if (e.lengthComputable) row.querySelector('i').style.width = (100 * e.loaded / e.total) + '%'; };
        x.onload = () => { let r = {}; try { r = JSON.parse(x.responseText); } catch { } x.status < 300 ? ok() : no(new Error(r.error || '上传失败')); };
        x.onerror = () => { showConnectError(); no(new Error('电脑上的工具没连上，请让 WorkBuddy 重新打开')); };
        x.send(f);
      });
    } catch (e) { toast(f.name + '：' + e.message, true); row.remove(); }
  }
  await loadJob(j.id); render();
}

/* ───────── 抽屉：模型设置 / 历史 ───────── */
const drawer = $('#drawer');
function closeDrawer() { drawer.classList.add('hidden'); }
async function openSettings() {
  MODELS = await api('/api/models');
  const api_ = MODELS.filter(m => m.kind === 'api');
  const wb = MODELS.find(m => m.kind === 'workbuddy');
  const mb = await api('/api/mailbox');
  drawer.classList.remove('hidden');
  drawer.innerHTML = `<div class="row"><h2 class="grow">模型设置</h2><button class="btn sm" id="dx">关闭</button></div>
    <div class="card tight">
      <div class="row"><b class="grow">WorkBuddy（本机额度，不用 API Key）</b>
        <span class="badge ${wb && wb.configured ? 'ok' : 'warn'}">${wb && wb.configured ? '信箱已就绪' : '信箱未启用'}</span></div>
      <p class="hint" style="margin:8px 0 0">评审请求写进 <span class="code">${esc(mb.inbox)}</span>，由本机 WorkBuddy 自动化读取、用它自己的额度评审、结果写回。<b>异步</b>——出片不等评审，意见稍后回填结果页。</p>
      <p class="hint" style="margin:8px 0 0"><b>在本机 WorkBuddy 里说这句话即可立即启用：</b><br>
        <span class="code" id="wb-cmd">请在本机建一个每小时运行的自动化，处理 ${esc(mb.inbox)} 里的 *.json 评审任务：按任务里的 system 要求，结合 user 的素材信息写 300 字内中文评审，结果（JSON：{"advice":"..."}）写到 ${esc(mb.outbox)}/&lt;任务id&gt;.json，原任务移到 done/，并更新 heartbeat.json。</span></p>
      <p class="hint" style="margin:8px 0 0">自动化每小时跑一次；想马上处理，在 WorkBuddy 对话里说「处理混剪评审信箱」。最近心跳：${esc(mb.heartbeat || '无')}。</p>
    </div>
    <div class="sep"></div>
    <p class="muted">另外也可以用自己的 API（OpenAI 兼容接口）。Key 只保存在这台电脑，不会上传、也不会显示在页面上。</p>
    ${api_.length ? api_.map(m => `<div class="card tight"><div class="row"><b class="grow">${esc(m.name)}</b>
      <span class="badge ${m.configured ? 'ok' : 'warn'}">${m.configured ? '已配置' : '缺 Key'}</span></div>
      <div class="hint">${esc(m.base_url)} · ${esc(m.model)}</div>
      <div class="row" style="margin-top:8px"><button class="btn sm" data-test="${esc(m.id)}">测试连通</button>
      <button class="btn sm danger" data-rm="${esc(m.id)}">删除</button><span class="hint" id="t-${esc(m.id)}"></span></div></div>`).join('') : '<p class="hint">还没有添加模型。</p>'}
    <div class="sep"></div><h3>添加模型</h3>
    <div class="form" style="margin-top:10px">
      <label>显示名称</label><input id="p-name" placeholder="例如 MiniMax / DeepSeek">
      <label>接口地址</label><input id="p-url" placeholder="https://api.xxx.com/v1">
      <label>模型名</label><input id="p-model" placeholder="例如 MiniMax-M2">
      <label>API Key</label><input id="p-key" type="password" placeholder="sk-…" autocomplete="off"></div>
    <p class="hint">接口地址填到 <span class="code">/v1</span> 为止，系统会自动补 <span class="code">/chat/completions</span>。</p>
    <div class="row" style="margin-top:8px"><button class="btn primary" id="p-save">保存</button></div>`;
  $('#dx').onclick = closeDrawer;
  $('#p-save').onclick = guard(async () => {
    await post('/api/providers', { name: $('#p-name').value, base_url: $('#p-url').value, model: $('#p-model').value, api_key: $('#p-key').value });
    toast('已保存'); MODELS = await api('/api/models'); openSettings(); if (JOB) render();
  });
  drawer.querySelectorAll('[data-test]').forEach(b => b.onclick = guard(async () => {
    const t = $('#t-' + b.dataset.test); t.textContent = '测试中…';
    const r = await post(`/api/providers/${b.dataset.test}/test`);
    t.textContent = r.ok ? `连通（${r.seconds} 秒）` : '失败：' + r.error; t.style.color = r.ok ? 'var(--ok)' : 'var(--bad)';
  }));
  drawer.querySelectorAll('[data-rm]').forEach(b => b.onclick = guard(async () => {
    await api('/api/providers/' + b.dataset.rm, { method: 'DELETE' });
    MODELS = await api('/api/models'); if (!MODELS.find(m => m.id === SEL_MODEL)) SEL_MODEL = 'rules';
    openSettings(); if (JOB) render();
  }));
}
let HIST_ARCHIVED = false;
async function openHistory() {
  const jobs = await api(HIST_ARCHIVED ? '/api/jobs?archived=1' : '/api/jobs');
  const st = { created: '未开始', queued: '等 WorkBuddy', splitting: '切割中', recutting: '重切片段中', review: '待确认切割', ready: '待混剪', mixing: '混剪中', done: '已完成', error: '出错' };
  drawer.classList.remove('hidden');
  drawer.innerHTML = `<div class="row"><h2 class="grow">历史任务</h2>
      <button class="btn sm" id="hist-toggle">${HIST_ARCHIVED ? '返回历史任务' : '查看已归档'}</button>
      <button class="btn sm" id="dx">关闭</button></div>
    <div class="notice warn" style="margin:8px 0 12px"><b>历史结果保存在这台电脑上。</b>已完成的点进去可复用片段重新混剪。
      <span class="need">归档只是收起来，随时能恢复；删除后网页里就找不回来了，成片请先下载好。</span></div>
    ${jobs.length ? jobs.map(j => `<div class="jobrow" data-job="${j.id}"><div class="grow"><b>${esc(j.title)}</b><div class="hint">${esc(j.created)} · ${j.n_files} 个文件</div></div>
      <span class="badge">${j.mode === 'raw' ? '原片' : '已打包'}</span><span class="badge ${j.stage === 'done' ? 'ok' : j.stage === 'error' ? 'bad' : 'warn'}">${st[j.stage] || j.stage}</span>
      <div class="row" style="gap:6px">
        ${HIST_ARCHIVED ? `<button class="btn sm" data-restore="${j.id}">恢复</button>` : `<button class="btn sm" data-archive="${j.id}">归档</button>`}
        <button class="btn sm danger" data-delete="${j.id}">删除</button>
      </div></div>`).join('') : `<p class="hint">${HIST_ARCHIVED ? '还没有归档的任务。' : '还没有任务。'}</p>`}`;
  $('#dx').onclick = closeDrawer;
  $('#hist-toggle').onclick = guard(async () => { HIST_ARCHIVED = !HIST_ARCHIVED; await openHistory(); });
  drawer.querySelectorAll('[data-job]').forEach(r => r.onclick = e => {
    if (e.target.closest('button')) return;
    closeDrawer(); openJob(r.dataset.job);
  });
  drawer.querySelectorAll('[data-archive]').forEach(b => b.onclick = guard(async e => {
    e.stopPropagation();
    await post(`/api/jobs/${b.dataset.archive}/archive`, { archived: true });
    toast('已归档，点「查看已归档」能恢复');
    updateNavBadge(); await openHistory();
  }));
  drawer.querySelectorAll('[data-restore]').forEach(b => b.onclick = guard(async e => {
    e.stopPropagation();
    await post(`/api/jobs/${b.dataset.restore}/restore`);
    toast('已恢复到历史任务');
    updateNavBadge(); await openHistory();
  }));
  drawer.querySelectorAll('[data-delete]').forEach(b => b.onclick = guard(async e => {
    e.stopPropagation();
    if (!confirm('确定删除这个任务吗？删除后网页里就找不回来了。成片请先下载好。')) return;
    const id = b.dataset.delete, wasCurrent = JOB && JOB.id === id;
    await post(`/api/jobs/${id}/delete`);
    toast('已删除');
    updateNavBadge();
    if (wasCurrent) { JOB = null; location.hash = ''; closeDrawer(); viewHome(); }
    else await openHistory();
  }));
}
/* ───────── 结构化反馈：选问题类型 + 一键发给 WorkBuddy ─────────
   为什么要做结构化：客户看得出「哪儿不对」，但说不清是哪一类问题
   （是切早了？是没换人切了？还是成片重复？）。我只能反推、来回问。
   做成选项后，客户点两下就能说清「是哪一刀、什么问题」。

   「发给 WorkBuddy」同时走三条路，哪条能用算哪条：
     ① 后端存档成文件（<数据目录>/_feedback/*.md）→ WorkBuddy 直接读文件
        —— 最靠谱，不依赖客户复制粘贴、不依赖客户配没配自动化
     ② 复制到剪贴板 → 客户粘贴给我，客户马上能看到回执
     ③ 投进 WorkBuddy 信箱（客户配了自动化才有效）→ 我这边能被推送到
*/
const FB_GROUPS = [
  { g: '切割（切点不对）', items: [
    { id: 'cut_pos', t: '切点位置不对', h: '切早了 / 切晚了' },
    { id: 'cut_miss', t: '该切的地方没切', h: '人换了却连在一起' },
    { id: 'cut_extra', t: '不该切的地方切了', h: '人没换却切了一刀' },
    { id: 'cut_talk', t: '话没说完就断了', h: '句子被切断了' },
    { id: 'cut_count', t: '段数不对', h: '多切了 / 少切了' },
    { id: 'cut_whole', t: '说不上来，就是整体不对', h: '' },
  ] },
  { g: '混剪（成片不对）', items: [
    { id: 'mix_count', t: '成片数量不够', h: '要的数量没排出来' },
    { id: 'mix_dup', t: '成片重复太多', h: '看着像同一条换了顺序' },
    { id: 'mix_mat', t: '素材选得不对', h: '挑到不合适的片段' },
    { id: 'mix_copy', t: '文案不对', h: '配的文案有问题' },
    { id: 'mix_look', t: '画面 / 比例 / 字幕有问题', h: '' },
  ] },
  { g: '工具（跑不动）', items: [
    { id: 'tool_conn', t: '工具连不上', h: '网页提示连不上工具' },
    { id: 'tool_err', t: '工具报错 / 中途停了', h: '任务卡住或失败' },
    { id: 'tool_slow', t: '太慢了', h: '等太久' },
    { id: 'tool_ui', t: '界面看不懂', h: '找不到按钮' },
    { id: 'tool_other', t: '其他问题', h: '自己写' },
  ] },
];
const FB_ALL = FB_GROUPS.flatMap(g => g.items);
const fbTypeLabel = id => (FB_ALL.find(x => x.id === id) || {}).t || id;
let FB_AUTO_BITS = '';   // 复核页机器自动查出来的问题，发送时一起带上

function fbTypesHTML() {
  return FB_GROUPS.map(g => `<div class="fb-grp"><div class="fb-grp-t">${esc(g.g)}</div><div class="fb-chips">`
    + g.items.map(it => `<button type="button" class="chip" data-fbt="${esc(it.id)}" data-t="${esc(it.t)}">`
      + `<span class="chip-t">${esc(it.t)}</span>`
      + (it.h ? `<span class="chip-h">${esc(it.h)}</span>` : '') + '</button>').join('')
    + '</div></div>').join('');
}
function fbBindChips(root) {
  if (!root) return;
  root.querySelectorAll('.chip[data-fbt]').forEach(b => b.onclick = () => b.classList.toggle('on'));
}
/* 复制但不弹提示（提示统一由调用方给，一次只说一件事） */
function copyQuiet(text) {
  const legacy = () => {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); ta.remove(); return true; }
    catch (e) { ta.remove(); return false; }
  };
  if (navigator.clipboard && navigator.clipboard.writeText)
    return navigator.clipboard.writeText(text).then(() => true).catch(legacy);
  return Promise.resolve(legacy());
}
function fbCtx() {
  return {
    job: JOB ? JOB.id : '',
    stage: JOB ? JOB.stage : '',
    page: location.hash ? location.hash.replace(/^#\/?/, '') : '首页',
    tool_version: (ENV && ENV.tool && ENV.tool.version) || '',
  };
}
function fbBuildText(types, text, auto, ctx) {
  const L = ['【混剪工作台 · 客户反馈】', '时间：' + new Date().toLocaleString('zh-CN')];
  if (ctx.job) L.push('任务：' + ctx.job);
  if (ctx.stage) L.push('当前步骤：' + ctx.stage);
  if (ctx.page) L.push('页面：' + ctx.page);
  if (ctx.tool_version) L.push('工具版本：' + ctx.tool_version);
  L.push('问题类型：' + (types.length ? types.map(fbTypeLabel).join('、') : '（没选类型）'));
  L.push('', '我说的：', text || '（没写字）');
  if (auto) L.push('', '机器自动查出来的问题：', auto);
  return L.join('\n');
}
/* 发反馈。root 里要同时有 .chip（问题类型）和 textarea（客户原话）。 */
async function fbSend(root, opt) {
  opt = opt || {};
  const types = [...root.querySelectorAll('.chip.on')].map(c => c.dataset.fbt);
  const ta = root.querySelector('textarea');
  const text = ta ? ta.value.trim() : '';
  if (!types.length && !text) { toast('先选一个问题类型，或者写一句哪里不对', true); return; }
  const btn = root.querySelector('[data-fb-send]');
  const oldLabel = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = '发送中…'; }
  const ctx = Object.assign(fbCtx(), { auto: opt.auto ? opt.auto() : (root.closest('[data-fb-scope]') ? FB_AUTO_BITS : '') });
  const labels = types.map(fbTypeLabel);
  const body = fbBuildText(types, text, ctx.auto, ctx);
  let saved = false, inboxed = false;
  try {
    const r = await post('/api/feedback', { types: labels, text, ctx });
    saved = !!r.ok; inboxed = !!r.inboxed;
    // 顺带存进任务：这样下次重切时，任务日志第一行就是客户反馈
    if (JOB && (text || labels.length)) {
      try { await post(`/api/jobs/${JOB.id}/feedback`, { text: body.slice(0, 2000) }); } catch (e) { }
    }
  } catch (e) { /* 工具连不上 → 至少把文本复制出去，客户粘贴给我一样能用 */ }
  await copyQuiet(body);
  if (btn) { btn.disabled = false; btn.textContent = oldLabel; }
  if (saved) {
    toast(inboxed
      ? '已发给 WorkBuddy，内容也复制好了 —— 粘贴给他也行'
      : '已发给 WorkBuddy，内容也复制好了 —— 粘贴给他也行');
    if (ta) ta.value = '';
    root.querySelectorAll('.chip.on').forEach(c => c.classList.remove('on'));
  } else {
    toast('工具连不上，内容已复制 —— 粘贴给 WorkBuddy 就行', true);
  }
}

/* 全局反馈抽屉：任何页面都能提，不用先有任务 */
async function openFeedback() {
  drawer.classList.remove('hidden');
  drawer.innerHTML = `<div class="row"><h2 class="grow">给 WorkBuddy 提个问题</h2><button class="btn sm" id="dx">关闭</button></div>
    <div class="card tight" id="dfb-card">
      <p class="hint" style="margin:0 0 10px">先选是哪一类问题（<b>可以多选</b>），再写一句具体位置。<b>不用懂技术</b>，选个大概意思就行。</p>
      <div id="dfb-types">${fbTypesHTML()}</div>
      <textarea id="dfb-text" rows="4" placeholder="例：11-26-3.mp4 的第 3 刀（55 秒）切早了，人还在说话。"></textarea>
      <div class="row" style="margin-top:10px">
        <button class="btn primary" id="dfb-send" data-fb-send>发给 WorkBuddy</button>
        <span class="hint">点完会存到你电脑上，同时把内容复制好，粘贴给 WorkBuddy 就行。</span>
      </div>
    </div>
    <div class="card tight">
      <div class="fb-auto-title">之前提过的</div>
      <div id="dfb-list" class="hint">加载中…</div>
    </div>`;
  $('#dx').onclick = closeDrawer;
  fbBindChips($('#dfb-types'));
  $('#dfb-send').onclick = guard(() => fbSend($('#dfb-card'), {}));
  try {
    const r = await api('/api/feedback/list?limit=8');
    const box = $('#dfb-list');
    if (box) box.innerHTML = (r.items && r.items.length)
      ? r.items.map(it => {
        const m = (it.body || '').match(/- 时间：(.+)/);
        const t = (it.body || '').match(/## 问题类型\n\n([\s\S]*?)\n\n/);
        const tps = t ? t[1].split('\n').map(x => x.replace(/^-\s*/, '')).filter(Boolean) : [];
        return `<div>· ${esc(m ? m[1] : '')}${tps.length ? ' · ' + esc(tps.join('、')) : ''}</div>`;
      }).join('')
      : '还没有提过问题。';
  } catch (e) {
    const box = $('#dfb-list');
    if (box) box.textContent = '（工具没连上，暂时看不到历史反馈）';
  }
}

$('#btn-settings').onclick = guard(openSettings);
$('#btn-feedback').onclick = guard(openFeedback);
$('#btn-history').onclick = guard(openHistory);

/* ───────── 路由 ───────── */
function route() {
  const m = location.hash.match(/^#\/job\/([0-9a-f]{12})$/);
  if (m) viewJob(m[1]).catch(e => { toast(e.message, true); viewHome(); });
  else viewHome();
}
window.addEventListener('hashchange', route);
/* 2026-12-10：页面先秒开，本机地址自检放后台跑。
   ⚠️ 旧版 await ensureApiBase() 会阻塞渲染：工具没开时要盯着空白页等十几秒，
      而且没连上就不 route()，客户连「打开本机工作台」按钮都看不到。
      现在页面立刻出来，后台自己探地址、自己修；连上了静默，连不上才浮引导框。
      期间客户若先点了按钮，api() 自带的候选回退也能兜住。 */
route();
ensureApiBase();
