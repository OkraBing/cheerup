// 主程序：相当于 Mac 版的 AppDelegate。管配置、行情刷新、哪一页、收起展开、拉拉队的状态，
// 把看板、拉拉队、气泡画到同一块画布上。
//
// 窗口的摆法和 Mac 版一样是「右上角钉住」：拉拉队永远在窗口右上角，看板在它脚下往左、往下伸。
// 画布上所有东西也都按窗口右边对齐来画。变大变小的过渡不靠一帧帧改窗口大小（Windows 上会卡），
// 而是窗口先取两头里大的那个，在里面按右上角裁出过渡中的大小来画，播完再把窗口改成最终大小。
'use strict';

const App = {
  cfg: defaultConfig(),
  configBad: false,          // 配置文件格式有误（此时沿用上一份可用配置）
  configMTime: null,
  quotes: {},
  failed: false,
  everLoaded: false,
  lastOK: null,
  lastFetchAt: 0,
  fetching: false,
  cacheSavedAt: 0,
  mini: false,               // 看板收起了，只剩拉拉队
  tab: 'a',
  hovering: false,
  shown: true,
  flashText: null, flashTimer: null,
  timer: null, timerEvery: 0,
  readyShown: false,
  captureOn: null,
  board: new Board(),
  mascot: new Mascot(),
  bubble: new Bubble(),
  canvas: null, g: null,
  dirty: true,

  // 窗口和过渡
  win: { w: 0, h: 0 },       // 现在窗口有多大（网页像素）
  target: { w: 0, h: 0 },    // 该有多大
  anim: null,                // 正在过渡：{ from:{w,h}, to:{w,h}, start, dur }
  cur: { w: 0, h: 0 },       // 过渡中这一刻的大小
  alphaTarget: 0,
  folding: false,            // 看板正在收成拉拉队脚下那块板
  foldE: 0,
  lastFrameKey: '', lastRects: '',

  // 鼠标（外壳每次鼠标在窗口附近动了都会告诉这里；用浏览器打开时靠页面自己的鼠标事件）
  cursor: { x: -9999, y: -9999, down: false, right: 0, top: 0 },
  press: null,               // 在拉拉队身上按下：{x, y, moved}
  bubblePress: null,

  // ───────── 拉拉队的状态（和 Mac 版同名，说明见 Mac 版「拉拉队的状态：谁说了算」那一段） ─────────
  manual: null,              // 用户在气泡里点了休息(false) / 加油(true)；null = 按作息来
  marketLive: true,
  scheduleKey: '',
  marketCheckedAt: 0,
  cheerStart: 0,
  cheerBlendFrom: null, cheerBlendStart: 0,
  cheerResting: false,
  lastNearAt: 0,
  gazeHeld: { x: 0, y: 0 },
  nearLatch: false,
  bubbleOpen: false, bubbleLeftAt: 0, bubbleHoverAt: 0, bubbleMuted: false, bubbleShrinkPending: false,
  muteZone: null, muteOutAt: 0, nearMuted: false,
  swapStart: 0, swapFrom: null, swapRestarted: false, swapPending: false,
  teaStart: 0, teaFrom: new Pose(), teaLoopBase: 0, teaRestarted: false, teaInRest: false,
  restCoffeeAt: 0, coffeeDecided: false, lastActEnd: 0, actGap: 10,
  lastModeCheer: true, modeKnown: false,
  awayState: 0, awayStart: 0, awayFrom: new Pose(), returnRestarted: false,
  wobble: new Wobble(),
  lastOrigin: null, lastOriginAt: 0, lastMovedAt: 0, dragVX: 0, dragVY: 0,
  cheerRunning: false, lastTick: 0, bubbleKeysOn: false,

  // 详情
  selected: null,            // 当前展开详情的那只（配置里的原始写法）
  minutes: {}, minuteVols: {}, minuteTimes: {}, minuteAvg: {}, minuteFetchedAt: {}, blockedUntil: {},
  detailMore: false, autoCloseTimer: null, closing: false, lastDetailKey: null, selectedDetail: false,
  hoverFetch: null, keyboardOn: false, searchInput: null,

  get modeCheer() { return this.manual != null ? this.manual : this.marketLive; },
  get resting0() { return !this.modeCheer; },

  // ───────── 尺寸 ─────────
  get cheerStyle() { return this.cfg.miniStyle !== 'face'; },
  get mascotVisible() { return this.cheerStyle; },
  get uiScale() { return { s: 0.9, l: 1.2, xl: 1.4 }[this.cfg.uiSize] || 1; },
  get mascotSide() { return { s: 68, l: 112 }[this.cfg.mascotSize] || 88; },
  get stageTop() { return this.cheerStyle ? Math.floor(this.mascotSide * 33 / 38) : 0; },
  get bubbleTuck() { return Math.floor(this.mascotSide * 0.22); },
  get bubbleWidth() { return this.bubbleOpen ? Math.max(0, this.bubble.size().w + 3 - this.bubbleTuck) : 0; },
  /** 拉拉队那一块在窗口里的位置：始终是窗口的右上角 */
  get mascotRect() { const m = this.mascotSide; return { x: this.win.w - m, y: 0, w: m, h: m }; },

  // ───────── 列表 ─────────
  get allStocks() { return this.cfg.stocks.slice(0, maxStocks); },
  get tabIDs() { return this.cfg.tabOrder.filter((id) => this.allStocks.some((s) => tabOf(s) === id)); },
  get shownList() {
    const ids = this.tabIDs, cur = ids.includes(this.tab) ? this.tab : (ids[0] || 'a');
    return this.allStocks.filter((s) => tabOf(s) === cur);
  },
  displayName(q, key) {
    const en = q.f[46] || '', m = Market.of(key);
    if (lang === 'en' && (m === 'hk' || m === 'us') && en && /^[\x00-\x7f]+$/.test(en) && Number.isNaN(Number(en))) return en;
    return q.name;
  },
  inGrams(q, key) {
    const rate = this.quotes.whUSDCNY && this.quotes.whUSDCNY.price;
    if (!['hf_XAU', 'hf_GC', 'hf_XAG', 'hf_SI'].includes(key) || !rate) return q;
    const k = rate / 31.1035;
    return makeQuote({ ...q, price: q.price * k, prevClose: q.prevClose * k, open: q.open * k, high: q.high * k, low: q.low * k, unit: '元/克' });
  },
  greenUpFor(tab) { return tab === 'us' ? this.cfg.usGreenUp : this.cfg.upColor === 'green'; },

  // ───────── 启动 ─────────
  async start() {
    this.canvas = document.getElementById('stage');
    this.g = this.canvas.getContext('2d');
    const st = (await Host.invoke('store_get')) || {};
    this.tab = typeof st.tab === 'string' ? st.tab : 'a';
    this.mini = st.mini === true;
    this.detailMore = st.detailMore === true;
    if (st.away === true) this.awayState = 2;
    this.searchInput = document.getElementById('search');        // 上次退出时它是藏着的：这次还是只有花球
    const file = await Host.invoke('config_read');
    this.applyConfigText(file && file.text, file && file.mtime);
    this.mascot.cfg = { ...this.cfg };
    this.mascot.greenUp = this.greenUpFor(this.tab);
    for (const id of ['a', 'hk', 'us']) {
      const t = await Host.invoke('cache_read', { name: id });
      if (t) Object.assign(this.quotes, parseQuotes(t));
    }
    this.wire();
    this.render();
    this.refresh();
    this.updateCheer();
    if (file && file.created && !st.onboarded) {        // 第一次用：先走一遍引导，选的替换掉示例列表
      this.guideReplaces = true;
      setTimeout(() => this.showOnboarding(), 600);
    }
    requestAnimationFrame((t) => this.frame(t));
  },

  applyConfigText(text, mtime) {
    const c = text == null ? null : decodeConfig(text);
    if (c) { this.cfg = c; this.configBad = false; } else this.configBad = true;
    this.configMTime = mtime;
    this.applyConfig();
  },

  applyConfig() {
    lang = this.cfg.language || systemLang();
    this.board.setCfg(this.cfg);
    // 在设置里换了花球配色：也背手换一副，新颜色等手在身后时才换上
    const mc = { ...this.cfg }, now = performance.now() / 1000;
    if (this.mascot.cfg.pomColor !== this.cfg.pomColor && this.cheerRunning) {
      if (this.teaStart > 0) this.swapPending = true;
      else if (this.swapStart === 0) this.swapStart = now;
      if (this.swapPending || (this.swapStart > 0 && !swapState(Math.min((now - this.swapStart) / swapSeconds, 1)).found)) mc.pomColor = this.mascot.cfg.pomColor;
    }
    this.mascot.cfg = mc;
    if (!this.mascotVisible && this.bubbleOpen) this.bubbleOpen = false;
    const every = this.cfg.refreshSeconds * 1000;
    if (every !== this.timerEvery) {
      clearInterval(this.timer);
      this.timer = setInterval(() => this.refresh(true), every);
      this.timerEvery = every;
    }
    this.syncCapture();
  },

  syncCapture() {
    const on = this.cfg.hideFromScreenShare && !this.hovering;
    if (on !== this.captureOn) { this.captureOn = on; Host.invoke('set_capture_hidden', { on }); }
  },

  // ───────── 行情 ─────────

  async refresh(auto = false) {
    const mt = await Host.invoke('config_mtime');
    if (!mt || mt !== this.configMTime) {
      const file = await Host.invoke('config_read');
      this.applyConfigText(file && file.text, file && file.mtime);
    }
    if (!this.shown || this.mini) { this.render(); return; }
    if (this.fetching && auto) return;
    const list = this.shownList;
    if (auto) {
      const mk = this.tab === 'us' ? 'us' : (this.tab === 'hk' ? 'hk' : 'aStock');
      const hasCmdty = list.some((s) => isValidCode(s) && Market.of(apiSymbol(s)) === 'cmdty') && Market.status('cmdty')[1];
      if (!Market.status(mk)[1] && !hasCmdty && Date.now() - this.lastFetchAt < 60e3) return;
    }
    const symbols = [...new Set(list.filter(isValidCode).map(apiSymbol))];
    const ask = [...symbols];
    for (const k of symbols) {
      if (Market.of(k) === 'cmdty') continue;
      const q = this.quotes[k], r = q && referencePrice(q.name);
      if (r && !ask.includes(r.code)) ask.push(r.code);
    }
    if (ask.some((k) => ['hf_XAU', 'hf_GC', 'hf_XAG', 'hf_SI'].includes(k))) ask.push('whUSDCNY');
    if (!symbols.length) { this.render(); return; }
    this.lastFetchAt = Date.now();
    this.fetching = true;
    const tab = this.tab;
    let text = null;
    try { text = await Host.invoke('http_get', { url: 'https://qt.gtimg.cn/q=' + ask.join(',') }); } catch (e) { text = null; }
    this.fetching = false;
    const parsed = text ? parseQuotes(text) : {};
    const ok = Object.keys(parsed).length > 0;
    if (ok && Date.now() - this.cacheSavedAt > 20e3) { this.cacheSavedAt = Date.now(); Host.invoke('cache_write', { name: tab, text }); }
    this.failed = !ok;
    if (ok) { this.everLoaded = true; this.lastOK = new Date(); }
    Object.assign(this.quotes, parsed);
    this.render();
    if (this.selected) this.fetchMinutes(this.selected, false);
  },

  /** 拉某只的分时走势，同一只最多 30 秒拉一次。主源是腾讯（三个地址），被拦截或失败时换东方财富 */
  async fetchMinutes(raw, force) {
    if (!isValidCode(raw)) return;
    const key = apiSymbol(raw);
    if (!force && this.minuteFetchedAt[key] && Date.now() - this.minuteFetchedAt[key] < 30e3) return;
    const q = this.quotes[key];
    if (!q) return;
    const mk = Market.of(key, q.f[61] || '');
    this.minuteFetchedAt[key] = Date.now();
    const finish = (m) => {
      // 失败时保留旧数据；从没拿到过就记成空，界面显示「走势没取到」
      if (m && m.prices.length) { this.minutes[key] = m.prices; this.minuteVols[key] = m.vols; this.minuteTimes[key] = m.times; this.minuteAvg[key] = m.avg; }
      else if (!this.minutes[key]) { this.minutes[key] = []; this.minuteFetchedAt[key] = Date.now() - 18e3; }
      if (this.selected && apiSymbol(this.selected) === key) this.render();
    };
    if (mk === 'cmdty') { this.minutes[key] = []; if (this.selected && apiSymbol(this.selected) === key) this.render(); return; }
    const get = async (url) => { try { return await Host.invoke('http_get', { url }); } catch (e) { return null; } };
    let path = 'appstock/app/minute/query', code = key;
    if (mk === 'hk') { path = 'appstock/app/hkMinute/query'; code = key.slice(2); }
    if (mk === 'us') { path = 'appstock/app/UsMinute/query'; code = 'us' + q.code; }
    // 同一份数据有三个地址。挨个试，哪个被拦了就十分钟内跳过它
    for (const base of ['https://web.ifzq.gtimg.cn/', 'https://ifzq.gtimg.cn/', 'https://proxy.finance.qq.com/ifzqgtimg/']) {
      const tag = base + path;
      if (this.blockedUntil[tag] && Date.now() < this.blockedUntil[tag]) continue;
      const text = await get(tag + '?code=' + encodeURIComponent(code));
      const m = text ? parseMinutes(text, code, mk) : null;
      if (m && m.prices.length) { finish(m); return; }
      this.blockedUntil[tag] = Date.now() + 600e3;
    }
    const secid = eastmoneySecid(key, mk, q.code);
    if (!secid) { finish(null); return; }
    const text = await get(`https://push2his.eastmoney.com/api/qt/stock/trends2/get?secid=${secid}&fields1=f1,f2,f3&fields2=f51,f53,f56,f57,f58&ndays=1&iscr=0`);
    finish(text ? parseEastmoneyMinutes(text) : null);
  },

  buildDetail(raw, rawQ) {
    const key = apiSymbol(raw), q = this.inGrams(rawQ, key);       // 金价这一行按国内的口径显示
    const mk = Market.of(key, q.f[61] || '');
    const yi = (v) => {      // 单位：亿
      if (!(v > 0)) return null;
      if (lang === 'en') { const b = v / 10; return b >= 1000 ? (b / 1000).toFixed(2) + 'T' : (b >= 1 ? (b >= 100 ? b.toFixed(0) : b.toFixed(2)) + 'B' : (b * 1000).toFixed(0) + 'M'); }
      return v >= 10000 ? (v / 10000).toFixed(2) + '万亿' : (v >= 100 ? v.toFixed(0) : v.toFixed(2)) + '亿';
    };
    const plain = (i, suffix = '') => { const v = num(q.f[i]); return v == null || v === 0 ? null : v.toFixed(2) + suffix; };
    const price = (v) => (v > 0 ? fmt(v) : null);
    const core = [];
    const add = (id, label, value) => { if (value != null) core.push({ id, label, value }); };
    const isA = mk === 'aStock' || mk === 'aIndex';
    const a37 = num(q.f[37]), amount = a37 == null ? null : (isA ? a37 / 10000 : a37 / 1e8);      // A 股给的是万元，港美股是元
    add('open', T('今开', 'Open'), price(q.open)); add('prev', T('昨收', 'Prev'), price(q.prevClose));
    add('amount', T('成交额', 'Value'), yi(amount)); if (mk !== 'hk' && mk !== 'aIndex') add('turnover', T('换手', 'Turnover'), plain(38, '%'));
    // 黄金 / 白银 / 原油相关的产品：多一行它跟的那个国际价格和今天的涨跌
    const ref = mk !== 'cmdty' ? referencePrice(q.name) : null, usd = ref && this.quotes[ref.code];
    if (ref && usd && usd.live) {
      const rq = isA ? this.inGrams(usd, ref.code) : usd;      // A 股的黄金产品对照国内的克价；港股、美股的对照美元/盎司
      const label = rq.unit === '元/克' ? T(ref.zh + '/克', ref.en + ' ¥/g') : (ref.code === 'hf_CL' ? T(ref.zh, ref.en) : T(ref.zh + '/盎司', ref.en + ' $/oz'));
      if (core.length % 2 === 1) core.push({ id: '', label: '', value: '' });
      core.push({ id: 'ref', label, value: fmt(rq.price), tint: rq.dir });
      core.push({ id: 'refpct', label: T('今日', 'Today'), value: fmtSigned(rq.pct, 2) + '%', tint: rq.dir });
    }
    let buy = 0, sell = 0;
    if (mk === 'aStock') { buy = num(q.f[7]) || 0; sell = num(q.f[8]) || 0; }        // 外盘 / 内盘
    const [stText, stLive] = Market.status(mk, Date.now(), q.stamp);
    let status = stText;
    if (mk === 'us') {       // 美股时间是美东时间，白天看到的是上一个交易日的数据，要说清楚
      if (q.stamp) {
        const o = zoneParts(q.stamp, 'America/New_York');
        status += T(' 美东 ', ' ET ') + `${+o.month}-${+o.day} ${String(o.hour).padStart(2, '0')}:${String(o.minute).padStart(2, '0')}`;
      }
    } else status += ' ' + q.time;
    const spark = this.minutes[key];
    const sessions = marketSessions(mk);
    const total = sessions.reduce((t, [a, b]) => t + b - a + 1, 0);
    const notOpen = !stLive && (q.stamp ? Date.now() - q.stamp > 6 * 3600e3 : true);
    const cur = q.unit ? ' · ' + q.unit : (marketCurrency(mk) ? ' · ' + marketCurrency(mk) : '');
    return {
      name: this.displayName(q, key), code: q.code + cur, statusText: status, live: stLive,
      direction: q.dir, price: q.price, prevClose: q.prevClose, open: q.open, high: q.high, low: q.low,
      buy, sell, core, more: [],
      spark: spark || [], avg: [], vols: this.minuteVols[key] || [], times: this.minuteTimes[key] || [],
      chartNote: spark == null ? T('加载中…', 'Loading…') : (notOpen ? T('还没开盘', 'Not open yet') : (mk === 'cmdty' ? T('这类品种没有走势图', 'No chart for this type') : T('走势没取到', 'Chart unavailable'))),
      sessions, sparkTotal: total,
    };
  },

  /** 详情开着、鼠标又不在小窗上时开始倒计时，到点自动收起；鼠标移回来就取消 */
  scheduleAutoClose() {
    clearTimeout(this.autoCloseTimer); this.autoCloseTimer = null;
    if (!this.selected || this.hovering || this.cfg.detailAutoCloseSeconds <= 0) return;
    this.autoCloseTimer = setTimeout(() => { if (!this.hovering) { this.selected = null; this.render(); } }, this.cfg.detailAutoCloseSeconds * 1000);
  },

  /** 详情展开或翻到别的页面时借键盘（↑↓ 换一只 / 换一行、打字）；回到普通列表就把键盘还给原来的窗口 */
  syncKeyboard() {
    const need = this.shown && !this.mini && (this.selected != null || this.board.page !== 'list');
    if (need !== this.keyboardOn) {
      this.keyboardOn = need;
      Host.invoke('keyboard', { on: need });
      if (!need) this.searchInput.blur();
    }
    if (need && this.board.page === 'add' && document.activeElement !== this.searchInput) this.searchInput.focus();
  },

  statusText() {
    if (this.flashText) return this.flashText;
    const parts = [];
    if (this.configBad) parts.push(T('配置文件有误', 'Config file error'));
    if (this.failed) parts.push(T('断线', 'Offline'));
    if (this.lastOK) parts.push(String(this.lastOK.getHours()).padStart(2, '0') + ':' + String(this.lastOK.getMinutes()).padStart(2, '0'));
    if (this.cfg.stocks.length > maxStocks) parts.push(T(`还有 ${this.cfg.stocks.length - maxStocks} 只没显示`, `${this.cfg.stocks.length - maxStocks} more not shown`));
    return parts.join(' · ');
  },

  flash(text) {
    this.flashText = text;
    clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => { this.flashText = null; this.render(); }, 4000);
    this.render();
  },

  // ───────── 改配置文件 ─────────

  async mutateConfigObject(change) {
    const file = await Host.invoke('config_read');
    let obj;
    try { obj = JSON.parse(file.text); } catch (e) { return false; }
    if (!obj || typeof obj !== 'object' || !decodeConfig(file.text)) return false;
    change(obj);
    try { await Host.invoke('config_write', { text: encodeConfig(obj) }); } catch (e) { return false; }
    this.refresh();
    return true;
  },
  mutateStocks(change) {
    return this.mutateConfigObject((obj) => {
      const list = Array.isArray(obj.stocks) ? obj.stocks : [...this.cfg.stocks];
      change(list);
      obj.stocks = list;
    });
  },
  async edit(change) { if (!(await this.mutateStocks(change))) this.flash(T('配置文件有误，没保存', 'Config file error. Not saved')); },

  // ───────── 排版 ─────────

  render() {
    const list = this.shownList, rows = [];
    if (this.selected && !list.includes(this.selected)) this.selected = null;
    let want = false;
    const sq = this.selected && this.quotes[apiSymbol(this.selected)];
    if (!this.mini && sq) {
      this.board.detail = this.buildDetail(this.selected, sq);
      this.board.selectedRow = list.indexOf(this.selected);
      want = true; this.closing = false;
    } else {
      this.board.selectedRow = null;
      if (this.board.detail) this.closing = true;       // 内容先留着，等收起动画播完再清
    }
    this.selectedDetail = want;
    this.board.showMore = this.detailMore;
    for (const raw of list) {
      const alias = this.cfg.aliases[raw];
      if (!isValidCode(raw)) {
        rows.push({ cells: [{ text: alias || raw }, { text: '', right: true }, { text: T('代码有误', 'Bad ticker'), right: true, dim: true }], direction: 0 });
        continue;
      }
      const key = apiSymbol(raw), q0 = this.quotes[key];
      if (!q0) {
        rows.push({ cells: [{ text: alias || raw }, { text: '', right: true }, { text: this.everLoaded ? T('无数据', 'No data') : '—', right: true, dim: true }], direction: 0 });
        continue;
      }
      const q = this.inGrams(q0, key);
      const label = alias || (this.cfg.label === 'code' ? raw : this.displayName(q, key));
      if (!q.live) {
        rows.push({ cells: [{ text: label }, { text: fmtP(q.prevClose), right: true, dim: true }, { text: '—', right: true, dim: true }], direction: 0 });
        continue;
      }
      rows.push({ cells: [{ text: label }, { text: fmt(q.price), right: true, tint: true }, { text: fmtSigned(q.pct, 2) + '%', right: true, tint: true }], direction: q.dir });
    }
    if (!rows.length) rows.push({ cells: [{ text: T('点 + 添加', 'Click + to add'), dim: true, whole: true }], direction: 0 });

    const ids = this.tabIDs;
    if (!ids.includes(this.tab) && ids.length) this.tab = ids[0];
    const b = this.board;
    b.tabs = ids.length > 1 ? ids.map((id) => tabNames()[id] || id) : [];
    b.tabIndex = Math.max(0, ids.indexOf(this.tab));
    b.greenUp = this.greenUpFor(this.tab);
    b.status = this.statusText();
    b.setRows(rows);
    if (this.mascot.greenUp !== b.greenUp) {
      // 花球跟着市场变色时，不是直接换颜色：背过手去换一副（cheerTick 里做）
      if (this.cfg.pomColor === 'auto' && this.cfg.color && this.cheerRunning && this.mascotVisible) {
        if (this.teaStart > 0) this.swapPending = true; else if (this.swapStart === 0) this.swapStart = performance.now() / 1000;
      } else this.mascot.greenUp = b.greenUp;
    }
    this.mascot.onBoard = !this.mini || this.folding;
    const switched = want && this.lastDetailKey != null && this.lastDetailKey !== this.selected;
    this.lastDetailKey = want ? this.selected : null;
    this.layoutStage(false, want ? 1 : 0, switched);
    this.placeSearch();
    this.syncKeyboard();
    this.dirty = true;
  },

  /** 窗口该有多大（网页像素） */
  stageSize() {
    const side = this.mascotSide, s = this.uiScale;
    let w, h;
    if (this.mini) { w = this.cheerStyle ? side : 38; h = w; }
    else { const bs = this.board.size(this.selectedDetail); w = Math.ceil(bs.w * s); h = Math.ceil(bs.h * s) + this.stageTop; }
    if (this.cheerStyle && this.bubbleOpen) {         // 收起时窗口往左伸出一块放气泡；气泡比拉拉队高的话，往下也多留一点
      w = Math.max(w, side + this.bubbleWidth);
      h = Math.max(h, this.bubble.size().h + 2);
    }
    return { w, h };
  },

  layoutStage(snap = false, alpha = this.selectedDetail ? 1 : 0, dip = false) {
    const to = this.stageSize();
    const changed = to.w !== this.target.w || to.h !== this.target.h || alpha !== this.alphaTarget || dip;
    this.target = to;
    if (changed) {
      const from = this.anim ? { ...this.cur } : { ...this.win };
      const fromAlpha = dip ? 0.25 : this.board.detailAlpha;      // 切换股票时让详情轻轻淡入
      this.alphaTarget = alpha;
      if (snap || !this.shown || !this.readyShown || (from.w === 0 && from.h === 0) || (from.w === to.w && from.h === to.h && !dip && fromAlpha === alpha)) {
        this.anim = null; this.cur = { ...to }; this.board.detailAlpha = alpha;
        if (this.folding) this.endFold();
        this.finishClosing();
      } else {
        // 收起、展开慢一点，看得清它怎么变的
        const dur = this.folding ? 0.2 : (this.mini || from.h <= this.mascotSide + 1 ? 0.2 : 0.16);
        this.anim = { from, to, start: performance.now() / 1000, dur, fromAlpha, toAlpha: alpha };
      }
    }
    this.applyWindow();
    if (!this.readyShown) { this.readyShown = true; Host.invoke('show_ready'); }
    this.applyOpacity();
  },

  /** 窗口大小：过渡中取两头里大的那个，播完是最终大小 */
  applyWindow() {
    const a = this.anim;
    const w = a ? Math.max(a.from.w, a.to.w) : this.target.w, h = a ? Math.max(a.from.h, a.to.h) : this.target.h;
    if (w !== this.win.w || h !== this.win.h) {
      this.win = { w, h };
      const dpr = window.devicePixelRatio || 1, c = this.canvas;
      c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
      c.style.width = w + 'px'; c.style.height = h + 'px';
    }
    const key = `${w}x${h}`;
    if (key !== this.lastFrameKey) { this.lastFrameKey = key; Host.invoke('set_frame', { w, h }); }
    if (this.bubbleOpen) this.placeBubble();
    this.updateRects();
    this.dirty = true;
  },

  /** 告诉外壳哪些地方有内容：看板、拉拉队、气泡。其余地方鼠标点穿 */
  updateRects() {
    const W = this.win.w, side = this.mascotSide, top = this.stageTop, rects = [];
    if (this.mini && !this.cheerStyle) rects.push([W - 38, 0, 38, 38]);
    else if (this.mascotVisible || this.mini) rects.push([W - side, 0, side, this.mini ? side : top]);
    if (!this.mini && !this.folding) { const t = this.target; rects.push([W - t.w, top, t.w, t.h - top]); }
    if (this.bubbleOpen) { const s = this.bubble.size(); rects.push([this.bubble.x, this.bubble.y, s.w, s.h]); }
    const rk = JSON.stringify(rects);
    if (rk !== this.lastRects) { this.lastRects = rk; Host.invoke('set_hit_rects', { rects }); }
  },

  applyOpacity() {
    const c = this.cfg, want = this.selectedDetail || this.board.page;
    const a = this.hovering || want ? c.hoverOpacity : (this.mini ? Math.max(c.opacity, 0.8) : c.opacity);
    if (this.canvas.style.opacity !== String(a)) this.canvas.style.opacity = String(a);
  },

  stepAnim(now) {
    const a = this.anim;
    if (!a) { this.cur = { ...this.target }; return; }
    const p = Math.min(1, (now - a.start) / a.dur), e = 1 - Math.pow(1 - p, 3);       // 先快后慢
    const m = (x, y) => Math.round(x + (y - x) * e);
    this.cur = { w: m(a.from.w, a.to.w), h: m(a.from.h, a.to.h) };
    if (this.folding) this.foldE = e;
    this.board.detailAlpha = a.fromAlpha + (a.toAlpha - a.fromAlpha) * e;
    this.dirty = true;
    if (p >= 1) {
      this.anim = null; this.cur = { ...this.target };
      this.endFold();
      this.finishClosing();
      this.applyWindow();
      this.placeSearch();
    }
  },
  finishClosing() {
    if (!this.closing) return;
    this.closing = false; this.board.detail = null; this.dirty = true;
  },
  /** 「添加」页的输入框：网页里真的文本框，盖在看板画出来的搜索行上（中文输入法、复制粘贴都能用） */
  placeSearch() {
    const el = this.searchInput, b = this.board;
    if (!el) return;
    if (b.page !== 'add' || this.mini || this.anim) { el.style.display = 'none'; return; }
    const L = b.pageLayout(), f = L.field, s = this.uiScale, fs = b.fs;
    const h = Math.ceil(fs * 1.178) + 3;
    el.style.display = 'block';
    el.style.left = (this.win.w - this.cur.w + (f.x + 13) * s) + 'px';
    el.style.top = (this.stageTop + (f.y + (f.h - h) / 2 + 0.5) * s) + 'px';
    el.style.width = ((f.w - 14) * s) + 'px';
    el.style.height = (h * s) + 'px';
    el.style.fontSize = (fs * s) + 'px';
    el.style.color = b.ink();
    el.placeholder = T('名称、拼音首字母或代码', 'Name or ticker');
    el.style.setProperty('--ph', b.ink(0.35));
  },

  /** 收起的那一小段播完：面板藏起来，脚下换回拉拉队自己的那块板 */
  endFold() {
    if (!this.folding) return;
    this.folding = false;
    this.mascot.onBoard = !this.mini;
    this.updateRects();
    this.dirty = true;
  },

  // ───────── 画 ─────────

  draw() {
    const g = this.g, dpr = window.devicePixelRatio || 1, W = this.win.w, H = this.win.h;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const side = this.mascotSide, top = this.stageTop, s = this.uiScale, cur = this.cur;
    g.save();
    g.beginPath(); g.rect(W - cur.w, 0, cur.w, cur.h); g.clip();        // 过渡中：按右上角裁出这一刻的大小
    if (this.mini && !this.cheerStyle) { g.save(); g.translate(W - 38, 0); this.board.drawFace(g, 38); g.restore(); }
    else if (this.folding) this.drawFold(g);
    else if (!this.mini && cur.h > top) {
      g.save();
      g.translate(W - cur.w, top); g.scale(s, s);
      this.board.draw(g, cur.w / s, (cur.h - top) / s);
      g.restore();
    }
    if (this.mascotVisible) { g.save(); g.translate(W - side, 0); this.mascot.draw(g, side); g.restore(); }
    if (this.bubbleOpen) this.bubble.draw(g);
    g.restore();
  },

  /** 收起的过程：面板不是一下子消失，底板一边缩一边变成拉拉队脚下那块板 */
  drawFold(g) {
    const W = this.win.w, e = this.foldE, side = this.mascotSide, u = side / 38, top = this.stageTop;
    const fw = this.anim ? this.anim.from.w : this.target.w, fh = this.anim ? this.anim.from.h : this.target.h;
    const start = { x: W - fw, y: top, w: fw, h: fh - top };
    const end = { x: W - side + 11.5 * u, y: 32.4 * u, w: 15 * u, h: 3.4 * u };
    const m = (a, b) => a + (b - a) * e;
    const r = { x: m(start.x, end.x), y: m(start.y, end.y), w: m(start.w, end.w), h: m(start.h, end.h) };
    const rad = Math.min(m(7 * this.uiScale, r.h / 2), r.h / 2);
    roundRect(g, r.x, r.y, r.w, r.h, rad);
    g.fillStyle = this.cfg.theme === 'light' ? gray(1, 0.85) : gray(0.08, this.cfg.theme === 'none' ? 0 : 0.8);
    g.fill();
  },

  /** 每一帧：推进过渡，一秒 30 拍算拉拉队，有变化就重画 */
  frame(t) {
    requestAnimationFrame((tt) => this.frame(tt));
    if (!this.shown) return;
    const now = t / 1000;
    if (this.anim) this.stepAnim(now);
    if (this.cheerRunning && now - this.lastTick >= 1 / 31) { this.lastTick = now; this.cheerTick(now); }
    if (this.dirty) { this.dirty = false; this.draw(); }
  },

  // ───────── 气泡 ─────────

  /** 重新算一遍作息，并按规则清 manual。每 5 秒一次；改了设置、换了标签、点了气泡之后立刻再算一次 */
  refreshMode() {
    const which = this.cfg.restSchedule === 'auto' ? this.tab : this.cfg.restSchedule;
    const mk = which === 'us' ? 'us' : (which === 'hk' ? 'hk' : 'aStock');
    const live = which === 'never' || Market.status(mk)[1];
    const key = this.cfg.restSchedule + '|' + which;
    const sameMarket = key === this.scheduleKey;
    const settingChanged = this.scheduleKey !== '' && !this.scheduleKey.startsWith(this.cfg.restSchedule + '|');
    if (settingChanged) this.manual = null;
    else if (sameMarket && live !== this.marketLive) this.manual = null;
    this.scheduleKey = key;
    this.marketLive = live;
    if (this.manual === live) this.manual = null;
    this.syncBubble();
  },
  syncBubble() {
    if (!this.bubbleOpen) return;
    this.bubble.items = [{ icon: 'cheer', text: T('加油', 'Cheer') }, { icon: 'rest', text: T('休息', 'Rest') }, { icon: 'hide', text: T('隐藏', 'Hide') }, { icon: 'quit', text: T('退出', 'Quit') }];
    this.bubble.selected = null;
  },
  openBubble() {
    const b = this.bubble, side = this.mascotSide;
    b.theme = this.cfg.theme; b.fontSize = this.cfg.fontSize * Math.min(this.uiScale, Math.max(1, side / 68));
    this.bubbleOpen = true; this.bubbleLeftAt = 0;
    b.items = []; this.refreshMode();
    const room = Math.max(44, (this.mini ? side : this.stageTop) - 2);
    b.maxH = room;
    const sz = b.size(), u = side / 38;
    const headY = (10.4 + 0.9) * u;
    const y = Math.min(Math.max(1, headY - sz.h * 0.42), Math.max(1, room - sz.h));
    b.tailY = headY - y;
    this.render();                                   // 收起状态下窗口要先往左伸出一块给气泡
    b.hover = null;
    this.placeBubble(y);
    this.dirty = true;
  },
  /** 气泡钉在拉拉队左边，跟着窗口右边走 */
  placeBubble(y = this.bubble.y) {
    const sz = this.bubble.size();
    this.bubble.x = this.win.w - this.mascotSide + this.bubbleTuck - sz.w;
    this.bubble.y = y;
    this.updateRects();
  },
  closeBubble() {
    if (!this.bubbleOpen) return;
    this.bubbleOpen = false;
    this.render();
  },
  /** 点了气泡里的第 i 项：加油 / 休息 / 隐藏 / 退出 */
  pickBubble(i) {
    if (i === 3) { Host.invoke('quit'); return; }
    this.bubbleMuted = true;
    const now = performance.now() / 1000;
    if (i === 2) { this.closeBubble(); this.startLeaving(); return; }
    const wantCheer = i === 0;
    if (!wantCheer && this.teaStart === 0) {
      // 每次点「休息」都掷一次：一半的机会先喝杯咖啡再睡，另一半直接去睡
      const coffee = Math.random() < 0.5;
      this.restCoffeeAt = now + (coffee ? 0.25 : 50 + Math.random() * 35);
      this.coffeeDecided = true;
      if (coffee) this.lastActEnd = 0;
    }
    const zone = () => {
      const m = this.mascotRect, s = this.bubble.size();
      const a = { x: m.x - 40, y: m.y - 40, w: m.w + 80, h: m.h + 80 };
      const b = { x: this.bubble.x - 24, y: this.bubble.y - 24, w: s.w + 48, h: s.h + 48 };
      const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
      return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
    };
    if (wantCheer === this.modeCheer) {
      if (!wantCheer) { this.muteZone = zone(); this.muteOutAt = 0; this.nearMuted = true; this.lastNearAt = now - 4.5; }
      this.closeBubble(); return;
    }
    this.manual = wantCheer;
    this.refreshMode();
    // 这一次悬停先不算：点加油就马上开跳；点休息就马上犯困，两秒左右睡着
    this.nearMuted = true;
    this.muteZone = zone(); this.muteOutAt = 0;
    this.lastNearAt = now - 4.5;
    this.closeBubble();
  },
  syncBubbleKeys() {
    const want = this.bubbleOpen && this.shown;
    if (want !== this.bubbleKeysOn) { this.bubbleKeysOn = want; Host.invoke('bubble_keys', { on: want }); }
  },

  startLeaving() {
    if (this.awayState !== 0 || !this.cheerRunning) return;
    this.awayFrom = new Pose(this.mascot.pose);
    this.awayState = 1; this.awayStart = performance.now() / 1000;
    Host.invoke('store_set', { key: 'away', value: true });
  },
  startReturning() {
    if (this.awayState !== 2) return;
    this.awayState = 3; this.awayStart = performance.now() / 1000; this.returnRestarted = false;
    Host.invoke('store_set', { key: 'away', value: false });
    this.bubbleMuted = true;
  },

  /** 拉拉队的节拍：显示着、拉拉队在的时候才跑 */
  updateCheer() {
    const run = this.shown && this.mascotVisible;
    if (!run) {
      if (this.bubbleOpen) { this.bubbleOpen = false; this.render(); }
      this.cheerRunning = false; this.syncBubbleKeys(); return;
    }
    if (this.cheerRunning) return;
    const now = performance.now() / 1000;
    this.cheerStart = now + 0.25;
    this.cheerBlendFrom = null;
    this.cheerResting = false; this.marketCheckedAt = 0;
    this.mascot.setPose(new Pose(cheerRoutine[0][0]));
    this.cheerRunning = true;
    this.syncBubbleKeys();
  },

  inRect(p, r, pad = 0) { return p.x >= r.x - pad && p.x < r.x + r.w + pad && p.y >= r.y - pad && p.y < r.y + r.h + pad; },
  /** 鼠标是不是在看得见的东西上（面板、拉拉队、气泡）；窗口左上那块透明的空白不算 */
  mouseInside() {
    const c = this.cursor;
    if (this.mascotVisible && this.inRect(c, this.mascotRect)) return true;
    if (this.bubbleOpen && this.bubble.contains(c.x, c.y)) return true;
    if (this.mini) return false;
    const t = this.target;
    return this.inRect(c, { x: this.win.w - t.w, y: this.stageTop, w: t.w, h: t.h - this.stageTop });
  },

  cheerTick(now) {
    const m = this.mascot, c = this.cursor;
    if (now - this.marketCheckedAt > 5) { this.marketCheckedAt = now; this.refreshMode(); }
    const mr = this.mascotRect;
    // 鼠标在它周围一圈就算在看它；进来的线（30）比出去的线（48）靠里，停在边界上时不会来回闪
    let near = (this.mascotVisible && this.inRect(c, mr, this.nearLatch ? 48 : 30)) || (!this.mini && this.mouseInside());
    this.nearLatch = near;
    if (this.nearMuted) {
      if ((this.muteZone && this.inRect(c, this.muteZone)) || near) this.muteOutAt = 0;
      else if (this.muteOutAt === 0) this.muteOutAt = now;
      else if (now - this.muteOutAt > 0.5) this.nearMuted = false;
      near = false;
    }
    if (near) this.lastNearAt = now;
    const onMascotArea = this.mascotVisible && this.inRect(c, mr);
    const onMascot = onMascotArea && this.awayState === 0;
    const mp = { x: c.x - mr.x, y: c.y - mr.y };
    const pr = m.pillRect(this.mascotSide);
    const hot = this.mini && onMascotArea && this.inRect(mp, pr, 3);
    if (hot !== m.pillHot) { m.pillHot = hot; this.dirty = true; }
    if (!onMascot) { this.bubbleHoverAt = 0; this.bubbleMuted = false; }
    else if (this.bubbleHoverAt === 0) this.bubbleHoverAt = now;
    // 按着鼠标（点它、拖它）的时候不出气泡；已经出来的马上藏掉，窗口等松手再缩
    const pressing = c.down;
    const onBubble = this.bubbleOpen && this.bubble.contains(c.x, c.y);
    if (pressing && !onBubble && (onMascot || this.bubbleOpen)) {
      this.bubbleMuted = true;
      if (this.bubbleOpen) { this.bubbleOpen = false; this.bubbleShrinkPending = true; this.updateRects(); this.dirty = true; }
    }
    if (!pressing && this.bubbleShrinkPending) { this.bubbleShrinkPending = false; this.render(); }
    // 鼠标要进到它身上里面一点才开气泡
    const wellInside = onMascot && this.inRect(c, { x: mr.x + 4, y: mr.y + 4, w: mr.w - 8, h: mr.h - 8 });
    if (wellInside && !pressing && !this.bubbleOpen && !this.bubbleMuted && !this.bubbleShrinkPending && !this.folding && !this.anim) this.openBubble();
    if (this.bubbleOpen) {
      const stillOn = this.inRect(c, mr, 6) || this.bubble.contains(c.x, c.y, 6);
      if (stillOn) this.bubbleLeftAt = 0;
      else if (this.bubbleLeftAt === 0) this.bubbleLeftAt = now;
      else if (now - this.bubbleLeftAt > 0.15) this.closeBubble();
    }
    if (this.bubbleOpen) {
      near = true; this.lastNearAt = now;
      const h = this.bubble.rowAt(c.x, c.y);
      if (h !== this.bubble.hover) { this.bubble.hover = h; this.dirty = true; }
    }
    // 鼠标走开后不是马上睡：先醒着 1.5 秒，然后 5 秒里眼皮越来越沉，最后才睡着
    const away = now - this.lastNearAt;
    const drowsy = Math.min(Math.max((away - 1.5) / 5.0, 0), 1);
    const off = this.resting0;
    const asleep = off && !near && drowsy >= 1;
    const resting = near || off;
    if (resting !== this.cheerResting) {
      this.cheerResting = resting;
      this.cheerBlendFrom = new Pose(m.pose); this.cheerBlendStart = now;
      if (!resting) this.cheerStart = now + 0.3;
    }
    const rt = Math.round(now * 20) / 20;
    let target = resting ? Pose.resting(rt, asleep) : cheerPose(Math.max(0, now - this.cheerStart));
    let sleepyBlink = false, zFade = 1;
    if (resting && !near && off && drowsy > 0) {
      // 犯困：眨眼越来越慢、闭着的时间越来越长，头一点一点往下掉
      const since = Math.max(0, away - 6.5);
      const ph = (rt / 1.6) % 1;
      const amp = asleep ? Math.max(0, 1 - since / 2) : drowsy;
      target.hop += 1.1 * amp * Math.max(0, Math.sin(ph * 2 * Math.PI));
      target.lean += 0.5 * drowsy;
      if (asleep) zFade = Math.min(1, since / 1.5);
      else sleepyBlink = ph < 0.15 + 0.8 * drowsy;
    }
    if (zFade !== m.zFade) { m.zFade = zFade; this.dirty = true; }
    // 鼠标在身边：醒着，眼睛跟着鼠标走
    let gaze = { x: 0, y: 0 };
    if (near) {
      const half = Math.max(this.mascotSide, 1) / 2;
      const dx = mp.x - half, dy = mp.y - this.mascotSide * 0.27, dist = Math.hypot(dx, dy);
      const amount = Math.min(1, dist / (dist + half * 0.5) * 1.2);
      if (dist > 0.5) gaze = { x: Math.round((dx / dist * amount) * 40) / 40, y: Math.round((dy / dist * amount) * 40) / 40 };
      this.gazeHeld = gaze;
    } else if (away < 2.0) {
      const x = Math.min(Math.max((away - 0.7) / 1.3, 0), 1), k = 1 - x * x * (3 - 2 * x);
      gaze = { x: Math.round(this.gazeHeld.x * k * 50) / 50, y: Math.round(this.gazeHeld.y * k * 50) / 50 };
    }
    if (this.bubbleOpen) gaze = { x: -0.95, y: -0.35 };                  // 抬头看着左边的气泡
    if (pressing && (onMascot || this.mouseInside())) gaze = { x: 0, y: 0 };
    const cg = m.gaze;
    let eased = { x: cg.x + (gaze.x - cg.x) * 0.22, y: cg.y + (gaze.y - cg.y) * 0.22 };
    if (Math.abs(eased.x - gaze.x) < 0.02 && Math.abs(eased.y - gaze.y) < 0.02) eased = gaze;
    if (eased.x !== cg.x || eased.y !== cg.y || near !== m.facing) { m.gaze = eased; m.facing = near; this.dirty = true; }
    if (this.cheerBlendFrom) {                          // 进入或离开休息：用 0.3 秒过渡过去，不硬切
      const x = Math.min(1, (now - this.cheerBlendStart) / 0.3);
      if (x >= 1) this.cheerBlendFrom = null; else target = this.cheerBlendFrom.mix(target, x * x * (3 - 2 * x));
    }
    let behind = 0, dig = 0;
    if (this.swapStart > 0) {
      const x = (now - this.swapStart) / swapSeconds;
      const st = swapState(Math.min(x, 1));
      if ((st.found || x >= 1) && m.greenUp !== this.board.greenUp) { m.greenUp = this.board.greenUp; this.dirty = true; }
      if ((st.found || x >= 1) && m.cfg.pomColor !== this.cfg.pomColor) { m.cfg = { ...m.cfg, pomColor: this.cfg.pomColor }; this.dirty = true; }
      const stand = new Pose({ face: 1, z: target.z });
      if (!this.swapFrom) this.swapFrom = new Pose(m.pose);
      // 手开始往外拿的那一刻，后面的动作就已经开始了：从「跳起、双手举高」那一拍接上
      if (x >= swapOut && !this.swapRestarted) {
        this.swapRestarted = true;
        this.cheerStart = now - cheerRejoinAt;
        this.cheerBlendFrom = null;
        if (!resting) target = cheerPose(Math.max(0, now - this.cheerStart));
      }
      if (x >= 1) {
        this.lastActEnd = now;
        this.swapStart = 0; this.swapFrom = null; this.swapRestarted = false;
      } else {
        behind = st.behind; dig = st.dig;
        const keepFace = target.face, live = target;
        if (x < swapIn) target = (this.swapFrom || stand).mix(stand, behind);
        else if (x < swapOut) target = new Pose(stand);
        else target = stand.mix(live, 1 - behind);
        if (x < swapOut) target.face = !asleep && drowsy === 0 ? 1 : keepFace;
        if (!near && !asleep) {
          const gy = Math.round(behind * (st.found ? 0 : 0.35) * 20) / 20;
          if (m.gaze.x !== 0 || m.gaze.y !== gy) { m.gaze = { x: 0, y: gy }; this.dirty = true; }
        }
      }
    }
    this.syncBubbleKeys();
    if (dig !== m.dig) { m.dig = dig; this.dirty = true; }
    // 鼠标停在它身上（气泡开着）时：歪头、一只手抬到下巴、头边冒个问号；按住拖动、换花球时不摆
    const wantCurious = (this.bubbleOpen || (onMascot && !pressing && !this.bubbleMuted)) && this.swapStart === 0 ? 1 : 0;
    let cq = m.curious + (wantCurious - m.curious) * 0.2;
    if (Math.abs(cq - wantCurious) < 0.01) cq = wantCurious;
    if (cq !== m.curious) { m.curious = cq; this.dirty = true; }
    if (cq > 0) {
      target.lean += 0.9 * cq;
      if (cq > 0.5 && !asleep) target.face = 2;
    }
    if (behind !== m.behind) { m.behind = behind; this.dirty = true; }
    // 被拖着走：量一下窗口这一刻的速度（只认右上角的移动），喂给「站不稳」的弹簧
    {
      const corner = { x: c.right, y: -c.top };          // y 改成往上为正，和 Mac 版一致
      const dtv = Math.min(Math.max(now - this.lastOriginAt, 1 / 120), 0.1);
      const moved = this.lastOriginAt > 0 && pressing && this.lastOrigin && !this.anim;
      const vx = moved ? (corner.x - this.lastOrigin.x) / dtv : 0, vy = moved ? (corner.y - this.lastOrigin.y) / dtv : 0;
      this.dragVX += (vx - this.dragVX) * 0.35; this.dragVY += (vy - this.dragVY) * 0.35;
      if (Math.abs(vx) + Math.abs(vy) > 12) this.lastMovedAt = now;
      this.lastOrigin = corner; this.lastOriginAt = now;
      this.wobble.step(this.dragVX, this.dragVY, pressing && now - this.lastMovedAt < 0.35, dtv);
    }
    // 喝咖啡：只在它真的在跳的时候（没被看着、没在换花球、没走开）
    const cheering = !resting && this.swapStart === 0 && this.awayState === 0;
    if (this.teaStart === 0 && cheering) {
      const loops = Math.floor(Math.max(0, now - this.cheerStart) / cheerRoutineLength);
      if (loops < this.teaLoopBase) this.teaLoopBase = loops;
      if (loops - this.teaLoopBase >= teaEveryLoops && now - this.lastActEnd > this.actGap) {
        this.teaStart = now; this.teaFrom = new Pose(m.pose); this.teaInRest = false; this.teaRestarted = false;
      }
    }
    // 休息模式下的咖啡：刚进入休息时先喝一杯再睡；睡着之后每隔一阵醒来喝一杯
    if (this.modeKnown && this.modeCheer !== this.lastModeCheer && !this.modeCheer) {
      if (this.coffeeDecided) this.coffeeDecided = false; else this.restCoffeeAt = now + 0.25;
    }
    this.coffeeDecided = false;
    this.lastModeCheer = this.modeCheer; this.modeKnown = true;
    if (this.teaStart === 0 && this.resting0 && this.swapStart === 0 && this.awayState === 0) {
      if (this.restCoffeeAt === 0) this.restCoffeeAt = now + 50 + Math.random() * 35;
      if (now >= this.restCoffeeAt) {
        if (now - this.lastActEnd < this.actGap) this.restCoffeeAt = now + 12 + Math.random() * 13;
        else { this.teaStart = now; this.teaFrom = new Pose(m.pose); this.teaInRest = true; this.teaRestarted = false; this.restCoffeeAt = 0; }
      }
    } else if (this.restCoffeeAt > 0 && now >= this.restCoffeeAt && (this.swapStart > 0 || this.awayState !== 0)) {
      this.restCoffeeAt = now + 12 + Math.random() * 13;
    }
    if (this.teaStart > 0) {
      const tf = teaFrame(now - this.teaStart, this.teaFrom);
      if (!this.teaInRest && this.resting0) { this.teaInRest = true; this.restCoffeeAt = 0; }
      if (this.swapPending) {
        // 喝到一半要换花球：等这一口放下，直接跳到「把杯子收到身后」那一段；手到了身后，就地开始换花球
        const tt = now - this.teaStart, putAway = teaSeconds - 1.5;
        if (tt < putAway && tf.sip < 0.05 && tf.thumb < 0.05) this.teaStart = now - putAway;
        else if (tt >= teaSeconds - 1.0) {
          this.swapPending = false;
          this.teaStart = 0; this.teaLoopBase = 0; this.teaRestarted = false;
          m.cup = false; m.sip = 0; m.thumb = 0; m.heldLeft = true;
          this.swapStart = now - swapIn * swapSeconds; this.swapFrom = new Pose(); this.swapRestarted = false;
          this.lastActEnd = now;
          this.dirty = true;
        }
      }
      if (tf.done || this.swapStart > 0 || this.awayState !== 0 || (this.teaInRest && !this.resting0)) {
        const finished = tf.done, handed = this.teaRestarted;
        if (finished) this.lastActEnd = now;
        this.teaStart = 0; this.teaLoopBase = 0; this.teaRestarted = false;
        m.cup = false; m.sip = 0; m.heldLeft = true; m.thumb = 0;
        if (!handed && (finished || !this.resting0)) { this.cheerBlendFrom = new Pose(m.pose); this.cheerBlendStart = now; }
        if (this.resting0) { if (finished) this.lastNearAt = now - 4.5; }
        else if (!handed) this.cheerStart = now;
        this.dirty = true;
      } else {
        if (tf.live > 0 && !this.teaRestarted) {
          this.teaRestarted = true; this.cheerBlendFrom = null;
          if (!resting) { this.cheerStart = now - cheerRejoinAt; target = cheerPose(Math.max(0, now - this.cheerStart)); }
        }
        target = tf.live > 0 ? tf.pose.mix(target, tf.live) : tf.pose;
        behind = tf.behind;
        const heldL = !tf.cup;
        if (tf.cup) { m.steam = ((now - this.teaStart) / 2.4) % 1; this.dirty = true; }
        if (tf.cup !== m.cup || tf.sip !== m.sip || heldL !== m.heldLeft || tf.thumb !== m.thumb) { m.cup = tf.cup; m.sip = tf.sip; m.heldLeft = heldL; m.thumb = tf.thumb; this.dirty = true; }
        if (behind !== m.behind) { m.behind = behind; this.dirty = true; }
      }
    }
    // 站不稳的反应叠在当前姿势上
    const fr = this.swapStart > 0 ? 0 : this.wobble.apply(target);
    if (Math.abs(fr - m.frown) > 0.004) { m.frown = fr; this.dirty = true; }
    // 「隐藏」的过场和它不在时的样子：整个接管姿势
    let av = newAway(), avOn = false;
    if (this.awayState === 1) {
      const t = now - this.awayStart;
      av = leaveFrame(t, this.awayFrom); avOn = true;
      if (t >= leaveSeconds) this.awayState = 2;
    }
    if (this.awayState === 2) {
      av = newAway(); av.fade = 0; av.held = false; av.loose = { ...loosePomSpot }; avOn = true;
      if (onMascotArea && this.inRect(mp, m.loosePomRect(this.mascotSide))) av.rot = 0.22 * Math.sin(now * 9);      // 鼠标指着花球时它轻轻晃，表示可以点
    } else if (this.awayState === 3) {
      const t = now - this.awayStart;
      av = returnFrame(t); avOn = true;
      if (av.held && !this.returnRestarted) {
        this.returnRestarted = true; this.cheerBlendFrom = null;
        if (!resting) { this.cheerStart = now - cheerRejoinAt; target = cheerPose(Math.max(0, now - this.cheerStart)); }
      }
      if (t >= returnSeconds) {
        this.awayState = 0; avOn = false; this.returnRestarted = false; this.lastActEnd = now;
        m.offsetX = 0; m.fade = 1; m.heldLeft = true; m.loosePom = null; m.isAway = false;
        this.dirty = true;
      }
    }
    if (avOn) {
      if (this.awayState !== 2) target = av.live > 0 ? av.pose.mix(target, av.live) : av.pose;
      m.offsetX = av.x; m.fade = av.fade; m.heldLeft = av.held; m.loosePom = av.loose; m.loosePomRot = av.rot;
      m.isAway = this.awayState === 2;
      if (this.awayState !== 2) m.gaze = { x: av.gazeX, y: av.gazeY };
      this.dirty = true;
    }
    target.blink = sleepyBlink || ((!resting || near) && now % 2.9 < 0.13);       // 每隔不到三秒眨一下眼
    if (this.awayState === 2) {
      // 它不在：人不画，姿势不用更新
    } else if (!samePose(target, m.pose)) { m.setPose(target); this.dirty = true; }
    else if (m.stepIdle()) this.dirty = true;
  },

  // ───────── 动作 ─────────

  toggleMini() {
    if (this.bubbleOpen) this.bubbleOpen = false;
    this.bubbleMuted = true;                 // 点它收起、展开之后，鼠标离开前不再冒气泡
    this.mini = !this.mini;
    Host.invoke('store_set', { key: 'mini', value: this.mini });
    if (this.mini) { this.closePage(); this.selected = null; this.board.detail = null; this.closing = false; }
    this.folding = this.mini && this.cheerStyle && this.shown;      // 收起时播一小段：面板缩成脚下的那块板
    this.foldE = 0;
    this.board.dropdown = null;
    this.board.hover(null);
    this.render();
    this.updateCheer();
    if (!this.mini) this.refresh();
  },

  selectTab(i) {
    const ids = this.tabIDs;
    if (i >= ids.length) return;
    // 花球跟随市场时，换到涨色不同的市场才背手换一副
    const goGreen = this.greenUpFor(ids[i]), now = performance.now() / 1000;
    this.coffeeDecided = true;
    if (this.tab !== ids[i] && goGreen !== this.mascot.greenUp && this.cfg.color && this.cfg.pomColor === 'auto' && this.cheerRunning && !this.mini) {
      const x = (now - this.swapStart) / swapSeconds;
      if (this.teaStart > 0) this.swapPending = true;
      else if (this.swapStart === 0) this.swapStart = now;
      else if (x > swapIn && x < swapOut) { this.swapStart = now - swapIn * swapSeconds; this.swapRestarted = false; }
      else if (x >= swapOut && x < 1) {
        this.swapStart = now - swapIn * (1 - (x - swapOut) / (1 - swapOut)) * swapSeconds;
        this.swapFrom = new Pose(this.mascot.pose);
        this.swapRestarted = false;
      }
    }
    this.tab = ids[i];
    Host.invoke('store_set', { key: 'tab', value: this.tab });
    this.refreshMode();
    this.selected = null;
    this.board.detail = null; this.closing = false;      // 换页时详情直接关掉，不播收起动画
    this.render();
    this.refresh();
  },

  setHovering(inside) {
    if (inside === this.hovering) return;
    this.hovering = inside;
    this.applyOpacity();
    this.syncCapture();
    if (!inside) { this.board.hover(null); this.dirty = true; }
    this.scheduleAutoClose();
    this.schedulePageClose();
    if (inside && Date.now() - this.lastFetchAt > 1000) this.refresh();
  },

  /** 窗口里的一点属于谁：气泡、拉拉队、看板（返回看板里的坐标），或者都不是 */
  locate(x, y) {
    const side = this.mascotSide, top = this.stageTop, s = this.uiScale, W = this.win.w;
    if (this.bubbleOpen && this.bubble.contains(x, y)) return { who: 'bubble' };
    if (this.mini && !this.cheerStyle) return x >= W - 38 && y < 38 ? { who: 'mascot' } : { who: null };
    if (this.mascotVisible && x >= W - side && y >= 0 && y < (this.mini ? side : top) && x < W) return { who: 'mascot' };
    if (this.mini || this.folding) return { who: null };
    const bx = W - this.cur.w;
    if (y >= top && x >= bx) return { who: 'board', p: { x: (x - bx) / s, y: (y - top) / s } };
    return { who: null };
  },
  boardPoint(x, y) { return { x: (x - (this.win.w - this.cur.w)) / this.uiScale, y: (y - this.stageTop) / this.uiScale }; },

  /** 在拉拉队那一块上松开（没拖动）：它不在时点花球叫它回来；不然展开 / 收起看板 */
  tapMascot(x, y) {
    if (!this.cheerStyle) { this.toggleMini(); return; }        // 笑脸：点它展开
    const m = this.mascot, mr = this.mascotRect, p = { x: x - mr.x, y: y - mr.y };
    if (m.isAway || this.awayState === 2) {
      if (this.inRect(p, m.loosePomRect(this.mascotSide))) this.startReturning();
      else if (!m.onBoard && this.inRect(p, m.pillRect(this.mascotSide), 3)) this.toggleMini();
      return;
    }
    this.toggleMini();
  },

  wire() {
    const b = this.board, c = this.canvas;
    b.onChange = () => { this.dirty = true; };
    b.onStartDrag = () => Host.invoke('start_drag');
    b.onAdd = () => this.addStock();
    b.onMenu = () => this.openMenu();
    b.onBack = () => this.closePage();
    b.onToggleMore = () => { this.detailMore = !this.detailMore; Host.invoke('store_set', { key: 'detailMore', value: this.detailMore }); this.render(); };
    b.onRemove = async () => {
      const raw = this.selected;
      if (!raw) return;
      const q = this.quotes[apiSymbol(raw)], name = this.cfg.aliases[raw] || (q ? this.displayName(q, apiSymbol(raw)) : raw);
      this.selected = null;
      if (await this.mutateStocks((all) => { for (let k = all.length - 1; k >= 0; k--) if (all[k] === raw) all.splice(k, 1); })) this.flash(T(`已移除「${name}」`, `Removed ${name}`));
      else this.flash(T('配置文件有误，没保存', 'Config file error. Not saved'));
    };
    b.onArrow = (d) => {
      const cur = this.selected, list = this.shownList;
      if (!cur) return;
      let i = list.indexOf(cur);
      if (i < 0) return;
      do { i += d; } while (i >= 0 && i < list.length && !this.quotes[apiSymbol(list[i])]);      // 跳过没有行情的行
      if (i < 0 || i >= list.length) return;                                                    // 到头了就停住
      this.selected = list[i];
      b.reveal(i); b.resetZoom();
      this.fetchMinutes(list[i], false);
      this.render(); this.scheduleAutoClose();
    };
    b.onHoverRow = (i) => {      // 鼠标在某一行停住 0.25 秒才预拉它的分时：点开时走势图直接出来，又不会因为划过一排就连发请求
      clearTimeout(this.hoverFetch);
      const list = this.shownList;
      if (i == null || i >= list.length) return;
      const raw = list[i];
      this.hoverFetch = setTimeout(() => this.fetchMinutes(raw, false), 250);
    };
    b.onCollapse = () => this.toggleMini();
    b.onQuit = () => Host.invoke('quit');
    b.onSelectTab = (i) => this.selectTab(i);
    b.onClickRow = (i) => {
      const list = this.shownList;
      if (i != null && i < list.length && this.quotes[apiSymbol(list[i])] && this.selected !== list[i]) {
        this.selected = list[i];
        b.reveal(i); b.resetZoom();
        this.fetchMinutes(list[i], false);
      } else this.selected = null;       // 再点一次同一行，或按 Esc，收起
      this.render(); this.scheduleAutoClose();
    };
    b.onReorder = (from, to) => {
      const list = this.shownList;
      if (from >= list.length || to >= list.length) return;
      const moving = list[from], target = list[to];
      this.edit((all) => {
        const i = all.indexOf(moving); if (i >= 0) all.splice(i, 1);
        const ti = all.indexOf(target);
        if (ti >= 0) all.splice(to > from ? ti + 1 : ti, 0, moving); else all.push(moving);
      });
    };
    b.onReorderTab = async (from, to) => {
      const ids = [...this.tabIDs];
      if (from >= ids.length || to >= ids.length || from === to) return;
      ids.splice(to, 0, ids.splice(from, 1)[0]);
      const order = [...ids, ...this.cfg.tabOrder.filter((x) => !ids.includes(x))];
      if (!(await this.mutateConfigObject((o) => { o.tabOrder = order; }))) this.flash(T('配置文件有误，没保存', 'Config file error. Not saved'));
    };
    const removeAll = (all, pred) => { for (let k = all.length - 1; k >= 0; k--) if (pred(all[k])) all.splice(k, 1); };
    b.onContextMenu = (row, p) => {
      const list = this.shownList;
      if (row == null || row >= list.length) { this.openMenu(); return; }          // 空白处右键：打开设置
      const raw = list[row], q = this.quotes[apiSymbol(raw)];
      const name = this.cfg.aliases[raw] || (q ? this.displayName(q, apiSymbol(raw)) : raw);
      const opts = [T('移除', 'Remove')];
      if (row > 0) opts.push(T('移到最前', 'Move to top'));
      b.dropSel = -1;
      b.dropdown = {
        options: opts, current: -1, anchor: { x: p.x, y: p.y + 2 },
        pick: async (i) => {
          if (i === 0) {
            if (await this.mutateStocks((all) => removeAll(all, (s) => s === raw))) this.flash(T(`已移除「${name}」`, `Removed ${name}`));
            else this.flash(T('配置文件有误，没保存', 'Config file error. Not saved'));
          } else this.edit((all) => { removeAll(all, (s) => s === raw); all.unshift(raw); });
        },
      };
      this.dirty = true;
    };
    b.onTabMenu = (i, p) => {
      const ids = this.tabIDs;
      if (i >= ids.length || ids.length <= 1) return;
      const id = ids[i], name = tabNames()[id] || id;
      const n = this.allStocks.filter((s) => tabOf(s) === id).length;
      const anchor = { x: p.x, y: p.y + 2 };
      b.dropSel = -1;
      b.dropdown = {
        options: [T(`移除${name}`, `Remove ${name}`)], current: -1, anchor,
        pick: () => setTimeout(() => {
          b.dropSel = -1;
          b.dropdown = {
            options: [T(`确认移除 ${n} 只`, `Remove ${n} stocks`), T('取消', 'Cancel')], current: -1, anchor,
            pick: async (k) => {
              if (k !== 0) return;
              if (await this.mutateStocks((all) => removeAll(all, (s) => tabOf(s) === id))) this.flash(T(`已移除${name}`, `Removed ${name}`));
              else this.flash(T('配置文件有误，没保存', 'Config file error. Not saved'));
            },
          };
          this.dirty = true;
        }, 0),
      };
      this.dirty = true;
    };

    // 鼠标
    const pos = (e) => { const r = c.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const browserCursor = (e, down) => {        // 用浏览器打开时：页面自己的鼠标就是唯一的鼠标
      if (Host.real) return;
      const { x, y } = pos(e);
      this.cursor = { ...this.cursor, x, y, down };
    };
    document.addEventListener('pointermove', (e) => browserCursor(e, (e.buttons & 1) === 1));
    c.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      browserCursor(e, true);
      c.setPointerCapture(e.pointerId);
      const { x, y } = pos(e), at = this.locate(x, y);
      if (at.who === 'board') b.mouseDown(at.p);
      else if (at.who === 'mascot') this.press = { x, y, moved: false };
      else if (at.who === 'bubble') { this.bubblePress = this.bubble.rowAt(x, y); this.bubble.pressed = this.bubblePress; this.dirty = true; }
    });
    c.addEventListener('pointermove', (e) => {
      const { x, y } = pos(e), at = this.locate(x, y);
      if (!Host.real) this.setHovering(this.mouseInside() || (e.buttons & 1) === 1);
      if (this.press) {
        if (!this.press.moved && (Math.abs(x - this.press.x) > 3 || Math.abs(y - this.press.y) > 3)) {
          this.press.moved = true; Host.invoke('start_drag');       // 按住拉拉队拖：挪窗口
        }
        return;
      }
      if (this.bubblePress != null) {
        if (this.bubble.rowAt(x, y) !== this.bubblePress) { this.bubble.pressed = null; this.dirty = true; }
        return;
      }
      if (e.buttons & 1) { b.mouseDrag(this.boardPoint(x, y)); return; }
      b.hover(at.who === 'board' ? at.p : null);
    });
    c.addEventListener('pointerup', (e) => {
      if (e.button !== 0) return;
      browserCursor(e, false);
      const { x, y } = pos(e);
      if (this.press) {
        const tap = !this.press.moved;
        this.press = null;
        if (tap && this.locate(x, y).who === 'mascot') this.tapMascot(x, y);
        return;
      }
      if (this.bubblePress != null) {
        const k = this.bubblePress; this.bubblePress = null;
        if (this.bubble.pressed === k && this.bubble.rowAt(x, y) === k) {
          setTimeout(() => { this.bubble.pressed = null; this.dirty = true; this.pickBubble(k); }, 90);      // 按下的样子多留一瞬，看得出点中了
        } else { this.bubble.pressed = null; this.dirty = true; }
        return;
      }
      b.mouseUp(this.boardPoint(x, y), e.detail || 1);
    });
    c.addEventListener('pointercancel', () => {
      this.press = null; this.bubblePress = null; this.bubble.pressed = null;
      b.downAt = null; b.dragFrom = null; b.dragTo = null; b.tabDragFrom = null; b.tabDragTo = null; b.dragging = false; this.dirty = true;
    });
    c.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const { x, y } = pos(e), at = this.locate(x, y);
      if (at.who === 'board') b.rightClick(at.p);
    });
    c.addEventListener('wheel', (e) => {
      const { x, y } = pos(e), at = this.locate(x, y);
      if (at.who !== 'board') return;
      const k = e.deltaMode === 1 ? b.layout().rowH : 1;
      if (b.wheel(e.deltaY * k / this.uiScale, at.p, e.deltaX * k / this.uiScale, e.ctrlKey)) e.preventDefault();
    }, { passive: false });
    document.addEventListener('pointerleave', () => { if (!Host.real) { this.cursor = { ...this.cursor, x: -9999, y: -9999, down: false }; this.setHovering(false); } });
    window.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.altKey || e.metaKey) { if (e.ctrlKey && (e.key === '=' || e.key === '-' || e.key === '0')) e.preventDefault(); return; }    // 不让网页自己缩放
      if (e.isComposing) return;            // 正在用输入法打字
      const inSearch = document.activeElement === this.searchInput;
      if (inSearch) {
        const n = b.pageRows.filter((r) => r.action).length;
        if (e.key === 'ArrowDown') { if (n) { b.keySel = (b.keySel + 1) % n; this.dirty = true; } e.preventDefault(); }
        else if (e.key === 'ArrowUp') { if (n) { b.keySel = (b.keySel + n - 1) % n; this.dirty = true; } e.preventDefault(); }
        else if (e.key === 'Enter') { const i = b.keyRow; if (i != null) b.pageRows[i].action(); e.preventDefault(); }
        else if (e.key === 'Escape') { this.closePage(); e.preventDefault(); }
        return;
      }
      if (b.keyDown(e.key)) e.preventDefault();
    });
    this.searchInput.addEventListener('input', () => this.searchChanged(this.searchInput.value));

    // 外壳发来的事
    Host.listen('cursor', (p) => {
      this.cursor = p;
      this.setHovering(this.mouseInside() || (p.down && this.hovering));
    });
    Host.listen('pointer', (inside) => { if (!inside) this.board.hover(null); this.dirty = true; });
    Host.listen('shown', (shown) => {
      this.shown = shown;
      if (shown) { this.render(); this.refresh(); this.dirty = true; }
      this.updateCheer();
    });
    Host.listen('toggle-board', (wasShown) => {      // Ctrl+Alt+D：藏着的时候先叫出来；叫出来已经是展开的就够了
      if (!wasShown && !this.mini) return;
      this.toggleMini();
    });
    Host.listen('bubble-key', (letter) => {          // 气泡开着时按 C / R / H：和点一下一样亮一下再执行
      if (!this.bubbleOpen) return;
      const item = { C: 0, R: 1, H: 2 }[letter];
      if (item == null) return;
      this.bubble.pressed = item; this.dirty = true;
      setTimeout(() => { this.bubble.pressed = null; this.dirty = true; this.pickBubble(item); }, 90);
    });
    const watchDpr = () => {
      matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener('change', () => { this.win = { w: 0, h: 0 }; this.lastFrameKey = ''; this.applyWindow(); watchDpr(); }, { once: true });
    };
    watchDpr();
  },
};

window.addEventListener('DOMContentLoaded', () => App.start());
