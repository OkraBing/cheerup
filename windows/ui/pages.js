// 小窗里的页面：设置、添加（搜索）、第一次打开时的引导。都在小窗这一块里完成，不另开窗口。照 Mac 版搬。
'use strict';

Object.assign(App, {
  menuOpen: null, confirmReset: false, pageIdle: null,
  lastHits: [], adding: false, searchSeq: 0, searchTimer: null,
  guideStep: 0, guideMarkets: new Set(['a']), guidePicked: [], guideReplaces: false,
  autostartOn: false,

  setPage(p, title, rows, { foot = '', nav = [], dots = null, minRows = 0 } = {}) {
    this.selected = null; this.board.detail = null; this.closing = false;
    if (this.mini) { this.mini = false; Host.invoke('store_set', { key: 'mini', value: false }); }
    if (!this.shown) Host.invoke('show_ready');
    const b = this.board;
    b.dropdown = null; b.pageAction = null;
    b.page = p; b.pageTitle = title; b.pageRows = rows; b.pageFoot = foot; b.pageFootAccent = false;
    b.pageNav = nav; b.pageDots = dots; b.pageMinRows = minRows;
    this.render();
  },

  closePage() {
    const b = this.board;
    if (b.page === 'list') return;
    b.page = 'list'; b.pageRows = []; b.pageNav = []; b.pageFoot = ''; b.pageDots = null; b.pageMinRows = 0;
    b.keyNav = false; b.dropdown = null; b.pageAction = null;
    clearTimeout(this.searchTimer);
    this.searchInput.value = '';
    this.render(); this.refresh();
  },

  /** 设置页和详情一样是「临时翻出来看一眼」的东西：鼠标离开几秒自己收回 */
  schedulePageClose() {
    clearTimeout(this.pageIdle); this.pageIdle = null;
    if (this.board.page !== 'menu' || this.hovering || this.cfg.detailAutoCloseSeconds <= 0) return;
    this.pageIdle = setTimeout(() => { if (!this.hovering && this.board.page === 'menu') this.closePage(); }, this.cfg.detailAutoCloseSeconds * 1000);
  },

  // ───────── 设置 ─────────

  async openMenu(row = null, keepOpen = false) {
    if (this.board.page === 'menu' && row == null && !keepOpen) { this.closePage(); return; }
    if (!keepOpen) { this.menuOpen = null; this.confirmReset = false; }
    this.autostartOn = !!(await Host.invoke('autostart_get'));
    const rows = [];
    const reopen = () => { this.board.page = 'list'; this.openMenu(row, true); };
    // 设置项：名称在左，当前值在右。点一下在这一行下面展开选项，再点某个选项才生效
    const setting = (title, current, options, apply) => {
      const idx = rows.length;
      const cur = Math.max(0, options.findIndex((o) => o[0] === current));
      rows.push({
        text: title, right: options[cur][1] + '  ▾',
        action: () => {
          this.board.dropSel = cur;
          this.board.dropdown = { row: idx, options: options.map((o) => o[1]), current: cur, anchor: null, pick: async (i) => { if (i !== cur) await apply(options[i][0]); reopen(); } };
          this.dirty = true;
        },
      });
    };
    const set = (key, v) => this.mutateConfigObject((o) => { o[key] = v; });
    // 第一组：界面本身（大小、语言）
    setting(T('界面大小', 'Interface size'), this.cfg.uiSize, [['s', T('小', 'Small')], ['m', T('中', 'Medium')], ['l', T('大', 'Large')], ['xl', T('特大', 'Extra large')]], (v) => set('uiSize', v));
    setting(T('语言', 'Language'), lang, [['zh', '中文'], ['en', 'English']], (v) => set('language', v));
    rows.push({ sep: true });
    // 第二组：拉拉队（大小、花球、作息）
    if (this.cfg.miniStyle !== 'face') {
      setting(T('拉拉队大小', 'Cheerleader size'), this.cfg.mascotSize, [['s', T('小', 'Small')], ['m', T('中', 'Medium')], ['l', T('大', 'Large')]], (v) => set('mascotSize', v));
      setting(T('花球配色', 'Pom-pom color'), this.cfg.pomColor === 'white' ? 'auto' : this.cfg.pomColor,
        [['auto', T('跟随市场', 'Match market')], ['red', T('红', 'Red')], ['green', T('绿', 'Green')], ['yellow', T('黄', 'Yellow')], ['blue', T('蓝', 'Blue')]], (v) => set('pomColor', v));
      setting(T('拉拉队作息', 'Cheerleader hours'), this.cfg.restSchedule,
        [['auto', T('跟随当前市场', 'Match market')], ['a', T('跟随 A 股', 'China')], ['hk', T('跟随港股', 'Hong Kong')], ['us', T('跟随美股', 'US')], ['never', T('永不休息', 'Never rests')]],
        async (v) => { await set('restSchedule', v); this.refreshMode(); });
      rows.push({ sep: true });
    }
    // 第三组：程序（开机时打开、恢复默认、退出）
    setting(T('开机时打开', 'Open at startup'), this.autostartOn ? 'on' : 'off', [['on', T('开', 'On')], ['off', T('关', 'Off')]], async (v) => {
      try { await Host.invoke('autostart_set', { on: v === 'on' }); } catch (e) { this.flash(T('没设置成功', 'Could not change it')); }
    });
    // 恢复默认设置：要点两次才生效，免得误触
    const confirming = this.confirmReset;
    rows.push({
      text: confirming ? T('再点一次确认恢复', 'Click again to restore') : T('恢复默认设置', 'Restore default settings'), check: confirming ? true : undefined,
      action: async () => {
        if (confirming) {
          this.confirmReset = false;
          // 拉拉队和外观的设置回到默认；自选股、别名、语言不动
          const keep = ['stocks', 'aliases', 'language'];
          await this.mutateConfigObject((o) => { for (const k of Object.keys(o)) if (!keep.includes(k)) delete o[k]; });
          this.marketCheckedAt = 0;
          this.flash(T('已恢复默认', 'Defaults restored'));
        } else this.confirmReset = true;
        reopen();
      },
    });
    rows.push({ text: T('退出 CheerUp', 'Quit CheerUp'), action: () => Host.invoke('quit') });
    this.setPage('menu', T('设置', 'Settings'), rows);
    this.schedulePageClose();
  },

  // ───────── 添加 ─────────

  addStock() {
    if (this.board.page === 'add') { this.closePage(); return; }
    this.lastHits = [];
    this.searchInput.value = '';
    this.board.keySel = 0;
    this.setPage('add', T('添加', 'Add'), [], { minRows: 6 });
    this.searchInput.focus();
  },

  searchChanged(text) {
    clearTimeout(this.searchTimer);
    this.searchSeq++;
    this.board.keySel = 0;
    if (this.board.page !== 'add') return;
    const cq = cleanQuery(text);
    if (!cq) {
      this.lastHits = [];
      this.showHits(text.trim() ? T('只能搜名称、拼音或代码', 'Search by name or ticker only') : '');
      return;
    }
    const mine = this.searchSeq;
    if (!this.lastHits.length) this.showHits(T('搜索中…', 'Searching…'));
    this.searchTimer = setTimeout(() => {      // 停手一小会儿再搜，别每个字母都发请求
      this.runSearch(cq.q, cq.market, text.trim(), (hits, foot) => {
        if (this.searchSeq !== mine || this.board.page !== 'add') return;     // 旧结果回来晚了就丢掉
        this.lastHits = hits.slice(0, 6);
        this.board.keySel = 0;
        const allListed = this.lastHits.length > 0 && this.lastHits.every((h) => this.isListed(h));
        this.showHits(allListed ? T('已经在列表里了', 'Already in your list') : foot);
      });
    }, 220);
  },

  async searchStocks(q, query, market) {
    let text = null;
    try { text = await Host.invoke('http_get', { url: 'https://smartbox.gtimg.cn/s3/?v=2&t=all&q=' + encodeURIComponent(q) }); } catch (e) { text = null; }
    return { hits: text ? parseSearch(text, query, market) : [], ok: !!text && text.includes('v_hint') };
  },

  /** 直接问行情接口。返回 null 表示没连上 */
  async fetchQuotes(keys) {
    try { return parseQuotes(await Host.invoke('http_get', { url: 'https://qt.gtimg.cn/q=' + keys.join(',') })); } catch (e) { return null; }
  },

  /** 一次完整的搜索，带三层兜底：搜索接口 → 像代码就直接问行情接口 → 名称去掉最后一个字再搜 */
  async runSearch(q, market, shown, done) {
    const pick = T('↑↓ 选择，回车添加', '↑↓ to select, Enter to add');
    const idx = indexHits(shown, market);
    const { hits, ok } = await this.searchStocks(q, q, market);
    const seen = new Set();
    const merged = idx.concat(hits).filter((h) => { const k = apiSymbol(h.code); if (seen.has(k)) return false; seen.add(k); return true; });
    if (merged.length) { done(merged, pick); return; }
    const cands = codeCandidates(q).filter((c) => !market || c.startsWith(market) || (c.startsWith('r_hk') && market === 'hk'));
    if (cands.length) {
      const quotes = await this.fetchQuotes(cands);
      if (quotes) {
        const found = cands.map((key) => {
          const quote = quotes[key];
          if (!quote || !(quote.prevClose > 0 || quote.price > 0)) return null;
          const mk = Market.of(key);
          const short = mk === 'us' ? key.slice(2) : quote.code;
          const code = mk === 'hk' ? 'hk' + quote.code : (mk === 'us' ? key : (apiSymbol(quote.code) === key ? quote.code : key));
          const tag = mk === 'hk' ? T('港股', 'HK') : (mk === 'us' ? T('美股', 'US') : (key.startsWith('sh') ? T('沪', 'SH') : (key.startsWith('sz') ? T('深', 'SZ') : T('北', 'BJ'))));
          return { code, name: this.displayName(quote, key), shortCode: short, market: tag, tag: (quote.f[61] || '').includes('ZS') ? T('指数', 'Index') : tag };
        }).filter(Boolean);
        if (found.length) { done(found, pick); return; }
      }
    }
    if (!ok) { done([], T('没连上网络', 'No connection')); return; }
    // 名称去掉最后一个字再搜（多半是打错了一个字），最多试两次
    let word = q;
    for (let tries = 2; tries > 0; tries--) {
      const cjk = Array.from(word).some((c) => c.codePointAt(0) >= 0x2E80);
      if (Array.from(word).length <= (cjk ? 1 : 3)) break;
      word = Array.from(word).slice(0, -1).join('');
      const r = await this.searchStocks(word, word, market);
      if (r.hits.length) { done(r.hits, T(`没找到「${shown}」，相近的有`, `No “${shown}”. Similar:`)); return; }
    }
    done([], T(`没找到「${shown}」`, `No results for “${shown}”`));
  },

  isListed(h) { return this.cfg.stocks.some((s) => isValidCode(s) && apiSymbol(s) === apiSymbol(h.code)); },

  /** 把搜索结果画成和股票列表一样的行：名称在左，代码和市场在右 */
  showHits(foot, accent = false) {
    this.board.pageRows = this.lastHits.map((h) => {
      const listed = this.isListed(h);
      return { text: h.name, right: listed ? T('已添加', 'Added') : `${h.shortCode}  ${h.tag || h.market}`, dim: listed, action: listed || this.adding ? null : () => this.addHit(h) };
    });
    this.board.pageFoot = foot; this.board.pageFootAccent = accent;
    this.render();
  },

  /** 加进列表之前先确认这只真的有行情：搜索结果里偶尔有已退市、长期停牌的 */
  async addHit(h) {
    if (this.isListed(h)) { this.showHits(T(`「${h.name}」已经在列表里`, `${h.name} is already listed`), true); return; }
    if (this.cfg.stocks.length >= maxStocks) { this.showHits(T(`最多 ${maxStocks} 只，先移除几只`, `Limit is ${maxStocks}. Remove some first`), true); return; }
    if (this.adding) return;
    this.adding = true;
    this.showHits(T(`正在确认「${h.name}」…`, `Checking ${h.name}…`));
    const key = apiSymbol(h.code);
    const quotes = await this.fetchQuotes([key]);
    this.adding = false;
    if (this.board.page !== 'add') return;
    if (!quotes) { this.showHits(T('没连上网络，没添加', 'No connection. Not added'), true); return; }
    const q = quotes[key];
    if (!q || !(q.prevClose > 0 || q.price > 0)) { this.showHits(T(`「${h.name}」查不到行情，没添加`, `No quote for ${h.name}. Not added`), true); return; }
    if ((q.f[40] || '') === 'D' || (q.stamp && Date.now() - q.stamp > 45 * 86400e3)) {
      this.showHits(T(`「${h.name}」已停止交易，没添加`, `${h.name} no longer trades. Not added`), true); return;
    }
    if (!(await this.mutateStocks((all) => all.push(h.code)))) { this.showHits(T('配置文件有误，没保存', 'Config file error. Not saved'), true); return; }
    this.quotes[key] = q;                       // 回到列表时这一行马上有数
    this.tab = tabOf(h.code);                   // 回到列表，停在它所在的那一页
    Host.invoke('store_set', { key: 'tab', value: this.tab });
    this.closePage();
    this.flash(T(`已添加「${h.name}」`, `Added ${h.name}`));
  },

  // ───────── 引导 ─────────

  popular() {
    const h = (code, zh, en, short, mk) => ({ code, name: T(zh, en), shortCode: short, market: mk });
    const sh = T('沪', 'SH'), sz = T('深', 'SZ'), hk = T('港股', 'HK'), us = T('美股', 'US');
    return [
      ['a', [h('sh000001', '上证指数', 'SSE Composite', '000001', sh), h('600519', '贵州茅台', 'Kweichow Moutai', '600519', sh),
        h('300750', '宁德时代', 'CATL', '300750', sz), h('002594', '比亚迪', 'BYD', '002594', sz)]],
      ['hk', [h('hkHSI', '恒生指数', 'Hang Seng', 'HSI', hk), h('hk00700', '腾讯控股', 'Tencent', '00700', hk), h('hk09988', '阿里巴巴', 'Alibaba', '09988', hk)]],
      ['us', [h('us.IXIC', '纳斯达克', 'Nasdaq', '.IXIC', us), h('usAAPL', '苹果', 'Apple', 'AAPL', us), h('usNVDA', '英伟达', 'NVIDIA', 'NVDA', us)]],
    ];
  },
  showOnboarding() { this.guideMarkets = new Set(['a']); this.guidePicked = []; this.openGuide(0); },
  openGuide(step) {
    this.guideStep = step;
    const rows = [];
    let title = '';
    if (step === 0) {         // 语言：选了立刻生效，后面两步就用这个语言
      title = '语言 / Language';
      for (const [id, name] of [['zh', '中文'], ['en', 'English']]) {
        rows.push({ text: name, check: lang === id, action: async () => {
          lang = id;
          if (!(await this.mutateConfigObject((o) => { o.language = id; }))) this.cfg.language = id;
          this.openGuide(0);
        } });
      }
    } else if (step === 1) {
      title = T('选择市场', 'Markets');
      for (const [id, name] of [['a', T('A 股', 'China A-shares')], ['hk', T('港股', 'Hong Kong')], ['us', T('美股', 'US')]]) {
        rows.push({ text: name, check: this.guideMarkets.has(id), action: () => {
          if (this.guideMarkets.has(id)) { if (this.guideMarkets.size > 1) this.guideMarkets.delete(id); } else this.guideMarkets.add(id);
          this.openGuide(1);
        } });
      }
    } else {
      title = T('挑几只', 'Pick a few');
      for (const h of this.popular().filter(([id]) => this.guideMarkets.has(id)).flatMap(([, list]) => list)) {
        const on = this.guidePicked.some((x) => x.code === h.code);
        rows.push({ text: h.name, right: `${h.shortCode}  ${h.market}`, check: on, action: () => {
          if (on) this.guidePicked = this.guidePicked.filter((x) => x.code !== h.code); else this.guidePicked.push(h);
          this.openGuide(2);
        } });
      }
    }
    const nav = [];
    if (step === 0) nav.push([T('跳过', 'Skip'), () => { Host.invoke('store_set', { key: 'onboarded', value: true }); this.closePage(); }]);
    else nav.push([T('上一步', 'Back'), () => this.openGuide(step - 1)]);
    if (step < 2) nav.push([T('下一步', 'Next'), () => this.openGuide(step + 1)]);
    else nav.push([T('完成', 'Done'), () => this.finishGuide()]);
    this.setPage('guide', title, rows, { foot: step === 2 ? T('之后点 + 可以再加', 'Add more later with +') : '', nav, dots: [step, 3] });
  },
  async finishGuide() {
    Host.invoke('store_set', { key: 'onboarded', value: true });
    const codes = this.guidePicked.map((h) => h.code);
    if (codes.length) {        // 一只都没选就不动原来的列表
      const replace = this.guideReplaces;
      const ok = await this.mutateConfigObject((o) => {
        const old = replace ? [] : (Array.isArray(o.stocks) ? o.stocks : []);
        o.stocks = old.concat(codes.filter((c) => !old.some((s) => isValidCode(s) && apiSymbol(s) === apiSymbol(c))));
      });
      if (!ok) this.flash(T('配置文件有误，没保存', 'Config file error. Not saved'));
      this.tab = tabOf(codes[0]);
      Host.invoke('store_set', { key: 'tab', value: this.tab });
    }
    this.guideReplaces = false;
    this.closePage();
  },
});
