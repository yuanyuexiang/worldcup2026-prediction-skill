// 绿茵神算 · 2026 世界杯 AI 预测 — 零依赖 Node 后端
// 复刻 https://worldcup.youliaoyun.com/ 的服务端：把 skill.md 当 system prompt 喂给 DeepSeek。
//
// 数据驱动 + 每日自动同步：
//   data/schedule.json         赛程 + 实际比分（配 FOOTBALL_DATA_TOKEN 时每日自动覆盖；否则作静态源）
//   data/predictions.seed.json 已完赛比赛的赛前预测存档（committed）
//   data/predictions.json      运行时/自动预测落档（.gitignore 忽略）
//
// 运行：     node --env-file=web/.env web/server.js
// 单次同步： node --env-file=web/.env web/server.js --sync-once   （拿 token 验证映射）

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { fetchWorldCupMatches, mapMatches } = require('./lib/footballData');
const { matchId } = require('./lib/teams');

const ROOT = __dirname;
const REPO_ROOT = path.join(ROOT, '..');
const PUBLIC = path.join(ROOT, 'public');
const DATA = path.join(REPO_ROOT, 'data');
const SCHEDULE_FILE = path.join(DATA, 'schedule.json');

const PORT = Number(process.env.PORT) || 3000;
const API_KEY = process.env.DEEPSEEK_API_KEY || '';
const MODEL = process.env.DEEPSEEK_MODEL || 'deepseek-chat';
const BASE_URL = (process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/$/, '');

// football-data.org 自动同步配置
const FOOTBALL_TOKEN = process.env.FOOTBALL_DATA_TOKEN || '';
const SYNC_INTERVAL_HOURS = Number(process.env.SYNC_INTERVAL_HOURS) || 12;
const PREDICT_LOOKAHEAD_HOURS = Number(process.env.PREDICT_LOOKAHEAD_HOURS) || 48;
const SYNC_MAX_PREDICTS = Number(process.env.SYNC_MAX_PREDICTS) || 16;
const AUTO_NOTE = '配置 FOOTBALL_DATA_TOKEN 后本文件每日自动同步（football-data.org），手动改动会被下次同步覆盖；未配置时作为静态数据源，可手动维护。';

const SKILL = fs.readFileSync(path.join(REPO_ROOT, 'skill.md'), 'utf-8');

// ===== 数据加载 =====
function readJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf-8')); }
  catch (e) {
    if (e.code !== 'ENOENT') console.warn(`[data] 读取 ${path.basename(file)} 失败，使用兜底：`, e.message);
    return fallback;
  }
}

let SCHEDULE = readJSON(SCHEDULE_FILE, { matches: [] }).matches || [];
function reloadSchedule() { SCHEDULE = readJSON(SCHEDULE_FILE, { matches: [] }).matches || []; }
function writeSchedule(matches) {
  const payload = { _note: AUTO_NOTE, updatedAt: new Date().toISOString(), matches };
  const tmp = SCHEDULE_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2));
  fs.renameSync(tmp, SCHEDULE_FILE);
}

const SEED_ARCHIVE = readJSON(path.join(DATA, 'predictions.seed.json'), { archive: {} }).archive || {};
delete SEED_ARCHIVE._note;

const RUNTIME_FILE = path.join(DATA, 'predictions.json');
let runtimeArchive = readJSON(RUNTIME_FILE, {});
if (runtimeArchive && runtimeArchive._note) delete runtimeArchive._note;

function archiveGet(id) { return runtimeArchive[id] || SEED_ARCHIVE[id] || null; }
function archiveCount() { return new Set([...Object.keys(SEED_ARCHIVE), ...Object.keys(runtimeArchive)]).size; }
function archiveSet(id, entry) {
  runtimeArchive[id] = entry;
  // 同步 + 原子写（tmp→rename）：避免连续预测时异步写互相覆盖/进程退出截断
  try {
    const tmp = RUNTIME_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(runtimeArchive, null, 2));
    fs.renameSync(tmp, RUNTIME_FILE);
  } catch (e) { console.error('[archive] 写入失败', e.message); }
}

const FEEDBACK_FILE = path.join(ROOT, 'feedback.log');

// ===== 时间工具（统一北京时间展示与比较） =====
function bjParts(date) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(date);
  const g = (t) => parts.find((p) => p.type === t).value;
  const mm = g('month'), dd = g('day');
  return { dayKey: `${g('year')}-${mm}-${dd}`, md: `${Number(mm)}/${Number(dd)}`, hm: `${g('hour')}:${g('minute')}` };
}

// ===== 比分工具 =====
function flipScore(s) { const [x, y] = String(s).split('-'); return `${y}-${x}`; }
function outcome(s) { const [x, y] = String(s).split('-').map(Number); return x > y ? 1 : x < y ? -1 : 0; }

