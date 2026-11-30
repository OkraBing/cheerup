// 和界面无关的部分：语言、配置、代码规则、行情解析、市场时段。
// 都是照 Mac 版 main.swift 搬过来的，函数名尽量保持一致，方便两边对照。
'use strict';

// ───────── 语言 ─────────

let lang = 'zh';
/** 所有界面上的字都经过 T(中文, English) 取 */
function T(zh, en) { return lang === 'en' ? en : zh; }
function systemLang() { return (navigator.language || 'zh').toLowerCase().startsWith('zh') ? 'zh' : 'en'; }

// ───────── 配置 ─────────

const maxStocks = 50;
const pomColors = ['auto', 'red', 'green', 'yellow', 'blue', 'white'];

function defaultConfig() {
  return {
    stocks: ['sh000001', '600519', '00700', 'AAPL', 'NVDA', 'hf_XAU'],
    aliases: {},
    refreshSeconds: 3,
    opacity: 0.95,
    hoverOpacity: 0.95,
    fontSize: 11,
    color: true,
    theme: 'dark',            // dark / light / none
    label: 'name',            // name / code
    menuBarIcon: true,
    hideFromScreenShare: false,
    detailAutoCloseSeconds: 5,
    maxVisibleRows: 8,
    upColor: 'red',           // A 股、港股页：涨用什么颜色
    usGreenUp: true,          // 美股页按当地习惯绿涨红跌
    miniStyle: 'cheer',       // 收起后的样子：cheer 拉拉队 / face 笑脸
    language: '',             // zh / en；空着表示还没选，先跟系统
    tabOrder: ['a', 'hk', 'us'],
    uiSize: 'm',              // s / m / l / xl
    mascotSize: 'm',          // s / m / l
    restSchedule: 'auto',     // auto / a / hk / us / never
    pomColor: 'auto',
  };
}

/** 把配置文件的内容读成配置。格式有误返回 null（调用方保留上一份可用的配置） */
function decodeConfig(text) {
  let o;
  try { o = JSON.parse(text); } catch (e) { return null; }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const d = defaultConfig(), c = {};
  const types = { stocks: 'array', aliases: 'object', tabOrder: 'array' };
  for (const k of Object.keys(d)) {
    if (!(k in o) || o[k] === null) { c[k] = d[k]; continue; }
    const want = types[k] || typeof d[k], v = o[k];
    const ok = want === 'array' ? Array.isArray(v) && v.every((x) => typeof x === 'string')
      : want === 'object' ? v && typeof v === 'object' && !Array.isArray(v) && Object.values(v).every((x) => typeof x === 'string')
      : typeof v === want;
    if (!ok) {
      if (k === 'tabOrder') { c[k] = d[k]; continue; }     // Mac 版里 tabOrder 写错了就用默认，其余写错算整个文件有误
      return null;
    }
    c[k] = v;
  }
  return sanitized(c);
}

/** 把写错范围的数值拉回安全区间，避免出现「透明度 0 找不到窗口」这类自己把自己锁在外面的情况 */
function sanitized(cfg) {
  const c = { ...cfg };
  const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
  const seen = new Set();
  c.stocks = cfg.stocks.map((s) => s.trim()).filter((s) => {
    if (!s) return false;
    const k = isValidCode(s) ? apiSymbol(s) : s;
    if (seen.has(k)) return false;
    seen.add(k); return true;
  });
  c.opacity = clamp(cfg.opacity, 0.08, 1);
  c.hoverOpacity = clamp(cfg.hoverOpacity, Math.max(c.opacity, 0.3), 1);
  c.fontSize = clamp(cfg.fontSize, 8, 22);
  c.refreshSeconds = Math.max(cfg.refreshSeconds, 2);
  c.detailAutoCloseSeconds = Math.max(cfg.detailAutoCloseSeconds, 0);
  c.maxVisibleRows = clamp(Math.trunc(cfg.maxVisibleRows), 3, 20);
  if (!['dark', 'light', 'none'].includes(c.theme)) c.theme = 'dark';
  if (!['name', 'code'].includes(c.label)) c.label = 'name';
  if (!['red', 'green'].includes(c.upColor)) c.upColor = 'red';
  if (!['cheer', 'face'].includes(c.miniStyle)) c.miniStyle = 'cheer';
  if (!['zh', 'en'].includes(c.language)) c.language = '';
  if (!['s', 'm', 'l'].includes(c.mascotSize)) c.mascotSize = 'm';
  if (!['s', 'm', 'l', 'xl'].includes(c.uiSize)) c.uiSize = 'm';
  const order = [];
  for (const id of [...cfg.tabOrder, 'a', 'hk', 'us']) if (['a', 'hk', 'us'].includes(id) && !order.includes(id)) order.push(id);
  c.tabOrder = order;
  if (!pomColors.includes(c.pomColor)) c.pomColor = 'auto';
  if (!['auto', 'a', 'hk', 'us', 'never'].includes(c.restSchedule)) c.restSchedule = 'auto';
  return c;
}

