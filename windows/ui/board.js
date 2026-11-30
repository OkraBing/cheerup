// 看板（列表页）：照 Mac 版 BoardView 的列表部分搬过来。
// 坐标是看板自己的「点」（界面大小放大之前），x 往右、y 往下；外面按界面大小整体放大。
'use strict';

const FONT_FAMILY = '"Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", -apple-system, "PingFang SC", sans-serif';

/** 量字宽用的画布 */
const measureCtx = document.createElement('canvas').getContext('2d');
/** 字的上下高度：用 Mac 版系统字体的比例（上 0.967、下 0.211 个字号），不用各家字体自己报的高度，
 *  这样行高、标题条和 Mac 版一模一样，换了字体也不会忽高忽低 */
function fontMetrics(size) {
  const asc = size * 0.9668, desc = size * 0.2109;
  return { asc, desc, lineH: asc + desc };
}
function textWidth(s, size) {
  measureCtx.font = `${size}px ${FONT_FAMILY}`;
  return measureCtx.measureText(s).width;
}

class Board {
  constructor() {
    this.cfg = defaultConfig();
    this.rows = [];               // 每行：{ cells: [{text, right, tint, dim, whole}], direction }
    this.tabs = [];               // 顶部的市场标签（只有一个市场时不显示）
    this.tabIndex = 0;
    this.greenUp = false;
    this.status = '';
    this.width = 0;               // 现在的宽度（点）
    this.hoverRow = null; this.hoverBtn = null; this.hoverTab = null;
    this.tipReady = false; this.tipTimer = null;
    this.scrollY = 0;
    this.downAt = null; this.dragging = false;
    this.dragFrom = null; this.dragTo = null;
    this.tabDragFrom = null; this.tabDragTo = null;
    this.dropdown = null;         // { options, current, anchor:{x,y}, pick(i) }
    this.dropSel = -1;
    this.stableW = {}; this.stableSig = '';
    this.fitCache = new Map();
    this.layoutCache = null;
    // 回调（由 app.js 接上）
    this.onAdd = null; this.onMenu = null; this.onCollapse = null; this.onQuit = null;
    this.onSelectTab = null; this.onReorderTab = null; this.onTabMenu = null;
    this.onReorder = null; this.onClickRow = null; this.onContextMenu = null;
    this.onStartDrag = null; this.onChange = null;
    this.initMore();
  }

  // 尺寸常量和 Mac 版一样
  get padX() { return 8; } get padY() { return 5; } get gap() { return 10; }
  get headerTop() { return 5; } get headerH() { return 16; } get headerGap() { return 6; }
  get btnW() { return 18; }
  get listTop() { return this.headerTop + this.headerH + this.headerGap; }
  get fs() { return this.cfg.fontSize; }
  get tabFs() { return Math.max(this.fs - 1, 8); }
  get smallFs() { return Math.max(this.fs - 2.5, 7); }
  /** 按钮从左往右：添加、设置、收起（看板上没有拉拉队时多一个退出） */
  get btnCount() { return this.cfg.miniStyle === 'face' ? 4 : 3; }
  get btnTips() { return [T('添加', 'Add'), T('设置', 'Settings'), T('收起看板', 'Collapse'), T('退出', 'Quit')]; }

  setRows(rows) { this.rows = rows; this.layoutCache = null; }
  setCfg(cfg) { this.cfg = cfg; this.layoutCache = null; this.fitCache.clear(); }

  textColor() {
    switch (this.cfg.theme) {
      case 'light': return [0.15, 1];
      case 'none': return [0.5, 1];
      default: return [0.88, 1];
    }
  }
  ink(a = 1) { const [w] = this.textColor(); return gray(w, a); }
  dim(a = 1) { return this.ink(0.55 * a); }
  color(d, a = 1) { return !this.cfg.color || d === 0 ? this.ink(a) : upDownColor(d, this.greenUp, a); }