function findMatch(teamA, teamB) {
  for (const m of SCHEDULE) {
    if (m.a === teamA && m.b === teamB) return { m, flip: false };
    if (m.a === teamB && m.b === teamA) return { m, flip: true };
  }
  return null;
}

// ===== HTTP 工具 =====
function sendJSON(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function readBody(req, limit = 1_000_000) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > limit) reject(new Error('请求体过大')); });
    req.on('end', () => { if (!raw) return resolve({}); try { resolve(JSON.parse(raw)); } catch { reject(new Error('请求体不是合法 JSON')); } });
    req.on('error', reject);
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.json': 'application/json; charset=utf-8',
};

function serveStatic(res, urlPath) {
  const safe = path.normalize(urlPath).replace(/^(\.\.[/\\])+/, '');
  const file = path.join(PUBLIC, safe === '/' ? 'index.html' : safe);
  if (!file.startsWith(PUBLIC)) { res.writeHead(403).end('Forbidden'); return; }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not Found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(buf);
  });
}

// ===== /api/fixtures：今日焦点（未完赛、临近开球的前 4 场，按时间滚动） =====
function handleFixtures(res) {
  const now = Date.now();
  const todayKey = bjParts(new Date(now)).dayKey;
  const upcoming = SCHEDULE
    .filter((m) => !m.result)
    .map((m) => ({ m, t: Date.parse(m.kickoff) }))
    .filter((x) => Number.isFinite(x.t) && x.t >= now - 3 * 3600 * 1000)
    .sort((a, b) => a.t - b.t)
    .slice(0, 4)
    .map(({ m, t }) => {
      const p = bjParts(new Date(t));
      const head = m.label ? `${m.label} · ` : m.group ? `${m.group}组 · ` : '';
      return { a: m.a, b: m.b, meta: `${head}北京时间 ${p.md} ${p.hm}`, live: p.dayKey === todayKey };
    });
  sendJSON(res, 200, { fixtures: upcoming });
}

// ===== /api/stats：神算战绩（已完赛 ∩ 有预测存档） =====
function handleStats(res) {
  const list = [];
  for (const m of SCHEDULE) {
    if (!m.result) continue;
    const a = archiveGet(m.id);
    if (!a || !a.predictedScore) continue;
    const predicted = a.predictedScore, real = m.result;
    list.push({
      teamA: m.a, teamB: m.b, stage: m.stage || '小组赛', predicted, real,
      outcomeHit: outcome(predicted) === outcome(real), exactHit: predicted === real,
    });
  }
  const total = list.length;
  const outcomeHits = list.filter((e) => e.outcomeHit).length;
  const exactHits = list.filter((e) => e.exactHit).length;
  sendJSON(res, 200, {
    total, predCount: archiveCount(), outcomeHits, exactHits,
    outcomeRate: total ? Math.round((outcomeHits / total) * 100) : 0,
    exactRate: total ? Math.round((exactHits / total) * 100) : 0,
    list,
  });
}

// ===== AI 预测核心 =====
function buildUserPrompt(teamA, teamB, stage) {
  return `请预测这场 2026 世界杯比赛：【${stage || '小组赛'}】${teamA} vs ${teamB}。严格按约束文档的 JSON 格式输出。`;
}

function normalize(pred, teamA, teamB) {
  const out = pred && typeof pred === 'object' ? pred : {};
  out.teamA = out.teamA && typeof out.teamA === 'object' ? out.teamA : {};
  out.teamB = out.teamB && typeof out.teamB === 'object' ? out.teamB : {};
  if (!out.teamA.name) out.teamA.name = teamA;
  if (!out.teamB.name) out.teamB.name = teamB;
  let a = Math.round(Number(out.teamA.winProb) || 0);
  let d = Math.round(Number(out.draw) || 0);
  let b = Math.round(Number(out.teamB.winProb) || 0);
  const sum = a + d + b;
  if (sum !== 100) {
    if (sum <= 0) { a = 40; d = 27; b = 33; }
    else { a = Math.round((a / sum) * 100); d = Math.round((d / sum) * 100); b = 100 - a - d; }
  }
  out.teamA.winProb = Math.min(85, a);
  out.teamB.winProb = Math.min(85, b);
  out.draw = 100 - out.teamA.winProb - out.teamB.winProb;
  if (!Array.isArray(out.keyFactors)) out.keyFactors = [];
  if (!Array.isArray(out.playersToWatch)) out.playersToWatch = [];
  out.confidence = ['高', '中', '低'].includes(out.confidence) ? out.confidence : '中';
  out.predictedScore = typeof out.predictedScore === 'string' ? out.predictedScore : '1-1';
  out.analysis = typeof out.analysis === 'string' ? out.analysis : '';
  return out;
}