/** 写回配置文件：键按字母排序，两格缩进（和 Mac 版写出来的一样整齐） */
function encodeConfig(obj) {
  const sort = (v) => Array.isArray(v) ? v.map(sort)
    : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])])) : v;
  return JSON.stringify(sort(obj), null, 2) + '\n';
}

// ───────── 代码规则 ─────────

/** 代码只能是字母、数字、点、下划线；中文名或带空格的写法接口不认，还会让整条请求失败 */
function isValidCode(raw) { return /^[A-Za-z0-9._]{1,16}$/.test(raw); }

/** 把用户写的代码转成接口用的代码：600519 → sh600519，00700 → r_hk00700，AAPL → usAAPL */
function apiSymbol(raw) {
  const s = raw.trim();
  const allDigits = (t) => /^[0-9]+$/.test(t);
  if (s.toLowerCase().startsWith('hf_') && s.length > 3) return 'hf_' + s.slice(3).toUpperCase();
  for (const p of ['sh', 'sz', 'bj']) if (s.startsWith(p) && s.length === 8 && allDigits(s.slice(2))) return s;
  if (s.startsWith('hk')) {
    const rest = s.slice(2);
    if (allDigits(rest)) return 'r_hk' + rest.padStart(5, '0');
    return 'r_hk' + rest.toUpperCase();
  }
  if (s.startsWith('us') && s.length > 2) return 'us' + s.slice(2).toUpperCase();
  if (allDigits(s)) {
    if (s.length === 6) {
      if (s.startsWith('92') || s.startsWith('4') || s.startsWith('8')) return 'bj' + s;
      if (s.startsWith('6') || s.startsWith('9') || s.startsWith('5')) return 'sh' + s;
      return 'sz' + s;
    }
    if (s.length <= 5) return 'r_hk' + s.padStart(5, '0');
  }
  return 'us' + s.toUpperCase();
}

// ───────── 市场 ─────────

const Market = {
  of(key, type = '') {
    if (key.startsWith('hf_')) return 'cmdty';
    if (key.startsWith('r_hk') || key.startsWith('hk')) return 'hk';
    if (key.startsWith('sh') || key.startsWith('sz') || key.startsWith('bj')) return type.includes('ZS') ? 'aIndex' : 'aStock';
    return 'us';
  },
  zone(m) { return m === 'us' ? 'America/New_York' : (m === 'hk' ? 'Asia/Hong_Kong' : 'Asia/Shanghai'); },
  /** 现在这个市场处在什么状态。stamp 是最新一笔行情的时间：日程上该交易却很久没有新行情，说明是节假日休市 */
  status(m, now = Date.now(), stamp = null) {
    const { weekday, minutes: t } = zoneClock(now, Market.zone(m));
    const closedDay = [T('休市', 'Closed'), false], pre = [T('未开盘', 'Opens later'), false], auction = [T('集合竞价', 'Auction'), true];
    const open = [T('交易中', 'Open'), true], lunch = [T('午休', 'Lunch break'), false], closed = [T('已收盘', 'Closed'), false];
    if (weekday === 0 || weekday === 6) return closedDay;
    let r;
    switch (m) {
      case 'aStock': case 'aIndex':
        r = t < 555 ? pre : t < 570 ? auction : t <= 690 ? open : t < 780 ? lunch : t <= 900 ? open : closed; break;
      case 'hk':
        r = t < 540 ? pre : t < 570 ? auction : t <= 720 ? open : t < 780 ? lunch : t <= 960 ? open : t < 970 ? auction : closed; break;
      case 'cmdty':
        r = open; break;
      default:
        r = t < 240 ? closed : t < 570 ? [T('盘前', 'Pre-market'), false] : t <= 960 ? open : t < 1200 ? [T('盘后', 'After hours'), false] : closed;
    }
    if (r[1] && stamp && now - stamp > 1800e3) return closedDay;
    return r;
  },
};