  btnRect(i) {
    const right = this.width - 5;
    return { x: right - this.btnW * (this.btnCount - i), y: this.headerTop, w: this.btnW, h: this.headerH };
  }
  buttonAt(p) { for (let i = 0; i < this.btnCount; i++) if (inRect(p, this.btnRect(i))) return i; return null; }
  tabRect(i) {
    let x = this.padX - 5;
    for (let k = 0; k < i; k++) x += Math.ceil(textWidth(this.tabs[k], this.tabFs)) + 12;
    return { x, y: this.headerTop, w: Math.ceil(textWidth(this.tabs[i], this.tabFs)) + 12, h: this.headerH };
  }
  tabAt(p) { if (this.tabs.length <= 1) return null; for (let i = 0; i < this.tabs.length; i++) if (inRect(p, this.tabRect(i))) return i; return null; }

  // 列表：最多显示 maxVisibleRows 行，多的滚动
  get visibleRows() { return Math.max(1, Math.min(this.rows.length, this.cfg.maxVisibleRows)); }
  listHeight(rowH) { return rowH * this.visibleRows; }
  maxScroll(rowH) { return Math.max(0, rowH * this.rows.length - this.listHeight(rowH)); }
  listRect() { return { x: 0, y: this.listTop, w: this.width, h: this.listHeight(this.layout().rowH) }; }
  rowAt(p) {
    if (!inRect(p, this.listRect())) return null;
    const i = Math.floor((p.y - this.listTop + this.scrollY) / this.layout().rowH);
    return i >= 0 && i < this.rows.length ? i : null;
  }
  reveal(row) {
    const rowH = this.layout().rowH, top = row * rowH;
    if (top < this.scrollY) this.scrollY = top;
    if (top + rowH > this.scrollY + this.listHeight(rowH)) this.scrollY = top + rowH - this.listHeight(rowH);
    this.scrollY = Math.min(Math.max(0, this.scrollY), this.maxScroll(rowH));
  }

  /** 文字太长就截断加省略号，保证不把小窗撑宽 */
  fit(s, maxW, size = this.fs) {
    const key = `${s}|${maxW}|${size}`;
    if (this.fitCache.has(key)) return this.fitCache.get(key);
    let out = s;
    if (textWidth(s, size) > maxW) {
      const chars = Array.from(s);
      while (chars.length > 1 && textWidth(chars.join('') + '…', size) > maxW) chars.pop();
      out = chars.join('') + '…';
    }
    if (this.fitCache.size > 200) this.fitCache.clear();
    this.fitCache.set(key, out);
    return out;
  }
  get maxLabelW() { return this.fs * 7; }
  cellText(c, ci) { return ci === 0 && !c.whole ? this.fit(c.text, this.maxLabelW) : c.text; }

  layout() {
    if (this.layoutCache) return this.layoutCache;
    const widths = [], gaps = [];
    for (const r of this.rows) {
      r.cells.forEach((c, i) => {
        const w = Math.ceil(textWidth(this.cellText(c, i), this.fs));
        if (i >= widths.length) { widths.push(w); gaps.push(c.dim && !c.right ? 4 : this.gap); }
        else widths[i] = Math.max(widths[i], w);
      });
    }
    const m = fontMetrics(this.fs);
    return (this.layoutCache = { widths, gaps, rowH: Math.ceil(m.lineH) + 3 });
  }
  naturalListWidth(widths, gaps) { return widths.reduce((a, b) => a + b, 0) + gaps.slice(0, -1).reduce((a, b) => a + b, 0) + this.padX * 2; }

  /** 看板应有的大小（点）。宽度在同一份列表下只增不减，数字位数变化时不会抖 */
  size(withDetail = false) {
    if (this.page !== 'list') {
      const w = Math.max(Math.ceil(this.fs * 21), this.stableW.list || 0);
      return { w, h: this.pageLayout(w).bottom };
    }
    const { widths, gaps, rowH } = this.layout();
    const sig = this.cfg.stocks.join(',') + `|${this.fs}|${this.cfg.label}`;
    if (sig !== this.stableSig) { this.stableSig = sig; this.stableW = {}; }
    const w = Math.max(this.naturalListWidth(widths, gaps), Math.ceil(this.fs * 21), this.stableW.list || 0);
    this.stableW.list = w;
    this.scrollY = Math.min(this.scrollY, this.maxScroll(rowH));
    let h = this.listTop + this.listHeight(rowH) + this.padY;
    if (withDetail && this.detail) { const L = this.detailLayout(w); if (L) h = L.bottom; }
    return { w, h };
  }