// 调 DeepSeek 返回归一化预测卡片（失败抛错）
async function generatePrediction(teamA, teamB, stage) {
  const resp = await fetch(`${BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${API_KEY}` },
    body: JSON.stringify({
      model: MODEL, temperature: 0.7, response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: SKILL },
        { role: 'user', content: buildUserPrompt(teamA, teamB, stage) },
      ],
    }),
  });
  if (!resp.ok) {
    const detail = await resp.text().catch(() => '');
    throw new Error(`AI 接口返回 ${resp.status}（检查密钥/额度/模型名）${detail.slice(0, 120)}`);
  }
  const data = await resp.json();
  const content = data?.choices?.[0]?.message?.content ?? '';
  let pred = null;
  try { pred = JSON.parse(content); }
  catch { const m = content.match(/\{[\s\S]*\}/); if (m) { try { pred = JSON.parse(m[0]); } catch { /* ignore */ } } }
  if (!pred) throw new Error('AI 返回的不是合法 JSON');
  return normalize(pred, teamA, teamB);
}

function mockPrediction(teamA, teamB, stage) {
  let h = 0;
  for (const ch of teamA + '|' + teamB) h = (h * 31 + ch.codePointAt(0)) % 1000;
  const a = 34 + (h % 28), d = 20 + ((h >> 3) % 12), b = Math.max(5, 100 - a - d);
  return {
    mock: true,
    teamA: { name: teamA, winProb: a }, draw: d, teamB: { name: teamB, winProb: b },
    predictedScore: a >= b ? '2-1' : '1-2', confidence: '中',
    keyFactors: ['演示数据 · 未接 AI', `${stage || '小组赛'}对阵`, '配置密钥后为真实预测'],
    analysis: `这是一份演示结果：服务器尚未配置 DEEPSEEK_API_KEY，因此 ${teamA} 对阵 ${teamB} 的概率为占位数据。设置环境变量后将由 AI 依据 skill.md 真实推演。`,
    playersToWatch: [
      { team: teamA, player: '核心球员', reason: '演示占位' },
      { team: teamB, player: '核心球员', reason: '演示占位' },
    ],
  };
}

function finishedResponse(match, flip, teamA, teamB) {
  const real = flip ? flipScore(match.result) : match.result;
  const resp = { finished: true, teamA, teamB, real };
  const a = archiveGet(match.id);
  if (a && a.predictedScore) {
    const predicted = flip ? flipScore(a.predictedScore) : a.predictedScore;
    resp.predictedScore = predicted;
    resp.outcomeHit = outcome(predicted) === outcome(real);
    resp.exactHit = predicted === real;
    if (a.card) resp.full = a.card;
  }
  return resp;
}

async function handlePredict(req, res) {
  let body;
  try { body = await readBody(req); } catch (e) { return sendJSON(res, 400, { error: e.message }); }
  const teamA = (body.teamA || '').trim();
  const teamB = (body.teamB || '').trim();
  const stage = (body.stage || '小组赛').trim();
  if (!teamA || !teamB) return sendJSON(res, 400, { error: '请提供两支球队' });
  if (teamA === teamB) return sendJSON(res, 400, { error: '两支球队不能相同，换一个对手吧' });

  // 1) 已完赛 → 实际比分 + 存档，不再「马后炮」
  const hit = findMatch(teamA, teamB);
  if (hit && hit.m.result) return sendJSON(res, 200, finishedResponse(hit.m, hit.flip, teamA, teamB));

  // 2) 未配密钥 → 演示数据
  if (!API_KEY) return sendJSON(res, 200, mockPrediction(teamA, teamB, stage));

  // 3) 调 AI + 存档
  try {
    const card = await generatePrediction(teamA, teamB, stage);
    if (hit) {
      const scheduleScore = hit.flip ? flipScore(card.predictedScore) : card.predictedScore;
      archiveSet(hit.m.id, { predictedScore: scheduleScore, card, teamA, teamB, stage, ts: new Date().toISOString() });
    } else {
      archiveSet([teamA, teamB].sort().join('__'), { predictedScore: card.predictedScore, card, teamA, teamB, stage, ts: new Date().toISOString() });
    }
    return sendJSON(res, 200, card);
  } catch (e) {
    console.error('predict 异常', e.message);
    return sendJSON(res, 502, { error: e.message });
  }
}