const zoneFormatters = {};
function zoneParts(ms, zone) {
  const f = zoneFormatters[zone] || (zoneFormatters[zone] = new Intl.DateTimeFormat('en-US', {
    timeZone: zone, hourCycle: 'h23', weekday: 'short', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
  }));
  const o = {};
  for (const p of f.formatToParts(new Date(ms))) o[p.type] = p.value;
  return o;
}
/** 某个时区里现在是星期几（0 = 周日）、几点几分（当天的分钟数） */
function zoneClock(ms, zone) {
  const o = zoneParts(ms, zone);
  return { weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(o.weekday), minutes: (+o.hour) * 60 + (+o.minute) };
}
/** 某个时区里的「年月日时分秒」是哪一刻 */
function zoneTime(y, mo, d, h, mi, s, zone) {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  const o = zoneParts(guess, zone);
  const asUTC = Date.UTC(+o.year, +o.month - 1, +o.day, +o.hour, +o.minute, +o.second);
  return guess - (asUTC - guess);
}
/** 三个市场的时间写法各不相同：20261125104627 / 2026/11/25 10:46:25 / 2026-11-25 10:46:25 */
function parseStamp(text, zone) {
  const m = /^(\d{4})[-/]?(\d{2})[-/]?(\d{2})[ ]?(\d{2}):?(\d{2}):?(\d{2})$/.exec(text.trim());
  return m ? zoneTime(+m[1], +m[2], +m[3], +m[4], +m[5], +m[6], zone) : null;
}

// ───────── 行情 ─────────

function makeQuote(o) {
  const q = Object.assign({ unit: '', f: [], stamp: null, time: '' }, o);
  q.live = q.price > 0;                                    // 集合竞价前、停牌时接口给的现价是 0，不能当成跌了 100%
  q.change = q.live ? q.price - q.prevClose : 0;
  q.pct = q.live && q.prevClose > 0 ? (q.price - q.prevClose) / q.prevClose * 100 : 0;
  q.dir = q.pct > 0.0001 ? 1 : (q.pct < -0.0001 ? -1 : 0);
  return q;
}

function num(s) { const v = Number(s); return s === '' || s == null || Number.isNaN(v) ? null : v; }

function parseQuotes(text) {
  const out = {};
  for (const line of text.split(';')) {
    const eq = line.indexOf('='), v = line.indexOf('v_');
    if (eq < 0 || v < 0 || v > eq) continue;
    const key = line.slice(v + 2, eq);
    const body = line.slice(eq + 1).replace(/^[\s"]+|[\s"]+$/g, '');
    if (key === 'whUSDCNY') {             // 美元兑人民币的汇率：只用来把国际金价折成元/克
      const c = body.split('~'), r = num(c[3]);
      if (c.length > 3 && r > 1) out[key] = makeQuote({ name: 'USDCNY', code: 'USDCNY', price: r, prevClose: r, open: r, high: r, low: r });
      continue;
    }
    if (key.startsWith('hf_')) {
      // 国际商品：现价, 涨跌幅, 买价, 卖价, 最高, 最低, 时间, 昨结, 开盘, …, 日期, 名称（时间是北京时间）
      const c = body.split(',');
      const price = num(c[0]), prev = num(c[7]);
      if (c.length <= 13 || price == null || prev == null) continue;
      const q = makeQuote({
        name: c[13].split('（')[0], code: key.slice(3), price, prevClose: prev,
        open: num(c[8]) || 0, high: num(c[4]) || 0, low: num(c[5]) || 0, time: c[6].slice(0, 5),
        stamp: parseStamp(c[12] + ' ' + c[6], 'Asia/Shanghai'),
      });
      q.unit = key === 'hf_CL' ? T('美元/桶', 'USD/bbl') : (['hf_XAU', 'hf_GC', 'hf_XAG', 'hf_SI'].includes(key) ? T('美元/盎司', 'USD/oz') : T('美元', 'USD'));
      out[key] = q;
      continue;
    }
    const f = body.split('~');
    const price = num(f[3]), prev = num(f[4]);
    if (f.length <= 34 || price == null || prev == null) continue;
    let time = f[30];
    if (time.length === 14 && !time.includes(':')) time = time.slice(8, 10) + ':' + time.slice(10, 12);
    else if (time.includes(' ')) time = time.slice(time.indexOf(' ') + 1, time.indexOf(' ') + 6);
    out[key] = makeQuote({
      name: f[1], code: f[2], price, prevClose: prev, open: num(f[5]) || 0, high: num(f[33]) || 0, low: num(f[34]) || 0,
      time, stamp: parseStamp(f[30], Market.zone(Market.of(key))), f,
    });
  }
  return out;
}