  // ───────── 画 ─────────

  /** 在 g 上画整个看板；(0,0) 是看板左上角，w×h 是它的大小（点） */
  draw(g, w, h) {
    this.width = w;
    const fs = this.fs, M = fontMetrics(fs);
    if (this.cfg.theme !== 'none') {
      roundRect(g, 0, 0, w, h, 7);
      g.fillStyle = panelFill(this.cfg.theme); g.fill();
    }
    this.boardH = h;
    if (this.page !== 'list') { this.drawPage(g); this.drawDropdown(g, w, h); return; }
    const { widths, gaps, rowH } = this.layout();
    const headMid = this.headerTop + this.headerH / 2;
    // 文字和按钮图标对齐在同一条水平线上（Mac 版的算法：字框的上沿 = 中线 - 字高/2 - 0.5）
    const baseline = (size) => { const m = fontMetrics(size); return headMid - m.lineH / 2 - 0.5 + m.asc; };
    g.textBaseline = 'alphabetic';
    let sx = this.padX;
    if (this.tabs.length > 1) {      // 市场标签：当前页亮一点，下面一条短线
      g.font = `${this.tabFs}px ${FONT_FAMILY}`;
      this.tabs.forEach((t, i) => {
        const r = this.tabRect(i), on = i === this.tabIndex;
        g.fillStyle = on || this.hoverTab === i ? this.ink() : this.dim();
        g.fillText(t, r.x + 6, baseline(this.tabFs));
        if (on) { g.fillStyle = this.ink(0.8); g.fillRect(r.x + 6, r.y + r.h, r.w - 12, 1); }
        sx = r.x + r.w + 4;
      });
    }
    if (this.tabDragTo != null && this.dragging && this.tabs.length > 1) {     // 拖标签时：一条竖线标出松手后会插到哪
      const n = this.tabs.length, to = this.tabDragTo;
      const x = to < n ? this.tabRect(to).x + 2 : this.tabRect(n - 1).x + this.tabRect(n - 1).w - 2;
      g.fillStyle = this.ink(); g.fillRect(x - 0.75, this.headerTop + 1, 1.5, this.headerH - 1);
    }
    const statusW = this.btnRect(0).x - sx - 6;
    if (statusW > 20) {
      g.font = `${this.smallFs}px ${FONT_FAMILY}`;
      const text = this.hoverBtn != null ? this.btnTips[this.hoverBtn] : this.status;
      g.fillStyle = this.hoverBtn != null ? this.ink(0.8) : this.dim();
      const s = this.fit(text, statusW, this.smallFs);
      const tw = textWidth(s, this.smallFs);
      g.fillText(s, this.tabs.length > 1 ? sx + statusW - tw : sx, baseline(this.smallFs));
    }
    // 按钮：图标都画在同样大的 7×7 格子里，中心在同一条水平线上
    for (let i = 0; i < this.btnCount; i++) {
      const r = this.btnRect(i);
      if (this.hoverBtn === i) {
        roundRect(g, r.x + 1, r.y, r.w - 2, r.h, 4);
        g.fillStyle = this.ink(0.16); g.fill();
      }
      g.strokeStyle = this.hoverBtn === i ? this.ink() : this.dim();
      const c = { x: r.x + r.w / 2, y: headMid }, k = 3.5;
      g.beginPath();
      switch (i) {
        case 0:   // 添加
          g.moveTo(c.x - k, c.y); g.lineTo(c.x + k, c.y); g.moveTo(c.x, c.y - k); g.lineTo(c.x, c.y + k); break;
        case 1:   // 设置：两条滑杆，各带一个旋钮
          for (const [dy, kx] of [[-2.2, 1.6], [2.2, -1.6]]) {
            g.moveTo(c.x - k - 0.5, c.y + dy); g.lineTo(c.x + kx - 1.5, c.y + dy);
            g.moveTo(c.x + kx + 1.5, c.y + dy); g.lineTo(c.x + k + 0.5, c.y + dy);
            g.moveTo(c.x + kx + 1.4, c.y + dy); g.ellipse(c.x + kx, c.y + dy, 1.4, 1.4, 0, 0, Math.PI * 2);
          }
          break;
        case 2:   // 收起：一个叉。看板的「关」就是收到拉拉队脚下，不是退出程序
          g.moveTo(c.x - k, c.y - k); g.lineTo(c.x + k, c.y + k); g.moveTo(c.x + k, c.y - k); g.lineTo(c.x - k, c.y + k); break;
        default:  // 退出：电源符号
          g.moveTo(c.x + k * Math.cos(-50 * Math.PI / 180), c.y + k * Math.sin(-50 * Math.PI / 180));
          g.arc(c.x, c.y, k, -50 * Math.PI / 180, 230 * Math.PI / 180, false);
          g.moveTo(c.x, c.y - k - 0.6); g.lineTo(c.x, c.y - 0.4);
      }
      g.lineWidth = 1.2; g.lineCap = 'round'; g.lineJoin = 'round'; g.stroke();
    }

    if (this.detail && this.detailAlpha > 0.01) {
      g.save(); g.globalAlpha *= this.detailAlpha; this.drawDetail(g, this.detail); g.restore();
    }
    // 列表区：只画看得见的行，超出的靠滚动
    g.save();
    g.beginPath(); g.rect(0, this.listTop - 1, w, this.listHeight(rowH) + 2); g.clip();
    const rowY = (i) => this.listTop + i * rowH - this.scrollY;
    if (this.hoverRow != null && this.hoverRow < this.rows.length && !(this.detail && this.hoverRow === this.selectedRow)) {
      roundRect(g, 3, rowY(this.hoverRow) - 1, w - 6, rowH, 3);
      g.fillStyle = this.ink(0.10); g.fill();
    }
    if (this.selectedRow != null && this.detail && this.selectedRow < this.rows.length) {
      roundRect(g, 3, rowY(this.selectedRow) - 1, w - 6, rowH, 3);
      g.fillStyle = this.ink(0.18); g.fill();
    }
    // 小窗比列表本身宽时，多出来的空隙放在名称和数值之间：名称贴左，数值贴右
    const extra = Math.max(0, w - this.naturalListWidth(widths, gaps));
    g.font = `${fs}px ${FONT_FAMILY}`;
    this.rows.forEach((r, ri) => {
      const y = rowY(ri);
      if (y + rowH < this.listTop - 1 || y > this.listTop + this.listHeight(rowH) + 1) return;
      let x = this.padX;
      r.cells.forEach((c, ci) => {
        if (ci === 1) x += extra;
        const fade = this.dragTo != null && ri === this.dragFrom ? 0.35 : 1;
        g.fillStyle = c.tint ? this.color(r.direction, fade) : (c.dim ? this.dim(fade) : this.ink(fade));
        const text = this.cellText(c, ci), tw = textWidth(text, fs);
        g.fillText(text, x + (c.right ? widths[ci] - tw : 0), y + M.asc);
        x += widths[ci] + gaps[ci];
      });
    });
    g.restore();
    // 名称被省略的行：鼠标指着时，在它上面浮出全名
    const hr = this.hoverRow;
    if (this.tipReady && hr != null && hr < this.rows.length) {
      const c0 = this.rows[hr].cells[0];
      if (c0 && !c0.whole && this.cellText(c0, 0) !== c0.text) {
        const tw = Math.min(Math.ceil(textWidth(c0.text, fs)), w - 20);
        const ty = Math.max(1, rowY(hr) - rowH - 3);
        roundRect(g, 4, ty, tw + 10, rowH + 2, 4);
        g.fillStyle = this.cfg.theme === 'light' ? gray(0.94, 0.99) : gray(0.2, 0.99); g.fill();
        g.strokeStyle = this.dim(0.35); g.lineWidth = 0.5; g.stroke();
        g.fillStyle = this.ink();
        g.fillText(this.fit(c0.text, tw), 9, ty + 1 + M.asc);
      }
    }
    // 拖动排序：一条横线标出松手后会落在哪
    if (this.dragTo != null) {
      g.fillStyle = this.ink(0.9);
      g.fillRect(4, this.listTop + this.dragTo * rowH - this.scrollY - 1.5, w - 8, 2);
    }
    this.drawDropdown(g, w, h);
    // 滚动条：有更多行时在右边画一小段
    const ms = this.maxScroll(rowH);
    if (ms > 0) {
      const lh = this.listHeight(rowH), barH = Math.max(10, lh * lh / (rowH * this.rows.length));
      roundRect(g, w - 3.5, this.listTop + (lh - barH) * this.scrollY / ms, 2, barH, 1);
      g.fillStyle = this.ink(0.35); g.fill();
    }
  }

