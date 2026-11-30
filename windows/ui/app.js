// 主程序：相当于 Mac 版的 AppDelegate。管配置、行情刷新、哪一页、收起展开，把看板和拉拉队画到同一块画布上。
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
  lastFrame: null,           // 上次告诉外壳的窗口大小
  lastRects: '',
  captureOn: null,
  board: new Board(),
  mascot: new Mascot(),
  canvas: null, g: null,
  stage: { w: 0, h: 0 },
  press: null,               // 在拉拉队身上按下：{x, y, moved}

  // ───────── 尺寸 ─────────
  get cheerStyle() { return this.cfg.miniStyle !== 'face'; },
  get uiScale() { return { s: 0.9, l: 1.2, xl: 1.4 }[this.cfg.uiSize] || 1; },
  get mascotSide() { return { s: 68, l: 112 }[this.cfg.mascotSize] || 88; },
  get stageTop() { return this.cheerStyle ? Math.floor(this.mascotSide * 33 / 38) : 0; },

  // ───────── 列表 ─────────
  get allStocks() { return this.cfg.stocks.slice(0, maxStocks); },
  /** 有股票的市场才有标签页 */
  get tabIDs() { return this.cfg.tabOrder.filter((id) => this.allStocks.some((s) => tabOf(s) === id)); },
  /** 当前这一页显示的股票 */
  get shownList() {
    const ids = this.tabIDs, cur = ids.includes(this.tab) ? this.tab : (ids[0] || 'a');
    return this.allStocks.filter((s) => tabOf(s) === cur);
  },
  displayName(q, key) {
    const en = q.f[46] || '';
    const m = Market.of(key);
    if (lang === 'en' && (m === 'hk' || m === 'us') && en && /^[\x00-\x7f]+$/.test(en) && Number.isNaN(Number(en))) return en;
    return q.name;
  },
  /** 国际金价、银价按汇率折成元/克（只要汇率在） */
  inGrams(q, key) {
    const rate = this.quotes.whUSDCNY && this.quotes.whUSDCNY.price;
    if (!['hf_XAU', 'hf_GC', 'hf_XAG', 'hf_SI'].includes(key) || !rate) return q;
    const k = rate / 31.1035;
    return makeQuote({ ...q, price: q.price * k, prevClose: q.prevClose * k, open: q.open * k, high: q.high * k, low: q.low * k, unit: '元/克' });
  },

  // ───────── 启动 ─────────
  async start() {
    this.canvas = document.getElementById('stage');
    this.g = this.canvas.getContext('2d');
    const st = (await Host.invoke('store_get')) || {};
    this.tab = typeof st.tab === 'string' ? st.tab : 'a';
    this.mini = st.mini === true;
    const file = await Host.invoke('config_read');
    this.applyConfigText(file && file.text, file && file.mtime);
    for (const id of ['a', 'hk', 'us']) {        // 先把上次存的行情读出来，小窗一出现就有数，不用等网络
      const t = await Host.invoke('cache_read', { name: id });
      if (t) Object.assign(this.quotes, parseQuotes(t));
    }
    this.wire();
    this.render();
    this.refresh();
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
    this.mascot.cfg = this.cfg;
    const every = this.cfg.refreshSeconds * 1000;
    if (every !== this.timerEvery) {
      clearInterval(this.timer);
      this.timer = setInterval(() => this.refresh(true), every);
      this.timerEvery = every;
    }
    this.syncCapture();
  },

  /** 截图和屏幕共享里看不见：配置里打开后，只有鼠标停在上面时才看得到（和 Mac 版一样） */
  syncCapture() {
    const on = this.cfg.hideFromScreenShare && !this.hovering;
    if (on !== this.captureOn) { this.captureOn = on; Host.invoke('set_capture_hidden', { on }); }
  },

  // ───────── 行情 ─────────

  /** auto = 定时器触发的那种。鼠标移上来、换标签、改了列表这些主动的操作不受下面的限速 */
  async refresh(auto = false) {
    const mt = await Host.invoke('config_mtime');
    if (!mt || mt !== this.configMTime) {       // 配置文件没改过就不重新读、不重新应用
      const file = await Host.invoke('config_read');
      this.applyConfigText(file && file.text, file && file.mtime);
    }
    // 隐藏或收起时不联网：没人看，也少留痕迹
    if (!this.shown || this.mini) { this.render(); return; }
    if (this.fetching && auto) return;
    const list = this.shownList;
    if (auto) {
      // 这一页的市场没在交易时，价格不会变：定时的那种刷新放慢到一分钟一次
      const mk = this.tab === 'us' ? 'us' : (this.tab === 'hk' ? 'hk' : 'aStock');
      const hasCmdty = list.some((s) => isValidCode(s) && Market.of(apiSymbol(s)) === 'cmdty') && Market.status('cmdty')[1];
      if (!Market.status(mk)[1] && !hasCmdty && Date.now() - this.lastFetchAt < 60e3) return;
    }
    const symbols = [...new Set(list.filter(isValidCode).map(apiSymbol))];
    // 这一页里有黄金、白银、原油相关的产品时，顺带把对应的国际价格一起问回来（同一个请求，不多发）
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
    if (ok && Date.now() - this.cacheSavedAt > 20e3) {      // 存一份，下次启动先显示它
      this.cacheSavedAt = Date.now();
      Host.invoke('cache_write', { name: tab, text });
    }
    this.failed = !ok;
    if (ok) { this.everLoaded = true; this.lastOK = new Date(); }
    Object.assign(this.quotes, parsed);
    this.render();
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

  /** 标题条上临时显示几秒的一句话 */
  flash(text) {
    this.flashText = text;
    clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => { this.flashText = null; this.render(); }, 4000);
    this.render();
  },

  // ───────── 改配置文件（增删、排序都是直接改 config.json 里的列表） ─────────

  /** 读出配置 → 改 → 写回。配置格式有误时不动文件，返回 false */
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

  // ───────── 界面 ─────────

  render() {
    const list = this.shownList, rows = [];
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
      if (!q.live) {      // 开盘前 / 停牌：现价是 0，只显示昨收，不算涨跌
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
    b.greenUp = this.tab === 'us' ? this.cfg.usGreenUp : this.cfg.upColor === 'green';
    b.status = this.statusText();
    b.setRows(rows);
    this.mascot.greenUp = b.greenUp;
    this.mascot.onBoard = !this.mini;
    this.layoutStage();
    this.dirty = true;
  },

  /** 算窗口该多大，告诉外壳；顺便告诉外壳哪些地方有内容（其余地方鼠标点穿） */
  layoutStage() {
    const side = this.mascotSide, top = this.stageTop, s = this.uiScale;
    let w, h;
    if (this.mini) { w = side; h = side; }
    else {
      const bs = this.board.size();
      w = Math.ceil(bs.w * s); h = Math.ceil(bs.h * s) + top;
    }
    this.stage = { w, h };
    const dpr = window.devicePixelRatio || 1;
    const c = this.canvas;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
      c.style.width = w + 'px'; c.style.height = h + 'px';
    }
    const key = `${w}x${h}`;
    if (key !== this.lastFrame) {
      this.lastFrame = key;
      Host.invoke('set_frame', { w, h });
    }
    const rects = this.mini ? [[0, 0, side, side]] : [[0, top, w, h - top], [w - side, 0, side, top]];
    const rk = JSON.stringify(rects);
    if (rk !== this.lastRects) { this.lastRects = rk; Host.invoke('set_hit_rects', { rects }); }
    if (!this.readyShown) { this.readyShown = true; Host.invoke('show_ready'); }
    this.applyOpacity();
  },

  applyOpacity() {
    const c = this.cfg;
    const a = this.hovering ? c.hoverOpacity : (this.mini ? Math.max(c.opacity, 0.8) : c.opacity);
    this.canvas.style.opacity = String(a);
  },

  draw() {
    const g = this.g, dpr = window.devicePixelRatio || 1, { w, h } = this.stage;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const side = this.mascotSide, top = this.stageTop, s = this.uiScale;
    if (!this.mini) {
      g.save();
      g.translate(0, top); g.scale(s, s);
      this.board.draw(g, w / s, (h - top) / s);
      g.restore();
    }
    if (this.cheerStyle) {
      g.save();
      g.translate(w - side, 0);
      this.mascot.draw(g, side);
      g.restore();
    }
  },

  /** 每一帧：拉拉队呼吸（会跳的那一套在下一批加上），有变化就重画 */
  frame(t) {
    requestAnimationFrame((tt) => this.frame(tt));
    if (!this.shown) return;
    if (this.lastTick && t - this.lastTick < 1000 / 31) return;     // 和 Mac 版一样，一秒 30 拍
    this.lastTick = t;
    if (this.cheerStyle) { this.mascot.setPose(Pose.resting(t / 1000, false)); this.dirty = true; }
    if (this.dirty) { this.dirty = false; this.draw(); }
  },

  // ───────── 动作 ─────────

  toggleMini() {
    this.mini = !this.mini;
    Host.invoke('store_set', { key: 'mini', value: this.mini });
    this.board.dropdown = null;
    this.board.hover(null);
    this.render();
    if (!this.mini) this.refresh();
  },

  selectTab(i) {
    const ids = this.tabIDs;
    if (i >= ids.length) return;
    this.tab = ids[i];
    Host.invoke('store_set', { key: 'tab', value: this.tab });
    this.render();
    this.refresh();
  },

  setHovering(inside) {
    if (inside === this.hovering) return;
    this.hovering = inside;
    this.applyOpacity();
    this.syncCapture();
    if (!inside) { this.board.hover(null); this.mascot.pillHot = false; this.dirty = true; }
    if (inside && Date.now() - this.lastFetchAt > 1000) this.refresh();      // 鼠标一移上来就拉最新的
  },

  /** 窗口里的一点属于谁：看板（返回看板里的坐标）、拉拉队，或者都不是 */
  locate(x, y) {
    const side = this.mascotSide, top = this.stageTop, s = this.uiScale, { w } = this.stage;
    if (this.mini) return x >= 0 && y >= 0 && x < side && y < side ? { who: 'mascot' } : { who: null };
    if (y >= top) return { who: 'board', p: { x: x / s, y: (y - top) / s } };
    if (this.cheerStyle && x >= w - side) return { who: 'mascot' };
    return { who: null };
  },

  wire() {
    const b = this.board, c = this.canvas;
    b.onChange = () => { this.dirty = true; };
    b.onStartDrag = () => Host.invoke('start_drag');
    b.onAdd = () => this.flash(T('「添加」下一版就有', 'Adding stocks: coming soon'));
    b.onMenu = () => this.flash(T('「设置」下一版就有', 'Settings: coming soon'));
    b.onCollapse = () => this.toggleMini();
    b.onQuit = () => Host.invoke('quit');
    b.onSelectTab = (i) => this.selectTab(i);
    b.onClickRow = (i) => { if (i < this.shownList.length) this.flash(T('详情下一版就有', 'Details: coming soon')); };
    b.onReorder = (from, to) => {
      const list = this.shownList;
      if (from >= list.length || to >= list.length) return;
      const moving = list[from], target = list[to];
      // 只在当前这一页里换位置：在整份列表里把它挪到目标那只的前面或后面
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
      const order = [...ids, ...this.cfg.tabOrder.filter((x) => !ids.includes(x))];      // 现在没有股票的市场排在后面
      if (!(await this.mutateConfigObject((o) => { o.tabOrder = order; }))) this.flash(T('配置文件有误，没保存', 'Config file error. Not saved'));
    };
    b.onContextMenu = (row, p) => {
      const list = this.shownList;
      if (row == null || row >= list.length) return;          // 空白处右键：Mac 版是打开设置，下一版加上
      const raw = list[row];
      const q = this.quotes[apiSymbol(raw)];
      const name = this.cfg.aliases[raw] || (q ? this.displayName(q, apiSymbol(raw)) : raw);
      const opts = [T('移除', 'Remove')];
      if (row > 0) opts.push(T('移到最前', 'Move to top'));
      b.dropSel = -1;
      b.dropdown = {
        options: opts, current: -1, anchor: { x: p.x, y: p.y + 2 },
        pick: async (i) => {
          if (i === 0) {
            if (await this.mutateStocks((all) => { for (let k = all.length - 1; k >= 0; k--) if (all[k] === raw) all.splice(k, 1); })) this.flash(T(`已移除「${name}」`, `Removed ${name}`));
            else this.flash(T('配置文件有误，没保存', 'Config file error. Not saved'));
          } else this.edit((all) => { for (let k = all.length - 1; k >= 0; k--) if (all[k] === raw) all.splice(k, 1); all.unshift(raw); });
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
        pick: () => setTimeout(() => {       // 这一页的股票会一起移除，所以再确认一次
          b.dropSel = -1;
          b.dropdown = {
            options: [T(`确认移除 ${n} 只`, `Remove ${n} stocks`), T('取消', 'Cancel')], current: -1, anchor,
            pick: async (k) => {
              if (k !== 0) return;
              if (await this.mutateStocks((all) => { for (let j = all.length - 1; j >= 0; j--) if (tabOf(all[j]) === id) all.splice(j, 1); })) this.flash(T(`已移除${name}`, `Removed ${name}`));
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
    c.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      c.setPointerCapture(e.pointerId);
      const { x, y } = pos(e), at = this.locate(x, y);
      if (at.who === 'board') b.mouseDown(at.p);
      else if (at.who === 'mascot') this.press = { x, y, moved: false };
    });
    c.addEventListener('pointermove', (e) => {
      const { x, y } = pos(e), at = this.locate(x, y);
      if (!Host.real) this.setHovering(at.who != null || (e.buttons & 1) === 1);
      if (this.press) {
        if (!this.press.moved && (Math.abs(x - this.press.x) > 3 || Math.abs(y - this.press.y) > 3)) {
          this.press.moved = true; Host.invoke('start_drag');       // 按住拉拉队拖：挪窗口
        }
        return;
      }
      if (e.buttons & 1) { const s = this.uiScale; b.mouseDrag({ x: x / s, y: (y - this.stageTop) / s }); return; }
      b.hover(at.who === 'board' ? at.p : null);
      if (this.mini) {
        const r = this.mascot.pillRect(this.mascotSide);
        const hot = x >= r.x - 3 && x < r.x + r.w + 3 && y >= r.y - 3 && y < r.y + r.h + 3;
        if (hot !== this.mascot.pillHot) { this.mascot.pillHot = hot; this.dirty = true; }
      }
    });
    c.addEventListener('pointerup', (e) => {
      if (e.button !== 0) return;
      const { x, y } = pos(e);
      if (this.press) {
        const tap = !this.press.moved;
        this.press = null;
        if (tap && this.locate(x, y).who === 'mascot') this.toggleMini();     // 点拉拉队（或它脚下的板）：展开 / 收起看板
        return;
      }
      const s = this.uiScale;
      b.mouseUp({ x: x / s, y: (y - this.stageTop) / s });
    });
    c.addEventListener('pointercancel', () => { this.press = null; b.downAt = null; b.dragFrom = null; b.dragTo = null; b.tabDragFrom = null; b.tabDragTo = null; b.dragging = false; this.dirty = true; });
    c.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const { x, y } = pos(e), at = this.locate(x, y);
      if (at.who === 'board') b.rightClick(at.p);
    });
    c.addEventListener('wheel', (e) => {
      const at = this.locate(...Object.values(pos(e)));
      if (at.who !== 'board') return;
      const dy = e.deltaMode === 1 ? e.deltaY * b.layout().rowH : e.deltaY;
      if (b.wheel(dy / this.uiScale)) e.preventDefault();
    }, { passive: false });
    c.addEventListener('pointerleave', () => { if (!Host.real) this.setHovering(false); });
    window.addEventListener('contextmenu', (e) => e.preventDefault());

    // 外壳发来的事
    Host.listen('pointer', (inside) => this.setHovering(inside));
    Host.listen('shown', (shown) => {
      this.shown = shown;
      if (shown) { this.render(); this.refresh(); this.dirty = true; }
    });
    Host.listen('toggle-board', (wasShown) => {      // Ctrl+Alt+D：藏着的时候先叫出来；叫出来已经是展开的就够了
      if (!wasShown && !this.mini) return;
      this.toggleMini();
    });
    const watchDpr = () => {
      matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener('change', () => { this.lastFrame = null; this.render(); watchDpr(); }, { once: true });
    };
    watchDpr();
  },
};

window.addEventListener('DOMContentLoaded', () => App.start());