function fmt(v) { return v.toFixed(Math.abs(v) < 1 ? 3 : 2); }
/** 价格类字段：0 表示没有数据，显示成「—」 */
function fmtP(v) { return v > 0 ? fmt(v) : '—'; }
function fmtSigned(v, digits) { return (v >= 0 ? '+' : '') + v.toFixed(digits); }

/** 黄金 ETF、白银基金、原油基金这类产品，背后跟的是哪个国际价格 */
function referencePrice(name) {
  const n = name.toLowerCase();
  if (n.includes('黄金') || n.includes('上海金') || n.includes('金etf') || n.includes('gold')) return { code: 'hf_XAU', zh: '金价', en: 'Gold' };
  if (n.includes('白银') || n.includes('silver')) return { code: 'hf_XAG', zh: '银价', en: 'Silver' };
  if (n.includes('原油') || n.includes('石油') || n.includes('crude') || n.includes(' oil')) return { code: 'hf_CL', zh: '油价', en: 'Oil' };
  return null;
}

/** 某只股票属于哪一页：a / hk / us。写错的代码归到 A 股页，方便看到并改掉；金价这类商品放在 A 股页 */
function tabOf(raw) {
  if (!isValidCode(raw)) return 'a';
  const m = Market.of(apiSymbol(raw));
  return m === 'hk' ? 'hk' : m === 'us' ? 'us' : 'a';
}
function tabNames() { return { a: T('A股', 'CN'), hk: T('港股', 'HK'), us: T('美股', 'US') }; }


// ───────── 分时走势 ─────────

/** 东方财富的证券编号：沪市 1.xxxxxx，深市 / 北交所 0.xxxxxx，港股 116.xxxxx，美股按交易所 105 / 106 / 107 */
function eastmoneySecid(key, market, code) {
  switch (market) {
    case 'cmdty': return null;
    case 'aStock': case 'aIndex': return (key.startsWith('sh') ? '1.' : '0.') + key.slice(2);
    case 'hk': { const c = key.slice(4); return /^[0-9]+$/.test(c) ? '116.' + c : null; }
    default: {
      const parts = code.split('.');
      if (parts.length !== 2 || !parts[0]) return null;
      const ex = { OQ: '105', N: '106', AM: '107', A: '107' }[parts[1]];
      return ex ? ex + '.' + parts[0] : null;
    }
  }
}

/** 解析东方财富分时：每行「2026-11-25 09:30,价格,这一分钟的量,这一分钟的额,均价」 */
function parseEastmoneyMinutes(text) {
  const m = { prices: [], vols: [], times: [], avg: [] };
  let root; try { root = JSON.parse(text); } catch (e) { return m; }
  const lines = root && root.data && root.data.trends;
  if (!Array.isArray(lines)) return m;
  let avgOK = true;
  for (const l of lines) {
    const p = String(l).split(',');
    const price = num(p[1]);
    if (p.length < 3 || !(price > 0) || p[0].length < 16) continue;
    m.prices.push(price); m.vols.push(Math.max(0, num(p[2]) || 0));
    m.times.push(p[0].slice(-5).replace(':', ''));
    const a = num(p[4]);
    if (avgOK && p.length > 4 && a > 0 && Math.abs(a / price - 1) < 0.2) m.avg.push(a); else avgOK = false;
  }
  if (!avgOK || m.avg.length !== m.prices.length) m.avg = [];
  return m;
}