  // ───────── 右键的小菜单（不用系统菜单，和小窗一个风格） ─────────

  dropGeometry(w = this.width, h = this.boardH || 0) {
    const d = this.dropdown;
    if (!d) return null;
    const rowH = this.layout().rowH;
    const bw = Math.max(72, Math.max(...d.options.map((o) => Math.ceil(textWidth(o, this.fs)))) + this.padX * 2 + 2);
    const bh = rowH * d.options.length + 6;
    let x = w - 4 - bw, y;
    if (d.anchor) { x = Math.min(Math.max(d.anchor.x, 4), w - 4 - bw); y = d.anchor.y; }
    else { y = this.settingDropY(d.row); if (y == null) return null; }
    if (y + bh > h - 3) y = h - 3 - bh;            // 下面放不下就往上顶，始终留在小窗里
    y = Math.max(3, y);
    return { box: { x, y, w: bw, h: bh }, rows: d.options.map((_, i) => ({ x, y: y + 3 + i * rowH, w: bw, h: rowH })) };
  }
  drawDropdown(g, w, h) {
    this.boardH = h;
    const d = this.dropdown, geo = this.dropGeometry(w, h);
    if (!d || !geo) return;
    const M = fontMetrics(this.fs);
    roundRect(g, geo.box.x, geo.box.y, geo.box.w, geo.box.h, 5);
    g.fillStyle = this.cfg.theme === 'light' ? gray(0.94, 0.99) : gray(0.17, 0.99); g.fill();
    g.strokeStyle = this.dim(0.35); g.lineWidth = 0.5; g.stroke();
    geo.rows.forEach((r, i) => {
      if (i === this.dropSel) { roundRect(g, r.x + 3, r.y, r.w - 6, r.h, 3); g.fillStyle = this.ink(0.16); g.fill(); }
      g.font = `${this.fs}px ${FONT_FAMILY}`;
      g.fillStyle = i === d.current ? this.ink() : this.dim();
      g.fillText(d.options[i], r.x + this.padX, r.y + M.asc);
    });
  }

