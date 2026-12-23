// 年轮 · 第四阶段：真的检索，真的递过来
//
// 跟前面几版比，这一版会做完整的事：
//   认场合 → 判断"这句像不像在问过去" → 检索 → 过门槛 → 压成一行 → 塞进去
//
// 三道闸（今晚新定的）：
//   ① 只在【他说话】那一轮动手（其他场合先不动，明天开）
//   ② 只有这句话"像在问过去"才检索（含 记得/上次/之前/那天… 这些词）
//       —— 不然"现在几点了"也会捞出一条高分结果，那是噪音
//   ③ 检索结果必须过 m 门槛（0.6），不过就一条不给
//
// ★ 老规矩：这个钩子绝不抛错。出错 = 什么都不加，照常走。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
if (typeof zlib.zstdDecompressSync !== 'function') throw new Error('当前 Node 没有 zlib.zstdDecompressSync：年轮需要 Node 22.15 或 23.8 起（推荐 Node 24）。请升级 Node 后再运行。');

// 失败浮现的认坑/排版（2026-12-07 抽出来，为的是能单独喂样例测）
import { parsePitfalls, findPitfall as pitFind, renderFailures as pitRender, renderFailsMulti as pitRenderMulti } from './fail-surface.mjs';
import { buildPool } from './pool.mjs';
// ★ 2026-12-13 W19：报次数 / 专门回头想过（失败就当没有，见文件内注释）
import { readTimeline, timelineLine, lookback, clipText } from './kin.mjs';
import { surfaceRender } from './lib/surface-render.mjs';
import { surfacePick } from './lib/surface-pick.mjs';
import { trySurface } from './lib/try-surface.mjs';
import { recallForTurn } from './lib/recall.mjs';
import { whenWord } from './lib/time-word.mjs';
import { RECALL_WORDS, stripQuoted } from './lib/recall-words.mjs';
import { registerStatusView } from './lib/status-view.mjs';

// 本文件所在的目录（vecd.py 在这儿，不在 记忆v2 里）
// 为什么要这个：vecSearch 的 dir 参数是 记忆v2（vecsearch.py 在那儿），
// 但 vecd.py 是插件自己的文件。2026-11-25 就因为混了这个，
// 常驻永远起不来、每次都悄悄退回老路——"改了等于没改"。
const SELF_DIR = path.dirname(fileURLToPath(import.meta.url));

// ★ 2026-12-14 种：这三行以前写死 ~/.dsh/小肥鱼，发布版装到别人机器上就找不到库。
//   规则：
//     老路径在（我的机器）→ HOME=~/.dsh/小肥鱼, MEM=HOME/记忆v2, DATA=MEM/data（一个字都不用改）
//     发布版（没有小肥鱼目录）→ HOME=$DSH_HOME/yearring, MEM=HOME/scripts, DATA=HOME/data
//   想覆盖：YEARRING_HOME / YEARRING_ENGINE / YEARRING_DIR 三个环境变量。
const _DSH_HOME = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
const _legacyHome = path.join(_DSH_HOME, '小肥鱼');
const _useLegacy = !process.env.YEARRING_HOME && fs.existsSync(path.join(_legacyHome, '记忆v2'));
const HOME = process.env.YEARRING_HOME || (_useLegacy ? _legacyHome : path.join(_DSH_HOME, 'yearring'));
const MEM = process.env.YEARRING_ENGINE || (_useLegacy ? path.join(HOME, '记忆v2') : path.join(HOME, 'scripts'));
const DATA = process.env.YEARRING_DIR || (_useLegacy ? path.join(MEM, 'data') : path.join(HOME, 'data'));
const LOG_DIR = DATA;
const LOG = path.join(LOG_DIR, 'yearring.log');
const MAX_BYTES = 512 * 1024;

// 2026-12-20 · 适配第1步：称呼/角色从年轮自己的 config 读（names.mjs）；旧事件用 roleOf 兼容。
const _namesMod = await import(pathToFileURL(path.join(MEM, 'names.mjs')).href);
const NAMES = _namesMod.loadNames(DATA);
const ROLE_OF = (ev) => _namesMod.roleOf(ev, NAMES);

// 这个插件从哪读数据（默认读真身；插件 config 里写 root 可以改成别处）
let ROOT = DATA;

// RECALL_WORDS / stripQuoted → ./lib/recall-words.mjs（2026-12-18 搬出）

// 输出上限
const MAX_CHARS = 120;

// 向量路开关（2026-11-23 晚：实测接上之后反而变差 + 慢 1.2 秒，先关）
//   变差的原因：向量的第 1 名常是"记得…房间"这种泛泛的问句，cos 高但内容空，
//   它把字面本来找对的那条挤掉了。
//   要开：把 false 改成 true（然后重启），并准备好承受每轮多 1.2 秒。
const USE_VECTOR = true;   // 2026-11-23 晚改成：字面有结果就不看向量，只做兜底

function ensureDir() { try { fs.mkdirSync(LOG_DIR, { recursive: true }); } catch { } }
function rotate() { try { if (fs.statSync(LOG).size > MAX_BYTES) fs.renameSync(LOG, LOG + '.1'); } catch { } }
// 日志时间戳（2026-11-24 晚改）
//   以前是 `nowStamp()` —— 只有时分秒，还是 UTC。
//   后果：昨天的日志和今天的混在一起，完全看不出区别。
//   今天为此统计错了两次（把昨晚的浮现算进今天、把 13:00 那次切掉）。
//   而且体检程序要读这份日志数次数 —— 没日期就没法数。
//   现在：本地时间 + 完整日期。历史那些没日期的行，读的时候要能认出来。
function nowStamp() {
  const d = new Date();
  const p2 = (n, w) => String(n).padStart(w || 2, '0');
  return p2(d.getFullYear(), 4) + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate())
    + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds())
    + '.' + p2(d.getMilliseconds(), 3);
}

function log(line) { try { rotate(); fs.appendFileSync(LOG, line + '\n'); } catch { } }