/** 解析腾讯分时。每行是「时间 价格 累计成交量 [累计成交额]」；美股没有成交额，所以没有均价线 */
function parseMinutes(text, code, market) {
  const m = { prices: [], vols: [], times: [], avg: [] };
  let root; try { root = JSON.parse(text); } catch (e) { return m; }
  const d = root && root.data && root.data[code];
  const lines = d && d.data && d.data.data;
  if (!Array.isArray(lines)) return m;
  const unit = market === 'aStock' ? 100 : 1;       // A 股成交量单位是手（100 股），港股是股
  let lastCum = 0, avgOK = market === 'aStock' || market === 'hk';
  for (const l of lines) {
    const p = String(l).split(' ').filter((x) => x !== '');
    const price = num(p[1]);
    if (p.length <= 2 || !(price > 0)) continue;
    const cum = num(p[2]) ?? lastCum;
    m.prices.push(price); m.vols.push(Math.max(0, cum - lastCum)); m.times.push(p[0]);
    lastCum = cum;
    const amt = num(p[3]);
    if (avgOK && p.length > 3 && amt != null && cum > 0) {
      const a = amt / (cum * unit);
      if (Math.abs(a / price - 1) < 0.2) m.avg.push(a); else avgOK = false;     // 算出来离谱（比如指数）就不画均价线
    } else avgOK = false;
  }
  if (!avgOK || m.avg.length !== m.prices.length) m.avg = [];
  return m;
}

/** 三个市场的常规交易时段（当地时间的分钟数，含首尾） */
function marketSessions(m) {
  switch (m) {
    case 'aStock': case 'aIndex': return [[570, 690], [780, 900]];
    case 'hk': return [[570, 720], [780, 960]];
    case 'us': return [[570, 960]];
    default: return [[0, 1439]];
  }
}
function marketCurrency(m) { return m === 'hk' ? T('港元', 'HKD') : (m === 'us' || m === 'cmdty' ? T('美元', 'USD') : ''); }

/** 鼠标指到哪个指标，标题行就显示它的一句解释 */
function gloss(id) {
  switch (id) {
    case 'open': return T('今天的开盘价', "Today's opening price");
    case 'prev': return T('昨天的收盘价，涨跌幅按它算', "Yesterday's close. Change is measured from it");
    case 'amount': return T('今天成交的总金额', 'Total value traded today');
    case 'turnover': return T('今天成交的股数占流通股的比例', 'Share of the float traded today');
    case '#range': return T('横线是今天最低到最高，色块是开盘到现价', "Line: today's low to high. Block: open to now");
    case '#flow': return T('主动买入和主动卖出各占多少', 'Buyer-initiated vs seller-initiated volume');
    default: return null;
  }
}

// ───────── 搜索 ─────────

/** 把敲进搜索框的东西整理成接口能认的关键词。返回 null 表示没有可搜的内容 */
function cleanQuery(raw) {
  // 全角转半角
  let t = raw.replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/　/g, ' ').trim();
  t = Array.from(t).filter((c) => /[\p{L}\p{N}]/u.test(c) || c === '.' || c === ' ' || c === '*').join('');
  const hasCJK = Array.from(t).some((c) => c.codePointAt(0) >= 0x2E80);
  t = hasCJK ? t.replace(/ /g, '') : t.split(' ').filter(Boolean).join(' ');
  t = Array.from(t).slice(0, 24).join('');
  if (!t) return null;
  const lower = t.toLowerCase();
  for (const m of ['sh', 'sz', 'bj', 'hk']) {
    if (!lower.startsWith(m)) continue;
    const rest = t.slice(2);
    const digits = rest !== '' && /^[0-9]+$/.test(rest);
    if (digits || (m === 'hk' && rest.length >= 2 && rest === rest.toUpperCase() && /^[A-Za-z]+$/.test(rest))) return { q: rest, market: m };
  }
  if (t.startsWith('us') && t.length > 2) {          // 只认「us」小写 + 后面全大写（usAAPL、us.IXIC）
    const rest = t.slice(2);
    if (rest === rest.toUpperCase() && /[A-Za-z]/.test(rest)) return { q: rest.startsWith('.') ? rest.slice(1) : rest, market: 'us' };
  }
  return { q: t, market: null };
}