  // ───────── 鼠标 ─────────

  /** p 是看板里的点；null 表示鼠标离开了 */
  hover(p) {
    let row = null, btn = null, tab = null;
    if (this.dropdown) {
      const geo = this.dropGeometry();
      const i = p && geo ? geo.rows.findIndex((r) => inRect(p, r)) : -1;
      if (i >= 0 && i !== this.dropSel) { this.dropSel = i; this.changed(); }
      return;
    }
    if (this.page !== 'list') {
      let pr = null, nv = null, bk = false, bt = null;
      if (p) {
        const L = this.pageLayout();
        const i = L.rows.findIndex((r) => inRect(p, r));
        pr = i >= 0 && this.pageRows[i].action ? i : null;
        const n = L.nav.findIndex((r) => inRect(p, r)); nv = n >= 0 ? n : null;
        bk = inRect(p, this.backRect);
        if (inRect(p, this.btnRect(this.btnCount - 1))) bt = this.btnCount - 1;
        if (this.pageAction && inRect(p, this.btnRect(this.btnCount - 2))) bt = this.btnCount - 2;
      }
      if (pr !== this.hoverPRow || nv !== this.hoverNav || bk !== this.hoverBack || bt !== this.hoverBtn) { this.hoverPRow = pr; this.hoverNav = nv; this.hoverBack = bk; this.hoverBtn = bt; this.changed(); }
      return;
    }
    let slot = null, tip = null, tog = false;
    if (p) {
      btn = this.buttonAt(p); tab = this.tabAt(p); if (btn == null) row = this.rowAt(p);
      const d = this.detail, L = this.detailLayout();
      if (L && d) {
        const A = L.all, rr = this.resetRect;
        if (inRect(p, A) && d.spark.length && !(rr && inRect(p, rr))) {
          const [lo, hi] = this.visibleRange(d);
          const v = Math.round(lo + (p.x - A.x) / A.w * (hi - lo));
          if (v >= 0 && v < d.spark.length) slot = v;
        }
        const st = L.stats.find((s) => inRect(p, s.rect));
        if (st) tip = gloss(st.stat.id);
        else if (L.range && inRect(p, L.range)) tip = gloss('#range');
        else if (L.flow && inRect(p, L.flow)) tip = gloss('#flow');
        tog = !!(L.toggle && inRect(p, L.toggle));
      }
    }
    if (tip !== this.hint || tog !== this.hoverToggle || slot !== this.hoverSlot) { this.hint = tip; this.hoverToggle = tog; this.hoverSlot = slot; this.changed(); }
    if (row !== this.hoverRow) this.onHoverRow && this.onHoverRow(row);
    if (row !== this.hoverRow) {     // 换了一行：全名提示先收起，在新的一行停 0.6 秒再出
      clearTimeout(this.tipTimer); this.tipReady = false;
      if (row != null) this.tipTimer = setTimeout(() => { this.tipReady = true; this.changed(); }, 600);
    }
    if (row !== this.hoverRow || btn !== this.hoverBtn || tab !== this.hoverTab) {
      this.hoverRow = row; this.hoverBtn = btn; this.hoverTab = tab; this.changed();
    }
  }