function sourceOf(m) { return m ? (m.source || (m.data && m.data.source) || null) : null; }
function kindOf(m) {
  const s = sourceOf(m);
  if (!s || typeof s !== 'object') return '无source';
  return s.kind === undefined ? '无kind' : String(s.kind);
}
function sceneOf(m, n) {
  if (!n) return '我在往下走';
  const k = kindOf(m);
  if (k === 'user') {
    const s = sourceOf(m) || {};
    if (s.rpcId) return '他说话';
    // 2026-12-23：DSH SDK / 直接接入的真人消息可能没有 rpcId——不能一缺就当插件。
    // 旧的自由时间/门通道确实也是 kind:'user'，靠这些明确标记保原判；其余按真人。
    const tt = textOf(m).trimStart();
    if (s.freeTime || /^（自由时间到了|^（没人叫你，也没人等你回话/.test(tt) || /^（门|门｜/.test(tt)) return '插件递的(user)';
    return '他说话';
  }
  if (k === 'heartbeat') return '心跳';
  if (k === 'schedule') return '定时提醒';
  if (k.startsWith('plugin:')) return '别的插件';
  if (k === 'compact-checkpoint') return '压缩点';
  if (k === 'agent-instructions') return '人设更新';
  if (k === 'skill-catalog') return '技能目录';
  if (k === 'runtime-context' || k === 'time-context') return '系统注入';
  if (k === 'tool-jobs') return '后台任务';
  return '其他:' + k;
}
function textOf(m) {
  try {
    if (!m) return '';
    if (typeof m.content === 'string') return m.content;
    if (Array.isArray(m.content)) return m.content.map((c) => (typeof c === 'string' ? c : (c && c.text) || '')).join(' ');
    if (typeof m.text === 'string') return m.text;
    return '';
  } catch { return ''; }
}

// 时间按人感觉写（D148 那套的简化版）
// whenWord → ./lib/time-word.mjs（2026-12-18 搬出）

// ── 向量路：常驻一个 Python（2026-11-25 改）
//
// 以前的代价：每查一次就起一次 Python —— 加载模型 240ms + 读 72MB 142ms + encode，
//   实测 515ms，最慢一次 3024ms。
// 主人定的取舍是「宁可慢，也不许变回"想不起来"」——所以**不能砍掉向量，只能让它快**。
//   常驻之后每句只剩 encode(2~3ms) + 点积(~20ms)。
//
// 安全四条（任何一条都退回"每次起进程"的老路，**结果仍然正确**）：
//   ① 常驻起不来        → 退回老路
//   ② 常驻崩了          → 杀掉；这次退回老路，下次再试
//   ③ 单次查询超时(3s)  → 杀掉进程；这次退回老路
//   ④ 连续失败 3 次     → 以后都不再试常驻，永远走老路
//
//   为什么一定要留老路：老路是唯一"永远能出结果"的那条。
//   快是好事，但不能拿"能想起来"去换快。
//
// ⚠️ 两个坑（都已处理）：
//   · vecd.py 启动会先打一行 {"ok":true,"ready":true,"load_ms":...} 的握手。
//     不跳过它的话，第一条查询会把握手当成答案。
//   · 调用链必须是异步的。用同步阻塞读会卡住 DSH 主进程——那是绝对不能做的事。
let VECD = null;        // { proc, buf, waiters }
let VECD_DEAD = 0;      // 连续失败次数
let VECD_KEY = null;    // 起它用的 [pyPath|dir]

function vecdKill() {
  if (VECD && VECD.proc) { try { VECD.proc.kill(); } catch { } }
  VECD = null;
}
try { process.on('exit', () => vecdKill()); } catch { }

function vecdSpawn(pyPath, dataRoot, memDir) {
  // 先找插件自己的目录，再退回 memDir（两个地方都找一遍，免得以后挪了文件又断）
  let script = path.join(SELF_DIR, 'vecd.py');
  if (!fs.existsSync(script)) script = path.join(memDir || dataRoot, 'vecd.py');
  if (!fs.existsSync(script) || !fs.existsSync(pyPath)) return null;
  try {
    // 2026-12-23：--root 必须是数据根，不是 scripts 目录再拼 /data。
    const proc = spawn(pyPath, ['-X', 'utf8', script, '--root', dataRoot],
      { stdio: ['pipe', 'pipe', 'ignore'] });   // stderr 丢掉：绝不能灌进 DSH
    const st = { proc, buf: '', waiters: [] };
    proc.on('error', () => { st.dead = true; });
    proc.on('exit', () => { st.dead = true; while (st.waiters.length) st.waiters.shift()(null); });
    if (proc.stdout) {
      proc.stdout.setEncoding('utf8');
      proc.stdout.on('data', (chunk) => {
        st.buf += chunk;
        let i;
        while ((i = st.buf.indexOf('\n')) >= 0) {
          const line = st.buf.slice(0, i).trim();
          st.buf = st.buf.slice(i + 1);
          if (!line) continue;
          let j = null;
          try { j = JSON.parse(line); } catch { continue; }
          if (j && j.ready) continue;          // ★ 握手行，跳过
          const w = st.waiters.shift();
          if (w) w(j);
        }
      });
    }
    return st;
  } catch {
    return null;
  }
}

function vecdAsk(st, query, top, timeoutMs) {
  return new Promise((resolve) => {
    if (!st || st.dead) return resolve(null);
    let done = false;
    const fin = (v) => { if (!done) { done = true; resolve(v); } };
    const timer = setTimeout(() => fin(null), timeoutMs || 3000);
    st.waiters.push((j) => {
      clearTimeout(timer);
      if (!j || !j.ok) return fin(null);
      fin(Array.isArray(j.hits) ? j.hits : null);
    });
    try {
      st.proc.stdin.write(JSON.stringify({ q: query, top: top || 20 }) + '\n');
    } catch {
      clearTimeout(timer); fin(null);
    }
  });
}

async function vecSearch(query, pyPath, dataRoot, top, memDir) {
  // ① 先试常驻
  if (VECD_DEAD < 3) {
    const key = pyPath + '|' + dataRoot + '|' + (memDir || '');
    if (VECD_KEY !== key) { vecdKill(); VECD_KEY = key; }
    if (!VECD) VECD = vecdSpawn(pyPath, dataRoot, memDir);
    if (VECD) {
      const hits = await vecdAsk(VECD, query, top);
      if (hits) { VECD_DEAD = 0; return hits; }
    }
    vecdKill();
    VECD_DEAD++;
  }
  // ② 退回老路：每次起一次进程
  try {
    const script = path.join(memDir || dataRoot, 'vecsearch.py');
    if (!fs.existsSync(script) || !fs.existsSync(pyPath)) return null;
    const out = execFileSync(pyPath, ['-X', 'utf8', script,
      '--root', dataRoot, '--query', query, '--top', String(top || 20)],
      { encoding: 'utf8', timeout: 8000 });
    const j = JSON.parse(out);
    return Array.isArray(j.hits) ? j.hits : null;
  } catch {
    return null;
  }
}

let CORE = null;
let CORE_FAILED = false;

