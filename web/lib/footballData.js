// football-data.org v4 → 站内 schedule 结构 的拉取与归一化。
// 免费档含世界杯（竞赛代码 WC），鉴权用请求头 X-Auth-Token，限频 10 次/分钟。
// 免费档比分有延迟（非实时），适合每日回填。

const { zhFromName, matchId } = require('./teams');

const STAGE = {
  GROUP_STAGE: '小组赛',
  LAST_32: '32强',
  LAST_16: '16强',
  QUARTER_FINALS: '8强',
  SEMI_FINALS: '半决赛',
  THIRD_PLACE: '三四名',
  FINAL: '决赛',
};

const WC_MATCHES_URL = 'https://api.football-data.org/v4/competitions/WC/matches';

async function fetchWorldCupMatches(token, { url = WC_MATCHES_URL } = {}) {
  const r = await fetch(url, { headers: { 'X-Auth-Token': token } });
  if (!r.ok) {
    const body = await r.text().catch(() => '');
    throw new Error(`football-data ${r.status}: ${body.slice(0, 200)}`);
  }
  const j = await r.json();
  if (!Array.isArray(j.matches)) throw new Error('football-data 响应缺少 matches 数组');
  return j.matches;
}

// 把一个 API match 转成站内结构；无法映射的队名返回 {skip:true, reason}
function mapOne(m) {
  const homeName = m?.homeTeam?.name;
  const awayName = m?.awayTeam?.name;
  const a = zhFromName(homeName);
  const b = zhFromName(awayName);
  if (!a || !b) {
    const miss = [!a && homeName, !b && awayName].filter(Boolean).join(', ');
    return { skip: true, reason: `队名未映射: ${miss}` };
  }
  const out = {
    id: matchId(a, b),
    a, b,
    kickoff: m.utcDate, // UTC ISO，展示层统一转北京时间
    stage: STAGE[m.stage] || '小组赛',
  };
  if (typeof m.group === 'string' && m.group.startsWith('GROUP_')) out.group = m.group.slice(6);
  const ft = m?.score?.fullTime;
  const finished = m.status === 'FINISHED' && ft && Number.isFinite(ft.home) && Number.isFinite(ft.away);
  if (finished) out.result = `${ft.home}-${ft.away}`; // 按 home-away（即 a-b）顺序
  return { skip: false, match: out };
}

// apiMatches → { matches, unmapped, finished }
function mapMatches(apiMatches) {
  const matches = [];
  const unmapped = [];
  for (const m of apiMatches) {
    const r = mapOne(m);
    if (r.skip) { unmapped.push(r.reason); continue; }
    matches.push(r.match);
  }
  // 去重（同 id 保留有比分的一条）
  const byId = new Map();
  for (const m of matches) {
    const prev = byId.get(m.id);
    if (!prev || (!prev.result && m.result)) byId.set(m.id, m);
  }
  const deduped = [...byId.values()].sort((x, y) => Date.parse(x.kickoff) - Date.parse(y.kickoff));
  return { matches: deduped, unmapped, finished: deduped.filter((m) => m.result).length };
}

module.exports = { fetchWorldCupMatches, mapMatches, STAGE, WC_MATCHES_URL };