  mouseDown(p) {
    this.downAt = p; this.dragging = false;
    const listing = this.dropdown == null && this.page === 'list';
    this.dragFrom = listing ? this.rowAt(p) : null; this.dragTo = null;
    this.tabDragFrom = listing ? this.tabAt(p) : null; this.tabDragTo = null;
  }
  mouseDrag(p) {
    const d = this.downAt;
    if (!d) return;
    if (!this.dragging && Math.abs(p.x - d.x) <= 3 && Math.abs(p.y - d.y) <= 3) return;
    if (this.tabDragFrom != null && this.tabs.length > 1) {        // 拖市场标签：调整标签的顺序
      this.dragging = true;
      const t = this.tabs.filter((_, i) => { const r = this.tabRect(i); return r.x + r.w / 2 < p.x; }).length;
      if (t !== this.tabDragTo) { this.tabDragTo = t; this.changed(); }
      return;
    }
    if (this.dragFrom != null && this.rows.length > 1) {           // 在列表里拖：调整顺序
      this.dragging = true;
      const t = Math.round((p.y - this.listTop + this.scrollY) / this.layout().rowH);
      const clamped = Math.min(Math.max(t, 0), this.rows.length);
      if (clamped !== this.dragTo) { this.dragTo = clamped; this.changed(); }
      return;
    }
    if (!this.dragging) { this.dragging = true; this.downAt = null; this.onStartDrag && this.onStartDrag(); }
  }
  mouseUp(p, clickCount = 1) {
    const down = this.downAt;
    this.downAt = null;
    if (this.dragFrom != null && this.dragTo != null && this.dragging) {
      const from = this.dragFrom, to = this.dragTo;
      this.dragFrom = null; this.dragTo = null; this.changed();
      if (to !== from && to !== from + 1) this.onReorder && this.onReorder(from, to > from ? to - 1 : to);
      return;
    }
    this.dragFrom = null; this.dragTo = null;
    if (this.tabDragFrom != null && this.tabDragTo != null && this.dragging) {
      const from = this.tabDragFrom, to = this.tabDragTo;
      this.tabDragFrom = null; this.tabDragTo = null; this.changed();
      if (to !== from && to !== from + 1) this.onReorderTab && this.onReorderTab(from, to > from ? to - 1 : to);
      return;
    }
    this.tabDragFrom = null; this.tabDragTo = null;
    if (!down || this.dragging) { this.dragging = false; return; }
    if (this.dropdown) {          // 小菜单开着：点选项就选，点别处就收起
      const d = this.dropdown, geo = this.dropGeometry();
      const i = geo.rows.findIndex((r) => inRect(p, r));
      this.dropdown = null; this.changed();
      if (i >= 0) d.pick(i);
      return;
    }
    if (this.page !== 'list') {
      if (p.y < this.listTop) {
        if (this.pageAction && inRect(p, this.btnRect(this.btnCount - 2))) this.pageAction.action();
        else if (inRect(p, this.btnRect(this.btnCount - 1))) this.onCollapse && this.onCollapse();
        else if (inRect(p, this.backRect)) this.onBack && this.onBack();
        return;
      }
      const L = this.pageLayout();
      const n = L.nav.findIndex((r) => inRect(p, r));
      if (n >= 0) { this.pageNav[n][1](); return; }
      const i = L.rows.findIndex((r) => inRect(p, r));
      if (i >= 0 && this.pageRows[i].action) this.pageRows[i].action();
      return;
    }
    const b = this.buttonAt(p);
    if (b != null) { [this.onAdd, this.onMenu, this.onCollapse, this.onQuit][b]?.(); return; }
    const t = this.tabAt(p);
    if (t != null) { if (t !== this.tabIndex) this.onSelectTab && this.onSelectTab(t); return; }
    if (p.y < this.listTop) return;                   // 标题条空白处：只用来拖动
    const L = this.detailLayout();
    if (L) {
      const A = L.all;
      if (p.x >= A.x && p.x < A.x + A.w && p.y >= A.y - 3 && p.y < A.y + A.h + 3) {
        if (this.zoom && this.resetRect && inRect(p, this.resetRect)) this.resetZoom();
        else if (clickCount === 2) this.toggleZoom(p);
        return;
      }
      if (L.toggle && inRect(p, L.toggle)) { this.onToggleMore && this.onToggleMore(); return; }
    }
    const i = this.rowAt(p);
    if (i != null) { if (clickCount >= 2) return; this.onClickRow && this.onClickRow(i); }      // 双击不当成「开了又关」
  }
  rightClick(p) {
    if (this.dropdown) { this.dropdown = null; this.changed(); return; }
    if (this.page !== 'list') { this.onBack && this.onBack(); return; }
    const t = this.tabAt(p);
    if (t != null) { this.onTabMenu && this.onTabMenu(t, p); return; }
    this.onContextMenu && this.onContextMenu(this.rowAt(p), p);
  }
  /** 滚轮：在列表上翻看更多股票；在走势图上缩放（上滚放大）、横着滚平移；按着 Ctrl 滚（触控板双指捏合）也是缩放 */
  wheel(dy, p, dx = 0, pinch = false) {
    if (this.page !== 'list') return false;
    if (p && this.onChart(p) && this.detail) {
      if (pinch || Math.abs(dy) >= Math.abs(dx)) this.zoomBy(Math.exp(dy * (pinch ? 0.01 : 0.002)), p.x);
      else { const [lo, hi] = this.visibleRange(this.detail); this.panBy(dx / this.chartGeometry().w * (hi - lo)); }
      this.hover(p);
      return true;
    }
    if (p && !inRect(p, this.listRect())) return false;
    const rowH = this.layout().rowH, ms = this.maxScroll(rowH);
    if (ms <= 0) return false;
    const y = Math.min(Math.max(this.scrollY + dy, 0), ms);
    if (y !== this.scrollY) { this.scrollY = y; this.changed(); }
    return true;
  }
  changed() { this.onChange && this.onChange(); }
}

function inRect(p, r) { return p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h; }