/** 解析搜索接口：v_hint="sh~600519~贵州茅台~gzmt~GP-A^hk~00700~…"，只留能看行情的，按和关键词的贴近程度排序 */
function parseSearch(text, query = '', market = null) {
  const a = text.indexOf('"'), b = text.lastIndexOf('"');
  if (a < 0 || b <= a) return [];
  const out = [];
  const marketName = { sh: T('沪', 'SH'), sz: T('深', 'SZ'), bj: T('北', 'BJ'), hk: T('港股', 'HK'), us: T('美股', 'US') };
  const q = query.toLowerCase();
  text.slice(a + 1, b).split('^').forEach((item, n) => {
    const f = item.split('~');
    const mk = marketName[f[0]];
    if (f.length < 3 || !mk) return;
    if (market && market !== f[0]) return;
    const type = f.length > 4 ? f[4] : '';
    if (type === 'QZ') return;                            // 权证 / 牛熊证
    let name = f[2];
    try { name = JSON.parse('"' + f[2].replace(/"/g, '') + '"'); } catch (e) { /* 留原样 */ }
    if (f[0] === 'hk' && f[1].length === 5 && f[1].startsWith('8') && name.toLowerCase().endsWith('r')) return;     // 港股人民币柜台
    if (name === name.toLowerCase() && /[A-Za-z]/.test(name)) {
      name = /^[\x00-\x7f]+$/.test(name) ? name.replace(/\b[a-z]/g, (c) => c.toUpperCase()) : name.toUpperCase();
    }
    let code, short;
    switch (f[0]) {
      case 'hk': code = 'hk' + f[1]; short = f[1].toUpperCase(); break;
      case 'us': {
        const parts = f[1].split('.');
        if (parts.length > 1) parts.pop();               // 去掉交易所后缀：aapl.oq → AAPL
        short = parts.join('.').toUpperCase();
        if (type === 'ZS') short = '.' + short;
        code = 'us' + short; break;
      }
      default: code = apiSymbol(f[1]) === f[0] + f[1] ? f[1] : f[0] + f[1]; short = f[1];
    }
    if (!isValidCode(code)) return;
    const tag = type === 'ZS' ? T('指数', 'Index') : (type.includes('ETF') ? 'ETF' : (type.includes('LOF') ? 'LOF' : mk));
    let score = n * 2;
    const lname = name.toLowerCase();
    if (q) {
      const noLead = (x) => x.replace(/^0+/, '');
      const digits = /^[0-9]+$/.test(q);
      if (short.toLowerCase() === q || f[1].toLowerCase() === q || (digits && f[0] === 'hk' && noLead(short) === noLead(q))) score -= 100;
      const otc = f[0] === 'us' && f[1].endsWith('.ps');
      if (lname === q && !otc) score -= 90; else if (lname.startsWith(q)) score -= 10;
      if (type === 'ZS' && lname !== q) score += 3;
    }
    if (type.includes('ETF') || type.includes('LOF') || type === 'FJ') score += 14;
    if (f[0] === 'us' && f[1].endsWith('.ps')) score += 30;
    if (['做多', '做空', '倍', '期权', 'etf', 'c/wts', 'unit', 'warrant'].some((w) => lname.includes(w))) score += 24;
    out.push({ hit: { code, name, shortCode: short, market: mk, tag }, score });
  });
  const seen = new Set();
  return out.sort((x, y) => x.score - y.score).map((x) => x.hit).filter((h) => { const k = apiSymbol(h.code); if (seen.has(k)) return false; seen.add(k); return true; });
}

/** 常用的大盘指数。搜索接口对「恒生」「纳指」这类口头叫法经常搜不到指数本身，这里直接认 */
const commonIndexes = [
  [['上证', '沪指', '大盘', 'sse', 'shanghai'], 'sh000001', '上证指数', 'SSE Composite', '000001'],
  [['深证', '深成', 'szse', 'shenzhen'], 'sz399001', '深证成指', 'SZSE Component', '399001'],
  [['创业板', 'chinext'], 'sz399006', '创业板指', 'ChiNext', '399006'],
  [['科创', 'star50', 'star 50'], 'sh000688', '科创50', 'STAR 50', '000688'],
  [['沪深300', 'csi300', 'csi 300'], 'sh000300', '沪深300', 'CSI 300', '000300'],
  [['恒生', '恒指', 'hang seng', 'hangseng', 'hsi'], 'hkHSI', '恒生指数', 'Hang Seng', 'HSI'],
  [['恒生科技', '恒科', 'hstech', 'hang seng tech'], 'hkHSTECH', '恒生科技指数', 'Hang Seng Tech', 'HSTECH'],
  [['纳斯达克', '纳指', 'nasdaq', 'ixic'], 'us.IXIC', '纳斯达克', 'Nasdaq Composite', '.IXIC'],
  [['道琼斯', '道指', 'dow', 'dji'], 'us.DJI', '道琼斯', 'Dow Jones', '.DJI'],
  [['标普', 's&p', 'sp500', 'sp 500', 'spx', 'inx'], 'us.INX', '标普500', 'S&P 500', '.INX'],
];
/** 黄金、白银、原油这类商品。搜索接口搜不到它们，这里直接认常见的叫法 */
const commonCommodities = [
  [['黄金', '金价', '伦敦金', '现货黄金', '国际金价', 'gold', 'xau'], 'hf_XAU', '伦敦金', 'Gold (spot)', 'XAU'],
  [['黄金', '金价', '纽约黄金', 'comex', '黄金期货', 'gold', 'gc'], 'hf_GC', '纽约黄金', 'Gold futures', 'GC'],
  [['白银', '银价', '伦敦银', '现货白银', 'silver', 'xag'], 'hf_XAG', '伦敦银', 'Silver (spot)', 'XAG'],
  [['原油', '油价', '纽约原油', 'wti', 'oil', 'crude'], 'hf_CL', '纽约原油', 'Crude oil (WTI)', 'CL'],
  [['铜', '铜价', '美铜', 'copper'], 'hf_HG', '美铜', 'Copper', 'HG'],
];
function indexHits(raw, market) {
  const q = raw.toLowerCase().trim();
  if (Array.from(q).length < 2) return [];
  const match = (keys) => keys.some((k) => k.startsWith(q) || q.startsWith(k));
  const idx = commonIndexes.filter(([keys, code]) => match(keys) && (!market || code.startsWith(market)))
    .map(([, code, zh, en, short]) => ({ code, name: T(zh, en), shortCode: short, market: '', tag: T('指数', 'Index') }));
  const cm = market ? [] : commonCommodities.filter(([keys]) => match(keys))
    .map(([, code, zh, en, short]) => ({ code, name: T(zh, en), shortCode: short, market: '', tag: T('国际行情', 'Global price') }));
  return idx.concat(cm);
}
/** 看起来像一个代码（不是名称）的输入，可能对应哪些行情代码 */
function codeCandidates(q) {
  const t = q.replace(/ /g, '');
  if (/^[0-9]+$/.test(t)) {
    if (t.length === 6) return ['sh' + t, 'sz' + t, 'bj' + t];
    if (t.length >= 1 && t.length <= 5) return ['r_hk' + t.padStart(5, '0')];
    return [];
  }
  if (t.length <= 6 && /^[A-Za-z.]+$/.test(t) && /[A-Za-z]/.test(t)) return ['us' + t.toUpperCase()];
  return [];
}

if (typeof module !== 'undefined') {
  module.exports = { T, setLang: (l) => { lang = l; }, defaultConfig, decodeConfig, encodeConfig, isValidCode, apiSymbol, Market, zoneClock, parseStamp, parseQuotes, fmt, fmtP, referencePrice, tabOf, cleanQuery, parseSearch, parseMinutes, parseEastmoneyMinutes, indexHits, codeCandidates, eastmoneySecid };
}