async function handleFeedback(req, res) {
  let body;
  try { body = await readBody(req); } catch (e) { return sendJSON(res, 400, { error: e.message }); }
  const content = (body.content || '').toString().slice(0, 500).trim();
  const contact = (body.contact || '').toString().slice(0, 100).trim();
  if (!content) return sendJSON(res, 400, { error: '内容不能为空' });
  const line = JSON.stringify({ ts: new Date().toISOString(), content, contact }) + '\n';
  fs.appendFile(FEEDBACK_FILE, line, (err) => {
    if (err) { console.error('feedback 写入失败', err); return sendJSON(res, 500, { error: '保存失败，请稍后再试' }); }
    sendJSON(res, 200, { ok: true });
  });
}

// ===== 每日自动同步：拉赛程/比分 + 赛前自动预测 =====
let syncing = false;

async function prePredictUpcoming() {
  if (!API_KEY) return;
  const now = Date.now();
  const horizon = now + PREDICT_LOOKAHEAD_HOURS * 3600 * 1000;
  const todo = SCHEDULE.filter((m) => {
    if (m.result || archiveGet(m.id)) return false;
    const t = Date.parse(m.kickoff);
    return Number.isFinite(t) && t >= now - 3 * 3600 * 1000 && t <= horizon;
  });
  if (!todo.length) return;
  const batch = todo.slice(0, SYNC_MAX_PREDICTS);
  const tail = todo.length - batch.length;
  console.log(`[sync] 赛前自动预测 ${batch.length} 场${tail > 0 ? `（截断，剩 ${tail} 场下轮再跑）` : ''}`);
  for (const m of batch) {
    try {
      const card = await generatePrediction(m.a, m.b, m.stage || '小组赛');
      archiveSet(m.id, { predictedScore: card.predictedScore, card, teamA: m.a, teamB: m.b, stage: m.stage || '小组赛', ts: new Date().toISOString(), auto: true });
      console.log(`[sync]   ✓ ${m.a} vs ${m.b} → ${card.predictedScore}`);
    } catch (e) { console.error(`[sync]   ✗ ${m.a} vs ${m.b}: ${e.message}`); }
  }
}

async function runDailySync() {
  if (!FOOTBALL_TOKEN || syncing) return;
  syncing = true;
  try {
    const apiMatches = await fetchWorldCupMatches(FOOTBALL_TOKEN);
    const { matches, unmapped, finished } = mapMatches(apiMatches);
    if (!matches.length) { console.warn('[sync] 映射后 0 场，保留原 schedule'); return; }
    writeSchedule(matches);
    reloadSchedule();
    console.log(`[sync] 同步完成：${matches.length} 场（已完赛 ${finished}）`);
    if (unmapped.length) console.warn(`[sync] ${unmapped.length} 场队名未映射（已跳过）：`, [...new Set(unmapped)].slice(0, 10));
    await prePredictUpcoming();
  } catch (e) {
    console.error('[sync] 失败，保留原 schedule：', e.message);
  } finally { syncing = false; }
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const { pathname } = url;
  if (req.method === 'POST' && pathname === '/api/predict') return void handlePredict(req, res);
  if (req.method === 'POST' && pathname === '/api/feedback') return void handleFeedback(req, res);
  if (req.method === 'GET' && pathname === '/api/fixtures') return void handleFixtures(res);
  if (req.method === 'GET' && pathname === '/api/stats') return void handleStats(res);
  if (req.method === 'GET') return void serveStatic(res, pathname);
  res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Method Not Allowed');
});

// CLI：单次同步后退出（用于拿 token 验证映射）
if (process.argv.includes('--sync-once')) {
  if (!FOOTBALL_TOKEN) { console.error('未配置 FOOTBALL_DATA_TOKEN，无法同步'); process.exit(1); }
  runDailySync().then(() => { console.log('[sync] --sync-once 完成'); process.exit(0); }).catch((e) => { console.error(e); process.exit(1); });
} else {
  server.listen(PORT, () => {
    console.log(`\n⚽ 绿茵神算 running →  http://localhost:${PORT}`);
    console.log(`   赛程 ${SCHEDULE.length} 场 · 已完赛 ${SCHEDULE.filter((m) => m.result).length} 场 · 预测存档 ${archiveCount()} 条`);
    console.log(API_KEY ? `   AI: DeepSeek 已接入（model=${MODEL}）` : '   AI: 未配置 DEEPSEEK_API_KEY —— 未完赛场次返回【演示数据】');
    if (FOOTBALL_TOKEN) {
      console.log(`   自动同步：每 ${SYNC_INTERVAL_HOURS}h 拉取 football-data.org（赛前预测前瞻 ${PREDICT_LOOKAHEAD_HOURS}h）`);
      setTimeout(runDailySync, 3000);
      setInterval(runDailySync, SYNC_INTERVAL_HOURS * 3600 * 1000);
    } else {
      console.log('   自动同步：未配置 FOOTBALL_DATA_TOKEN —— 使用静态 data/schedule.json');
    }
  });
}
