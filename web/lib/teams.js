// 48 队：英文/别名 → 中文队名，以及稳定的 match id 方案。
// football-data.org 返回英文队名（Mexico / Korea Republic / Côte d'Ivoire …），
// 站内统一用中文，故需要这张映射表。match id 用「两队 ISO 码排序后拼接」，
// 与开球主客顺序无关，保证同一场比赛在「手动 schedule / 自动同步 / 预测存档」里 id 一致。

// [中文, ISO2, [英文别名…]]
const TEAMS = [
  ['墨西哥', 'mx', ['Mexico']],
  ['南非', 'za', ['South Africa']],
  ['韩国', 'kr', ['Korea Republic', 'South Korea', 'Republic of Korea']],
  ['捷克', 'cz', ['Czechia', 'Czech Republic']],
  ['加拿大', 'ca', ['Canada']],
  ['波黑', 'ba', ['Bosnia and Herzegovina', 'Bosnia-Herzegovina', 'Bosnia']],
  ['卡塔尔', 'qa', ['Qatar']],
  ['瑞士', 'ch', ['Switzerland']],
  ['巴西', 'br', ['Brazil']],
  ['摩洛哥', 'ma', ['Morocco']],
  ['海地', 'ht', ['Haiti']],
  ['苏格兰', 'gb-sct', ['Scotland']],
  ['美国', 'us', ['United States', 'USA', 'United States of America']],
  ['巴拉圭', 'py', ['Paraguay']],
  ['澳大利亚', 'au', ['Australia']],
  ['土耳其', 'tr', ['Türkiye', 'Turkey', 'Turkiye']],
  ['德国', 'de', ['Germany']],
  ['库拉索', 'cw', ['Curaçao', 'Curacao']],
  ['科特迪瓦', 'ci', ["Côte d'Ivoire", 'Ivory Coast', 'Cote d Ivoire']],
  ['厄瓜多尔', 'ec', ['Ecuador']],
  ['荷兰', 'nl', ['Netherlands', 'Holland']],
  ['日本', 'jp', ['Japan']],
  ['瑞典', 'se', ['Sweden']],
  ['突尼斯', 'tn', ['Tunisia']],
  ['比利时', 'be', ['Belgium']],
  ['埃及', 'eg', ['Egypt']],
  ['伊朗', 'ir', ['Iran', 'IR Iran', 'Islamic Republic of Iran']],
  ['新西兰', 'nz', ['New Zealand']],
  ['西班牙', 'es', ['Spain']],
  ['佛得角', 'cv', ['Cape Verde', 'Cabo Verde', 'Cape Verde Islands']],
  ['沙特', 'sa', ['Saudi Arabia']],
  ['乌拉圭', 'uy', ['Uruguay']],
  ['法国', 'fr', ['France']],
  ['塞内加尔', 'sn', ['Senegal']],
  ['伊拉克', 'iq', ['Iraq']],
  ['挪威', 'no', ['Norway']],
  ['阿根廷', 'ar', ['Argentina']],
  ['阿尔及利亚', 'dz', ['Algeria']],
  ['奥地利', 'at', ['Austria']],
  ['约旦', 'jo', ['Jordan']],
  ['葡萄牙', 'pt', ['Portugal']],
  ['刚果金', 'cd', ['DR Congo', 'Congo DR', 'Democratic Republic of Congo', 'Democratic Republic of the Congo', 'Congo (DR)']],
  ['乌兹别克斯坦', 'uz', ['Uzbekistan']],
  ['哥伦比亚', 'co', ['Colombia']],
  ['英格兰', 'gb-eng', ['England']],
  ['克罗地亚', 'hr', ['Croatia']],
  ['加纳', 'gh', ['Ghana']],
  ['巴拿马', 'pa', ['Panama']],
];

// 归一化：去重音、转小写、去掉非字母数字 → 让 "Côte d'Ivoire" / "Ivory Coast" / "cote d ivoire" 都能命中
function norm(s) {
  return String(s || '')
    .normalize('NFD').replace(/\p{Diacritic}/gu, '')
    .toLowerCase().replace(/[^a-z0-9]/g, '');
}

const ZH_BY_NORM = new Map();
const ISO_BY_ZH = new Map();
for (const [zh, iso, aliases] of TEAMS) {
  ISO_BY_ZH.set(zh, iso);
  ZH_BY_NORM.set(norm(zh), zh);
  for (const a of aliases) ZH_BY_NORM.set(norm(a), zh);
}

// 英文队名（或任意别名）→ 中文；命中不了返回 null（调用方记录告警）
function zhFromName(name) {
  return ZH_BY_NORM.get(norm(name)) || null;
}

function iso(zh) { return ISO_BY_ZH.get(zh) || norm(zh) || 'xx'; }

// 与主客顺序无关的稳定 match id
function matchId(zhA, zhB) {
  return [iso(zhA), iso(zhB)].sort().join('-');
}

module.exports = { zhFromName, iso, matchId, norm };