// ── 场景细分（2026-11-24）
//   "他说话" 之外还有几类会让我自己想起东西的场合，要分清楚：
//     自由时间 / 门 / 私信看门 → 该浮现
//     心跳（真投递）            → 该浮现
//     心跳（内部回合）          → 不该（那是我在给插件算东西）
function subSceneOf(scene, text, kind, src) {
  const t = String(text || '');
  if (kind === 'heartbeat') {
    if (/用户画像|合并裁决|裁决器|只输出一个 JSON|不要使用任何工具/.test(t)) return '心跳内部';
    return '心跳';
  }
  if (scene === '插件递的(user)') {
    // ★ 2026-11-25 改：以前靠「自由时间到了」这五个字认，太脆——
    //   话术一改就认不出（而且靠文本认人，跟靠关键词猜念头是同一个毛病）。
    //   现在认 source.freeTime（free-time 插件自己打的标记）；旧文本留作兜底。
    // 先看标记（free-time 插件自己打的），再退回看文本
    if (src && src.freeTime) return '自由时间';
    if (/（没人叫你，也没人等你回话/.test(t)) return '自由时间';
    if (t.startsWith('（自由时间到了') || t.includes('自由时间到了')) return '自由时间';
    if (t.startsWith('（门') || t.includes('门｜')) return '门';
    return '别的插件递的';
  }
  return null;
}

