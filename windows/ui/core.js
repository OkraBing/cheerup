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

if (typeof module !== 'undefined') {
  module.exports = { T, setLang: (l) => { lang = l; }, defaultConfig, decodeConfig, encodeConfig, isValidCode, apiSymbol, Market, zoneClock, parseStamp, parseQuotes, fmt, fmtP, referencePrice, tabOf };
}