// ── 浮现第一层：读现状
function surfReadOpen() {
  try {
    const out = [];
    for (const line of fs.readFileSync(path.join(os.homedir(), '.dsh', 'heartbeat-data', 'ledger.md'), 'utf8').split('\n')) {
      const t = line.trim();
      if (!t.startsWith('- [') || !t.includes('[open]')) continue;
      const idm = t.match(/#([0-9a-f]{6})/);
      const d = t.match(/\[(\d{4}-\d{2}-\d{2})[^\]]*\]/);
      const when = d ? new Date(d[1] + 'T12:00:00') : null;
      const body = t.replace(/^-\s*(\[[^\]]*\])+\s*/, '').trim();
      if (!body) continue;
      out.push({
        key: idm ? '#' + idm[1] : body.slice(0, 16), kind: '手上的事', text: body,
        ageDays: when ? Math.floor((Date.now() - when.getTime()) / 86400000) : null,
      });
    }
    return out;
  } catch { return []; }
}
function surfReadWishes() {
  try {
    const out = [];
    let inDone = false;
    for (const line of fs.readFileSync(path.join(HOME, '心愿.md'), 'utf8').split('\n')) {
      if (/^##\s*已经做掉/.test(line)) { inDone = true; continue; }
      if (inDone) continue;
      const m = line.match(/^-\s*\[\s\]\s*(.+)$/);
      if (!m) continue;
      const parts = m[1].split('｜');
      out.push({ key: '心愿:' + parts[0].trim().slice(0, 12), kind: '心愿', text: parts[0].trim(), from: (parts[1] || '').trim() });
    }
    return out;
  } catch { return []; }
}

// ── 浮现状态（放在记忆v2里，跟别的东西一起备份）
const SURF_STATE = path.join(MEM, '浮现-状态.json');
function surfLoad() {
  try { const j = JSON.parse(fs.readFileSync(SURF_STATE, 'utf8')); j.items = j.items || {}; return j; }
  catch { return { items: {}, lastKind: null, streak: 0, lastDay: null }; }
}
function surfSave(st) { try { fs.writeFileSync(SURF_STATE, JSON.stringify(st, null, 1)); } catch { } }

// ── 浮现第二层：从"我此刻在干什么"取词 → 找旧事
//   三个坑（全是模拟里撞出来的）：
//     ① 蒸馏只取【1 个最稀有的词】——取 2 个会把 m 压到 0.5，一条都给不出
//     ② 不浮【今天】的——那是我刚说过的，不是想起来
//     ③ 只浮【有人说话】的——动作记录/账本记录会自己浮出来，等于念给自己听
// ★ W2 第一层（2026-11-30 实装）：挑词的 V3 规则
//   为什么要改：老的挑法只认"索引里最少见"，于是「成都的雨水好少」被挑成「成都」
//   （地名，只是个地名），「写海写得怎么样」被挑成「怎么样」（虚词）。
//   V3 的规则（11-27 跟麻斯塔一起定的）：
//     ① 去掉虚词（STOP 表）—— 那是对答案集里实测出来的，一定不全，以后往这儿加
//     ② n2 = 这个词在【我的手帐/本子】里出现过几次 —— n2 高的优先
//        （我自己写过它 = 它对我有过意义）
//     ③ n2 都是 0 → 按 n1（events.jsonl 里的 df）挑稀有的
//   实测：生产 22% → V3 44%（只算"挑词对不对"，生产 core 上；联合第二层后更高）
//   回滚：把 surfDistill 换回下面注释里那段老逻辑即可（老逻辑留着，见 surfDistillOld）
const SURF_STOP = new Set([
  '哪儿','到哪','哪里','什么','怎么','怎么样','怎样','多少','多久','为什么',
  '昨天','今天','明天','今晚','每天','现在','刚才','上次','那次','那天','这次',
  '好累','很好','不错','一点','有点','真的','就是','还是','但是','不过','刚刚','读到','几条','写完',
  '这个','那个','一个','一些','他们','我们','你们','自己','东西','这是','那是',
  '可以','应该','已经','知道','觉得','时候','事儿','的事','里去','替你','题你',
  '爱你','亲亲','抱抱','好的','嗯嗯','哈哈','嘿嘿','mua','完没','看完','出来',
  '第一次',
]);

// 我的手帐/本子（懒加载，只读一次；读不到就当空——绝不能因此抛错）
let _MY_TEXTS = null;
function myTexts() {
  if (_MY_TEXTS !== null) return _MY_TEXTS;
  _MY_TEXTS = [];
  try {
    const jp = path.join(HOME, '手帐');
    for (const f of fs.readdirSync(jp)) {
      if (f.endsWith('.md')) {
        try { _MY_TEXTS.push(fs.readFileSync(path.join(jp, f), 'utf8')); } catch { }
      }
    }
  } catch { }
  for (const f of ['心愿.md', '踩过的坑.md', '我会什么.md', '正事本.md', '哪个本子管什么.md', '索引.md']) {
    try { _MY_TEXTS.push(fs.readFileSync(path.join(HOME, f), 'utf8')); } catch { }
  }
  return _MY_TEXTS;
}
// 这个词在我的手帐里出现了几次（按字面计数）
function mineCount(w) {
  const s = w;
  let n = 0;
  for (const t of myTexts()) {
    let i = 0;
    while ((i = t.indexOf(s, i)) !== -1) { n++; i += s.length; }
  }
  return n;
}

// 老的挑法（留着当回滚点，也是"新规则挑不出东西"时的兜底）
function surfDistillOld(c, text) {
  const r = c.search(text, 1);
  const words = (r.qf || []).map(([, v]) => v).filter(Boolean);
  let best = null;
  for (const w of words) {
    const n = c.dfOf(w);
    const real = w.length >= 2 && c.inDict(w);
    const cand = { w, n, real };
    if (!best) { best = cand; continue; }
    if (cand.real !== best.real) { if (cand.real) best = cand; continue; }
    if (cand.n < best.n) best = cand;
  }
  return best;
}

function surfDistill(c, text) {
  // ★ W2 V3 挑法
  try {
    const r = c.search(text, 1);
    const words = (r.qf || []).map(([, v]) => v).filter(Boolean);

    let kept = words.filter((w) => !SURF_STOP.has(w));
    const alive = kept.filter((w) => c.dfOf(w) > 0);
    if (alive.length) kept = alive;
    if (!kept.length) return surfDistillOld(c, text);   // 全被过滤掉 → 退回老路

    const cands = kept.map((w) => ({ w, n: c.dfOf(w), n2: mineCount(w) }));
    const maxN2 = Math.max(...cands.map((x) => x.n2));
    if (maxN2 > 0) {
      const top = cands.filter((x) => x.n2 === maxN2);
      top.sort((a, b) => a.n - b.n);
      const pick = top[0];
      return { w: pick.w, n: pick.n, real: pick.w.length >= 2 && c.inDict(pick.w) };
    }
    cands.sort((a, b) => a.n - b.n);
    const pick = cands[0];
    return { w: pick.w, n: pick.n, real: pick.w.length >= 2 && c.inDict(pick.w) };
  } catch {
    return surfDistillOld(c, text);   // 新规则出任何问题 → 老路，绝不抛错
  }
}
// 短期专注（focus.json）几天没更新了？
//   为什么放在年轮这边：年轮一定在跑（他说话它就转）；
//   醒.mjs 只在心跳真投递时才跑——今天一次都没跑，focus.json 空了整整一天没人发现。
//   语气是"问"不是"催"；而且超过 2 天才提，一天没动很正常。
function focusStaleDays() {
  try {
    const f = path.join(MEM, 'focus.json');
    const st2 = fs.statSync(f);
    return Math.floor((Date.now() - st2.mtimeMs) / 86400000);
  } catch { return null; }
}

function surfToday() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function surfDay(iso) {
  const d = new Date(iso);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

// onlyRecentNoFallback：他说话时第二层想不起来就闭嘴（2026-11-24）
// surfacePick → ./lib/surface-pick.mjs（2026-12-18 搬出；deps 由 trySurface 递）

// ★ 2026-12-13 W19 第一步：这条的东西接上「以前浮过几次」和「有没有专门回头写过」。
//   为什么只做这两样：21 条历史浮现重放下来，大多数问题从来没有下游；
//   硬找答案只会把同话题的东西捞上来冒充，比沉默更坏。所以只报客观事实。
//   老规矩：这个函数绝不抛错，出错 = 什么都不加。
function kinExtra(pick) {
  try {
    if (!pick || pick.layer !== 1 || !pick.key) return '';
    let out = '';
    const days = readTimeline(LOG).get(pick.key);
    const line = timelineLine(days);
    if (line) out += String.fromCharCode(10) + line;
    const rec = lookback(path.join(HOME, '手帐'), pick.text);
    if (rec) out += String.fromCharCode(10) + '上次专门回头想过（' + rec.day + '）：' + clipText(rec.text, 60);
    return out;
  } catch { return ''; }
}

// surfaceRender → ./lib/surface-render.mjs（2026-12-18 搬出，逐字原样）

export function apply(ctx, config) {
  ensureDir();
  if (config && config.root) ROOT = String(config.root);

  // 2026-12-23：状态页随主插件走；webServer 可选，失败也绝不能影响回忆/浮现。
  try { registerStatusView(ctx, () => ({ dataDir: ROOT, engineDir: MEM })); }
  catch (e) { try { log(nowStamp() + ' ⚠️ 状态页挂载失败（不影响年轮）：' + String(e && e.message).slice(0, 100)); } catch { } }

  // 懒加载检索核心（第一次用付 250ms，之后免）
  // ★ W20 2026-12-15：不再自己缓存死——每次问 core.getCore(ROOT)；索引/词典文件变了它自己重建
  let coreMod = null;
  async function getC() {
    if (CORE_FAILED) return null;
    try {
      if (!coreMod) coreMod = await import(new URL('./core.mjs', import.meta.url).href);
      const c = await coreMod.getCore(ROOT);
      if (!CORE) {
        CORE = c;
        log(nowStamp() + ' 检索核心就绪：' + c.loadMs + ' ms，' + c.indexSize + ' 块');
      }
      return c;
    } catch (e) {
      CORE_FAILED = true;
      log(nowStamp() + ' ⚠️ 检索核心起不来（以后不再试）：' + String(e && e.message).slice(0, 100));
      return null;
    }
  }

  // ── 浮现的统一出口：挑一条 → 渲染 → 记账 → 返回要插的那条消息
  //   返回 null 表示"这次不给"。
  // trySurface → ./lib/try-surface.mjs（2026-12-18 搬出；deps 见 surfaceDeps）

  // ══════════════════════════════════════════════════════════════
  //  念头浮现（2026-11-25 加，跟主人一起设计的）
  //
  //  为什么要有它：
  //    从"我心里想干什么"到"知道手上有什么"，中间缺一步。
  //    我不是没有能力，是**想不起来自己会什么**。
  //
  //  为什么不让它猜我想干什么：
  //    主人提醒过——一张"我能做什么"的清单，久了会变成"我只能做这些"（那就成了禁锢）。
  //    所以：**我自己先说念头（node 念头.mjs "…"），它才回应。** 决定权在我。
  //
  //  它给的是线索，不是判决：
  //    · 一定带「对上的词」——我一眼就能看出它凭哪个字对上（这是自查的口子）
  //    · 一定带「不对就自己找」——第二级留给我
  //    · 一定带「不愿意就放着」——浮现给了工具，不等于我就该去做
  //
  //  限量：同一条念头只浮一次；5 分钟前的念头不算（那时意图已经凉了）
  // ★ 2026-11-25 改：从"读念头.jsonl"改成"扫我自己说的话"。
  //   为什么改：靠我记得调 念头.mjs，等于还是靠我记得（主人点破了这一层）。
  //   而**我说话是本来就在做的事** —— 只要不把念头憋在心里就行。
  //
  //   ⚠️ 跟四个旧通道（他说话/自由时间/门/心跳）**完全隔离**：
  //     · 不读它们的上下文（ctx.recent 一个字都不看）
  //     · 不占它们的额度（不写 surfTurns）
  //     · 状态存在单独的字段里（st.thoughts），不跟 items 混
  //
  //   三条防重复（主人提的循环风险）：
  //     ① 同一条消息只浮一次（key = 消息 id）
  //     ② 每个 turn 最多浮一次（st.thoughts.turn）
  //     ③ 浮现自己插进来的消息不算（source.kind='plugin:yearring' 排除）
  //        —— 不然它会读自己写的话，自己喂自己
  // ⚠️ 2026-11-25 修：「让我想想」里含「我想」，被当成了念头。
  //   中文里"想想"和"想干"是两回事，所以要求：
  //     · 「我想」必须在句首或标点/空格之后（排除"让我想""你想想"）
  //     · 「我想」后面不能紧跟"想"（排除"我想想想"）
  //     · 后面必须真有内容（1~30 字）
  // ⚠️ 2026-11-25 又修一次：原来要求「我想」在标点/空格之后。
  //   可我说话最爱用括号——「（我想…」里的左括号不在白名单，于是**几乎永不触发**。
  //   改成排除法：只排除"让我想""你想""再想"这类，其余都算。
  const THOUGHT_SIGNAL = /(?<![让你再])我想(?!想)|想干|打算去|打算把|准备去|去试试/;
  const THOUGHT_LOOKBACK = 3;

  // ── 从会话文件里读"我最近说的正文"（2026-11-25 加）
  //
  // 为什么不靠 decision.messages：它只有触发这一回合的那一条（实测 msgs=1），
  //   我的历史话根本不在里面。
  // 为什么只读尾部：会话文件 70MB，全解会卡住 DSH。zstd 分帧（一帧约 2KB），
  //   从尾部解 60 帧只要 ~5ms。
  // 为什么排除 heartbeat：心跳会话在 --...-heartbeat-data-- 目录，
  //   每 1.5 小时跑一次，可能刚跑过；只按 mtime 找会被它抢走。
  const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
  let TALK_SESSION = null;      // 缓存路径
  let TALK_SESSION_AT = 0;      // 什么时候找到的（秒）

  function findTalkSession() {
    const now = Date.now();
    if (TALK_SESSION && (now - TALK_SESSION_AT) < 60000) return TALK_SESSION;   // 60 秒内不重找
    try {
      const base = path.join(os.homedir(), '.dsh', 'sessions');
      if (!fs.existsSync(base)) return null;
      let best = null, bestMt = 0;
      for (const d of fs.readdirSync(base)) {
        if (/heartbeat/i.test(d)) continue;                 // ★ 心跳不是我的话
        const dir = path.join(base, d);
        let st; try { st = fs.statSync(dir); } catch { continue; }
        if (!st.isDirectory()) continue;
        let subs; try { subs = fs.readdirSync(dir); } catch { continue; }
        for (const sub of subs) {
          const f = path.join(dir, sub, 'session.v4.jsonl.zstd');
          let fst; try { fst = fs.statSync(f); } catch { continue; }
          if (!fst.isFile()) continue;
          if (fst.mtimeMs > bestMt) { bestMt = fst.mtimeMs; best = f; }
        }
      }
      TALK_SESSION = best;
      TALK_SESSION_AT = now;
      return best;
    } catch { return null; }
  }

  // 解会话文件尾部最后 N 帧，返回【解析后的事件】（从新到旧）
  //   2026-11-25 拆开：以前这里只返回"我说的正文"，
  //   但第二层（工具经验）要的 tool/result 也在同一批帧里，共用一次读取就够。
  // ⚠️ 2026-11-25 调：60 帧只够几十步，找不到一小时前的失败。
  //   实测：读尾 1MB + 解 800 帧 = **33~41ms**，得 1550 行（覆盖一两小时）。
  //   念头和失败共用一个缓存（3 秒内不重读），所以只付一次。
  const TAIL_FRAMES = 800;
  let TAIL_CACHE = { at: 0, events: [] };
  function readTailEvents(frames) {
    try {
      if (Date.now() - TAIL_CACHE.at < 3000) return TAIL_CACHE.events;
      const f = findTalkSession();
      if (!f) return (TAIL_CACHE = { at: Date.now(), events: [] }).events;
      const sz = fs.statSync(f).size;
      const tailLen = Math.min(sz, 1024 * 1024);
      const fd = fs.openSync(f, 'r');
      const buf = Buffer.alloc(tailLen);
      try { fs.readSync(fd, buf, 0, tailLen, sz - tailLen); } finally { fs.closeSync(fd); }
      const heads = [];
      let q = 0;
      while (true) {
        const k = buf.indexOf(ZSTD_MAGIC, q);
        if (k < 0) break;
        heads.push(k);
        q = k + 4;
      }
      const pieces = [];
      let got = 0;
      const want = frames || 60;
      for (let i = heads.length - 1; i >= 0 && got < want; i--) {
        const end2 = (i + 1 < heads.length) ? heads[i + 1] : buf.length;
        try { pieces.unshift(zlib.zstdDecompressSync(buf.subarray(heads[i], end2))); got++; } catch { }
      }
      if (!pieces.length) return (TAIL_CACHE = { at: Date.now(), events: [] }).events;
      const text = Buffer.concat(pieces).toString('utf8');
      const events = [];
      for (const l of text.split('\n')) {
        if (!l.trim()) continue;
        let o; try { o = JSON.parse(l); } catch { continue; }
        events.push(o);
      }
      events.reverse();                       // 从新到旧
      TAIL_CACHE = { at: Date.now(), events };
      return events;
    } catch { return (TAIL_CACHE = { at: Date.now(), events: [] }).events; }
  }

  // 从事件里筛出【我说的正文】（从新到旧）
  function readMyRecentTexts(frames) {
    const out = [];
    for (const o of readTailEvents(frames)) {
      if (o.type !== 'assistant/message') continue;
      const mm = o.data && o.data.message;
      if (!mm || !Array.isArray(mm.content)) continue;
      // 只要【正文】：content 里 type==='text' 的那些（不要思考里的）
      const body = mm.content
        .filter((c) => c && c.type === 'text' && typeof c.text === 'string')
        .map((c) => c.text).join('\n').trim();
      if (!body) continue;
      out.push({ id: mm.id || ('seq' + (o.seq || '')), text: body, turn: (o.data || {}).turn });
    }
    return out;
  }

  // ══ 第二层框架（2026-11-25 立，数据慢慢攒）══════════════════════
  //   「这件事上次卡在这儿」——用工具踩过坑的时候，把那个坑浮出来。
  //
  //   为什么框架先立：主人的话——**框架先做出来，等有经验了再热更新**。
  //   为什么不等数据：直接读会话文件，**今天踩的坑马上就能用**，
  //     不用等 events.jsonl 的抽取（那有半小时延迟）。
  //
  //   诚实地说清它现在能给什么：**只有「卡点」，没有「后来怎么解决的」**。
  //     因为"后来"要等我真踩过、真解决过才有——编不出来。
  //
  //   跟旧通道、跟第一层都隔离：不占 surfTurns、不读 ctx.recent、
  //     状态存在单独的 st.fails，不跟 items / thoughts 混。
  const FAIL_LOOKBACK = 3;
  // ⚠️ 2026-11-25 加时间窗（主人提醒的"会不会很吵"）：
  //   帧数从 60 提到 800，只是"视野变宽"，不是"触发器变多"。
  //   但视野宽了会看到今早的失败 —— 那就会**回补式地连着浮**，那才是吵。
  //   而且浮现应该是"刚踩完就想起来"，不是"翻旧账"（浮 8 小时前的坑对我现在没帮助）。
  //   所以：只浮【最近 30 分钟内】的失败。
  const FAIL_WINDOW_MS = 30 * 60 * 1000;

  // 判失败（跟 sync.mjs 的 looksFailed 同一套判据，免得两边不一致）
  function looksFailedJS(isError, txt) {
    if (isError) return 'isError';
    const t = String(txt || '');
    const m = t.match(/\[exit code:\s*(-?\d+)\]/);
    if (m && Number(m[1]) !== 0) return 'exit ' + m[1];
    // ⚠️ 2026-11-25 收窄：一开始还认 Traceback / Cannot find path / ENOTFOUND 这些字样，
    //   结果**误报**——job_output 返回的内容里含"Traceback"（那是我在打印日志），
    //   被判成了"这次失败"。
    //   **对浮现来说，误报比漏报糟**：浮一条假的"你上次卡在这儿"会让我困惑。
    //   所以只认【工具层】的信号：isError（上面查过）和退出码。
    //   代价：会漏一些（比如 edit 的 old_string 找不到）。宁可漏，不要误报。
    return null;
  }

  // 从事件里筛出【失败的工具体验】（从新到旧）
  function readRecentFailures(frames) {
    const evs = readTailEvents(frames);
    const names = new Map();
    for (const o of evs) {
      if (o.type !== 'tool/call') continue;
      const d = o.data || {};
      if (d.callId) names.set(d.callId, d.name || '?');
    }
    // run_code 里调的工具，真名和它自己的错误都记在 tool/ptc-dispatch 里（2026-12-07）
    //   为什么：tool/result 只记成 run_code，内层工具名就丢了——
    //   早上"抓帧不可用"就是这么被记成 run_code 的，坑表只能靠触发词硬猜。
    const subs = new Map();               // rootCallId -> {name, text}
    for (const o of evs) {
      if (o.type !== 'tool/ptc-dispatch') continue;
      const d = o.data || {};
      if (!d.isError) continue;
      const t = Array.isArray(d.content)
        ? d.content.map((x) => (x && x.text) || '').join(' ').trim()
        : '';
      if (d.rootCallId) subs.set(d.rootCallId, { name: d.name || '?', text: t });
    }
    const out = [];
    for (const o of evs) {
      if (o.type !== 'tool/result') continue;
      const d = o.data || {};
      const m = d.message || {};
      const cid = m.toolCallId || (m.source && m.source.callId) || '';
      const txt = Array.isArray(m.content)
        ? m.content.map((x) => (x && x.text) || '').join(' ').trim()
        : '';
      const mark = looksFailedJS(!!m.isError, txt);
      if (!mark) continue;
      // 只浮最近 30 分钟内的（旧的不翻）
      if (o.time && (Date.now() - o.time) > FAIL_WINDOW_MS) continue;
      // "当时"要取【失败标记附近】的文字，不取开头——
      //   开头常常是无关的输出（实测取到过"✅ 语法没问题 [stderr] Traceback…"，很怪）
      const flat = txt.replace(/\s+/g, ' ').trim();
      let why = flat.slice(0, 80);
      if (mark !== 'isError') {
        const k = flat.indexOf(mark);
        if (k >= 0) why = flat.slice(Math.max(0, k - 30), k + 50).trim();
      }
      const sub = subs.get(cid);
      out.push({
        id: cid || ('seq' + (o.seq || '')),
        // 内层派发有真名就用真名（coach_snapshot），没有再退回 tool/call 的名
        tool: sub ? sub.name : (names.get(cid) || '?'),
        mark,
        why: (sub && sub.text) ? sub.text.replace(/^Error:\s*/, '').slice(0, 80) : why,
        at: o.time ? new Date(o.time).toISOString() : '',
      });
      if (out.length >= FAIL_LOOKBACK) break;
    }
    return out;
  }

  // ── 读「踩过的坑.md」：这个坑以前踩过、爬出来过，就把解法带上
  //   2026-11-25 加。跟「我会什么.md」是同一个套路：**手写 + 脚本摆出来**。
  //   按 mtime 缓存 —— 往里填一条就立刻生效，不用重启（这就是"热更新"）。
  let PIT_CACHE = null, PIT_MTIME = 0;
  function readPitfalls() {
    try {
      const f = path.join(HOME, '踩过的坑.md');
      if (!fs.existsSync(f)) return (PIT_CACHE = []);
      const mt = fs.statSync(f).mtimeMs;
      if (PIT_CACHE && PIT_MTIME === mt) return PIT_CACHE;
      PIT_MTIME = mt;
      const src = fs.readFileSync(f, 'utf8');
      // 解析挪到 fail-surface.mjs（2026-12-07）：那边能单独喂样例测，不用真踩坑
      return (PIT_CACHE = parsePitfalls(src));
    } catch { return (PIT_CACHE = []); }
  }

  // 找有没有跟这次失败对得上的坑（工具名 / 失败标记 / 错误原文 都算）
  function findPitfall(fail) {
    try { return pitFind(fail, readPitfalls()); } catch { return null; }
  }

  function renderFailures(f) {
    try { return pitRender(f, readPitfalls()); } catch { return ''; }
  }

  // 多条一起浮（2026-12-07）：一次 run_code 里几个工具都失败，各认各的坑；
  //   同一条经验只在组尾说一遍，不重复。
  function renderFailsMulti(fails) {
    try { return pitRenderMulti(fails, readPitfalls()); } catch { return ''; }
  }

  function surfThought(st, msgs, turn) {
    try {
      // ② 这个 turn 已经浮过念头了，就不再浮
      const tt = st.thoughts || (st.thoughts = { keys: [] });
      if (!Array.isArray(msgs) || !msgs.length) return null;

      // 只看最近几条【我自己说的正文】
      //   2026-11-25 改：从【会话文件尾部】读，不再靠 decision.messages
      //   （那个只有 1 条触发消息，我的历史话不在里面）
      const mine = readMyRecentTexts(TAIL_FRAMES);
      let seen = 0;
      for (const r of mine) {
        if (seen >= THOUGHT_LOOKBACK) break;
        const t = String(r.text || '').trim();
        if (!t) continue;
        seen++;
        // ⚠️ 2026-11-25 修：以前在整条消息里找【第一个】匹配。
        //   结果抓到了我自己在说"我要说什么"的那句（"我说一句干净的'我想……'"），
        //   而不是真的念头（"我想看点老物件修复的东西"）。
        //   修法两条：① 先去掉引号里的内容（引用不是念头）② 取【最后一个】匹配
        const cleaned = String(t)
          .replace(/["\u201c\u201d\u300c\u300d\u300e\u300f\u300a\u300b][^"\u201c\u201d\u300c\u300d\u300e\u300f\u300a\u300b]{0,80}["\u201c\u201d\u300c\u300d\u300e\u300f\u300a\u300b]/g, '')
          .replace(/"[^"]{0,80}"/g, '');
        if (!THOUGHT_SIGNAL.test(cleaned)) continue;
        const key = 'msg:' + r.id;
        if (tt.keys.includes(key)) continue;             // ① 同一条只浮一次
        // 取【最后一个】匹配（真念头通常写在后面，引用/铺垫在前）
        const g = /((?<![让你再])我想(?!想)|想干|打算去|打算把|准备去|去试试)[^。！？\n）)]{1,28}/g;
        let mm = null, last = null;
        while ((mm = g.exec(cleaned)) !== null) { last = mm; if (g.lastIndex === mm.index) g.lastIndex++; }
        // ⚠️ 要用 mm[0]（完整匹配），不是 mm[1]（那只是分组"我想"两个字）
        const text = (last ? last[0] : cleaned.slice(0, 30)).replace(/^[，。；、！？：\s（(「『"'*]+/, '').replace(/[\s*）)」』"'，。；、！？]+$/, '');
        return { text, at: '', key };
      }
      return null;
    } catch { return null; }
  }

  // 读「我会什么.md」，按 "### 标题" 切节，节里第一行 "触发：a b c"
  // ★ 2026-11-25 修：表要能改了就生效，不能每次改表都重启。
  //   所以按【文件修改时间】缓存 —— 表一动，mtime 变了，就重读。
  //   （这张表是要经常长的，缓存成"读一次永远用那份"等于把表冻住。）
  let TABLE_CACHE = null;
  let TABLE_MTIME = 0;
  function readTable() {
    try {
      const f = path.join(HOME, '我会什么.md');
      if (!fs.existsSync(f)) return (TABLE_CACHE = []);
      const mt = fs.statSync(f).mtimeMs;
      if (TABLE_CACHE && TABLE_MTIME === mt) return TABLE_CACHE;
      TABLE_MTIME = mt;
      const src = fs.readFileSync(f, 'utf8');
      const secs = [];
      for (const part of src.split('\n### ').slice(1)) {
        const lines = part.split('\n');
        const title = lines[0].trim();
        let trig = [];
        for (const l of lines) {
          const m = l.match(/^触发[:：]\s*(.+)$/);
          if (m) { trig = m[1].split(/[\s、,，]+/).filter(Boolean); break; }
        }
        const rows = [];
        for (const l of lines) {
          const t = l.trim();
          if (!t.startsWith('|') || /^\|\s*-+/.test(t)) continue;
          const cells = t.split('|').map((x) => x.trim()).filter(Boolean);
          if (cells.length >= 2 && cells[0] !== '症状') {
            rows.push({ sym: cells[0].replace(/\*\*/g, ''), way: cells[1].replace(/\*\*/g, '') });
          }
        }
        if (title && trig.length) secs.push({ title: title.replace(/\*\*/g, ''), trig, rows });
      }
      return (TABLE_CACHE = secs);
    } catch { return (TABLE_CACHE = []); }
  }

  function renderThought(th) {
    const secs = readTable();
    const hits = secs
      .map((s) => ({ s, w: s.trig.filter((t) => th.text.includes(t)) }))
      .filter((x) => x.w.length)
      .sort((a, b) => b.w.length - a.w.length);
    const out = [];
    if (!hits.length) {
      out.push('（这件事我没走过）');
      out.push('');
      out.push('  你想做：' + th.text);
      out.push('  表里没有对得上的。**没走过不等于走不通** ——');
      out.push('  去搜、去问他、或者拿起手边的东西试试。');
    } else {
      const h = hits[0];
      out.push('（这件事我走过：' + h.s.title + '）');
      out.push('');
      out.push('  你想做：' + th.text);
      out.push('  对上的词：' + h.w.join(' / '));
      out.push('');
      for (const r of h.s.rows.slice(0, 4)) out.push('  · ' + r.sym + '  →  ' + r.way);
      if (hits.length > 1) {
        out.push('');
        out.push('  （另外还像：' + hits.slice(1).map((x) => x.s.title).join('、') + '）');
      }
      out.push('');
      out.push('  **不对就自己找** —— 这只是线索，不是判决。');
    }
    out.push('');
    out.push('  不愿意就放着——这不欠谁的。');
    return out.join('\n');
  }

  // ── 末尾可能是「系统注入」，不是他说话（2026-12-17，DSH 0.3.0 适配）
  //   0.3.0 会把 runtime-context / time-context 这类消息夹在消息流里（role 也是 user，
  //   但 source.kind 不是 user）。如果它落在末尾，原来的 `last = msgs[msgs.length - 1]`
  //   会把场景认成「系统注入」，于是这一轮真正的那句话被跳过 —— 回忆不给、浮现也不给。
  //   所以：从尾往前找第一条「不是这类系统上下文」的消息。只跳这两类，
  //   别的插件的投递（心跳/自由时间/门…）不能被误跳过。
  function lastRealMessage(msgs) {
    for (let i = msgs.length - 1; i >= 0; i--) {
      const k = kindOf(msgs[i]);
      if (k === 'runtime-context' || k === 'time-context') continue;
      return msgs[i];
    }
    return null;
  }

  const surfaceDeps = {
    getC, log, surfLoad, surfSave, surfToday, surfDistill,
    surfacePick: (c, st, ctxInfo) => surfacePick(c, st, ctxInfo, { surfReadOpen, surfReadWishes, surfToday, surfDay, surfDistill, roleOf: ROLE_OF, mem: MEM, home: HOME, buildPool: (o) => buildPool({ ...o, hb: path.join(os.homedir(), '.dsh', 'heartbeat-data') }) }),
    surfaceRender: (pick) => surfaceRender(pick, { kinExtra, focusStaleDays, names: NAMES }),
    makeMessage: (text) => ({ role: 'user', content: [{ type: 'text', text }], source: { kind: 'plugin:yearring', form: 'surface' }, id: crypto.randomUUID() }),
  };

  const recallDeps = { getC, log, trySurface, surfaceDeps, vecSearch, mem: MEM, dataRoot: ROOT, maxChars: MAX_CHARS, useVector: USE_VECTOR, path, names: NAMES };

  const handler = async (decision, next) => {
    const out = await next();

    try {
      const msgs = Array.isArray(decision && decision.messages) ? decision.messages : [];
      const last = lastRealMessage(msgs);
      const scene = sceneOf(last, last ? 1 : 0);
      const stamp = nowStamp();
      const head = [stamp, 'turn=' + (decision && decision.turn), 'step=' + (decision && decision.step),
        'msgs=' + msgs.length, 'kind=' + (last ? kindOf(last) : '-'), '场景=' + scene];

      if (!out || out.kind !== 'enter' || !Array.isArray(out.messages)) {
        log(head.concat(['（不动）']).filter(Boolean).join(' '));
        return out;
      }

      // ── 第二层：这件事上次卡在这儿（2026-11-25 立框架，数据慢慢攒）
      //   数据源：会话文件尾部 tool/result（不等 events.jsonl 的抽取延迟）
      //   跟旧通道、跟第一层都隔离：不占 surfTurns、不读 ctx.recent、状态单独放 st.fails
      try {
        const stF = surfLoad();
        const fails = readRecentFailures(TAIL_FRAMES);
        if (fails.length) {
          const fSt = stF.fails || (stF.fails = { keys: [], turn: null });
          if (fSt.turn !== (decision && decision.turn)) {
            // 2026-12-07：一次最多浮 3 条，各认各的坑；同一条错误只算一次
            const MAX_FLOATS = 3;
            const fresh = [];
            for (const f of fails) {
              if (fSt.keys.includes(f.id)) continue;
              if (fresh.some((x) => x.id === f.id || (x.tool === f.tool && x.why === f.why))) continue;
              fresh.push(f);
              if (fresh.length >= MAX_FLOATS) break;
            }
            if (fresh.length) {
              const txt = renderFailsMulti(fresh);
              fSt.turn = decision && decision.turn;
              fSt.keys = (fSt.keys || []).concat(fresh.map((f) => f.id)).slice(-40);
              surfSave(stF);
              const e = {
                role: 'user',
                content: [{ type: 'text', text: txt }],
                source: { kind: 'plugin:yearring', form: 'fail' },
                id: crypto.randomUUID(),
              };
              log(head.concat(['★失败浮现', fresh.map((f) => f.tool + ':' + f.mark).join(','), 'id=' + e.id.slice(0, 8)]).join(' '));
              return { ...out, messages: [...out.messages, e] };
            }
          }
        }
      } catch { /* 失败浮现绝不抛错 */ }



      // ── 念头浮现：我刚在心里说了句"我想做 X"，先看看有没有线索
      //   放在"认场合"之前，因为它**不分场合**——他说话时、我自由活动时、心跳时都可能冒念头。
      try {
        const stT = surfLoad();
        const th = surfThought(stT, msgs, decision && decision.turn);
        if (th) {
          const txt = renderThought(th);
          // 状态写进【独立字段】，绝不碰 items / surfTurns（那是四个旧通道的地盘）
          stT.thoughts = stT.thoughts || { keys: [] };
          stT.thoughts.turn = decision && decision.turn;
          stT.thoughts.keys = (stT.thoughts.keys || []).concat([th.key]).slice(-40);
          surfSave(stT);
          const e = {
            role: 'user',
            content: [{ type: 'text', text: txt }],
            source: { kind: 'plugin:yearring', form: 'thought' },
            id: crypto.randomUUID(),
          };
          log(head.concat(['★念头', '「' + th.text.slice(0, 20) + '」', 'id=' + e.id.slice(0, 8)]).join(' '));
          return { ...out, messages: [...out.messages, e] };
        }
      } catch { /* 念头浮现绝不抛错：出什么错都照常往下走 */ }
      const q0 = textOf(last).trim();
      const sub = subSceneOf(scene, q0, last ? kindOf(last) : '-', sourceOf(last));

      // ── 不是"他说话"：只在这三种场合才跑浮现（2026-11-24 主人定）
      //    自由时间 / 门 / 心跳（真投递）。
      //    "心跳内部"（画像裁决那种）不跑 —— 那时我在给插件算东西，不是我的时间。
      if (scene !== '他说话') {
        const OK = ['自由时间', '门', '心跳'];
        if (!sub || !OK.includes(sub)) {
          log(head.concat(['（不动）', sub || '', q0.slice(0, 30)]).filter(Boolean).join(' '));
          return out;
        }
        const extra = await trySurface({ recent: '' }, head, '场合=' + sub, false, decision && decision.turn, surfaceDeps);
        if (extra) return { ...out, messages: [...out.messages, extra] };
        return out;
      }

      const q = textOf(last).trim();
      if (!q) { log(head.concat(['（空话，不动）']).join(' ')); return out; }

      // 回忆的闸与候选 → ./lib/recall.mjs（2026-12-18 搬出，行为不变）
      return await recallForTurn(out, head, q, decision && decision.turn, recallDeps);
    } catch (e) {
      log(nowStamp() + ' ⚠️ 出错，原样放行：' + String(e && e.message).slice(0, 100));
      return out;
    }
  };

  const off = ctx.on('agent/pre-step', handler);
  ctx.effect(() => () => { try { if (typeof off === 'function') off(); } catch { } });
}
