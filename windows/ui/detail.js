// 看板的详情区（走势图、区间条、指标）和小窗里的页面（添加 / 设置 / 引导）。照 Mac 版 BoardView 的这两部分搬。
'use strict';

// 用 defineProperties 搬过去：get 开头的是「算出来的值」，要原样挂到看板上，不能在这里就先算一遍
Object.defineProperties(Board.prototype, Object.getOwnPropertyDescriptors({
  initMore() {
    this.page = 'list';            // list / add / menu / guide
    this.pageTitle = '';
    this.pageRows = [];            // [{text, right, dim, bold, check, sep, rightAccent, indent, action}]
    this.pageMinRows = 0;
    this.pageFoot = ''; this.pageFootAccent = false;
    this.pageNav = [];             // [[文字, 点了做什么]]
    this.pageDots = null;          // [第几步, 共几步]
    this.pageAction = null;        // { tip, armed, action }：页面右上角的「恢复默认」
    this.keySel = 0; this.keyNav = false;
    this.hoverPRow = null; this.hoverNav = null; this.hoverBack = false;
    this.detail = null;
    this.selectedRow = null;
    this.detailAlpha = 1;
    this.showMore = false;
    this.hint = null; this.hoverToggle = false;
    this.zoom = null;              // 走势图当前显示的分钟范围，null = 全天
    this.hoverSlot = null;
    this.resetRect = null;
    this.onToggleMore = null; this.onBack = null; this.onRemove = null; this.onArrow = null; this.onPageCollapse = null;
  },

  get volH() { return 16; }, get axisH() { return 11; }, get sparkH() { return 46; }, get colGap() { return 16; },

  // ───────── 详情 ─────────

  /** 详情区里每一块的位置。画图、算高度、判断鼠标指着什么，都用这一份 */
  detailLayout(width) {
    const d = this.detail;
    if (!d) return null;
    const rowH = this.layout().rowH, cw = (width ?? this.width) - this.padX * 2;
    const L = { stats: [] };
    let y = this.listTop + this.listHeight(rowH) + 7;
    L.titleY = y; y += rowH;
    L.spark = { x: this.padX, y, w: cw, h: this.sparkH };
    L.vol = { x: this.padX, y: L.spark.y + L.spark.h + 4, w: cw, h: this.volH };
    L.all = { x: this.padX, y: L.spark.y, w: cw, h: L.vol.y + L.vol.h - L.spark.y };
    y = L.vol.y + L.vol.h + 2 + this.axisH + 5;
    if (d.high > d.low && d.low > 0) { L.range = { x: this.padX, y, w: cw, h: rowH }; y += rowH; }
    if (d.buy + d.sell > 0) { L.flow = { x: this.padX, y, w: cw, h: rowH }; y += rowH; }
    y += 2;
    const colW = (cw - this.colGap) / 2;
    const grid = (stats) => {
      stats.forEach((st, i) => L.stats.push({ rect: { x: this.padX + (i % 2) * (colW + this.colGap), y: y + Math.floor(i / 2) * rowH, w: colW, h: rowH }, stat: st }));
      y += rowH * Math.ceil(stats.length / 2);
    };
    grid(d.core);
    if (d.more.length) {
      if (this.showMore) grid(d.more);
      L.toggle = { x: this.padX, y, w: cw, h: 12 };
      y += 12; L.bottom = y + 2;
    } else L.bottom = y + this.padY;
    return L;
  },
  chartGeometry() { const L = this.detailLayout(); return L ? L.all : null; },
  totalSlots(d) { return Math.max(d.sparkTotal, d.spark.length) - 1; },
  visibleRange(d) { return this.zoom || [0, this.totalSlots(d)]; },
  /** 第 i 分钟对应的时间（分钟数）。有数据用数据里的，没有的按交易时间推算 */
  slotMinutes(d, i) {
    if (i >= 0 && i < d.times.length && d.times[i].length === 4 && /^[0-9]+$/.test(d.times[i])) { const v = +d.times[i]; return Math.floor(v / 100) * 60 + v % 100; }
    let k = i;
    for (const [a, b] of d.sessions) {
      if (k < 0) break;
      if (k <= b - a) return a + k;
      k -= b - a + 1;
    }
    return null;
  },
  clock(m) { return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); },
  resetZoom() { this.zoom = null; this.hoverSlot = null; this.hint = null; this.changed(); },
  zoomBy(factor, atX) {
    const d = this.detail, g = this.chartGeometry();
    if (!d || !g) return;
    const total = this.totalSlots(d), [lo, hi] = this.visibleRange(d), span = hi - lo;
    const newSpan = Math.min(Math.max(span * factor, 10), total);          // 最多放大到 10 分钟
    if (factor >= 1 && newSpan >= total - 0.5) { this.zoom = null; this.changed(); return; }
    if (factor < 1 && !this.zoom && total - newSpan < 0.01) return;
    const anchor = lo + (atX - g.x) / g.w * span;                          // 以鼠标所在的时间点为中心
    let nlo = anchor - (anchor - lo) * newSpan / span;
    nlo = Math.min(Math.max(nlo, 0), total - newSpan);
    this.zoom = [nlo, nlo + newSpan];
    this.changed();
  },
  panBy(slots) {
    const d = this.detail, z = this.zoom;
    if (!d || !z) return;
    const span = z[1] - z[0], nlo = Math.min(Math.max(z[0] + slots, 0), this.totalSlots(d) - span);
    this.zoom = [nlo, nlo + span];
    this.changed();
  },
  onChart(p) { const g = this.chartGeometry(); return !!g && this.page === 'list' && p && p.x >= g.x && p.x < g.x + g.w && p.y >= g.y - 3 && p.y < g.y + g.h + 3; },
  /** 一键放大 / 恢复：全天时放大到鼠标附近的一小时，已放大则回到全天 */
  toggleZoom(p) {
    if (this.zoom) { this.resetZoom(); return; }
    const d = this.detail;
    if (d && p) this.zoomBy(60 / Math.max(this.totalSlots(d), 60), p.x);
  },
  keyZoom(f) { const g = this.chartGeometry(); if (g) this.zoomBy(f, g.x + g.w / 2); },
  keyPan(dir) { const d = this.detail; if (d) { const [lo, hi] = this.visibleRange(d); this.panBy(dir * (hi - lo) * 0.25); } },

  drawDetail(g, d) {
    const L = this.detailLayout();
    if (!L) return;
    const fs = this.fs, M = fontMetrics(fs), sfs = this.smallFs, SM = fontMetrics(sfs), rowH = this.layout().rowH;
    const contentW = this.width - this.padX * 2, padX = this.padX;
    const text = (s, x, y, size, color, weight = '') => { g.font = `${weight}${size}px ${FONT_FAMILY}`; g.fillStyle = color; g.fillText(s, x, y + fontMetrics(size).asc); };
    g.fillStyle = this.dim(0.3); g.fillRect(padX, L.titleY - 4, contentW, 1);
    // 标题行有三种内容：鼠标在图上 → 那一分钟的时间 价格 涨跌幅；指着某个指标 → 大白话解释；平时 → 名称 代码 + 市场状态
    const titleY = L.titleY;
    if (this.hoverSlot != null && this.hoverSlot < d.spark.length && d.prevClose > 0) {
      text(this.fit(d.name, contentW * 0.4), padX, titleY, fs, this.dim());
      const v = d.spark[this.hoverSlot], pct = (v - d.prevClose) / d.prevClose * 100;
      const t = this.slotMinutes(d, this.hoverSlot);
      const txt = `${t != null ? this.clock(t) : ''}  ${fmt(v)}  ${fmtSigned(pct, 2)}%`;
      text(txt, padX + contentW - textWidth(txt, fs), titleY, fs, this.color(pct > 0.0001 ? 1 : (pct < -0.0001 ? -1 : 0)));
    } else if (this.hint) {
      text(this.fit(this.hint, contentW, sfs), padX, titleY + 1.5, sfs, this.ink(0.85));
    } else {
      const sw = Math.ceil(textWidth(d.statusText, sfs));
      text(d.statusText, padX + contentW - sw, titleY + 1.5, sfs, d.live ? this.ink(0.85) : this.dim());
      if (d.live) {      // 正在交易：前面点一个小圆点
        g.beginPath(); g.ellipse(padX + contentW - sw - 8 + 2, titleY + rowH / 2 - 3.5 + 2, 2, 2, 0, 0, Math.PI * 2);
        g.fillStyle = this.color(1, 0.9); g.fill();
      }
      const left = contentW - sw - 16;
      const nameW = Math.min(Math.ceil(textWidth(d.name, fs)), left * 0.62);
      text(this.fit(d.name, nameW), padX, titleY, fs, this.ink());
      text(this.fit(d.code, Math.max(0, left - nameW - 6), sfs), padX + nameW + 6, titleY + 1.5, sfs, this.dim());
    }

    const [lo, hi] = this.visibleRange(d), span = Math.max(hi - lo, 1), A = L.all, S = L.spark, V = L.vol;
    const px = (i) => A.x + (i - lo) / span * A.w;
    // 时间刻度：根据当前范围挑一个合适的间隔，图里画淡竖线，图下标时间
    const interval = [5, 10, 15, 30, 60, 120].find((v) => span / v <= 4.5) || 120;
    let lastMaxX = -Infinity;
    g.font = `${sfs}px ${FONT_FAMILY}`;
    for (let i = Math.max(0, Math.ceil(lo)); i <= Math.max(0, Math.floor(hi)); i++) {
      const m = this.slotMinutes(d, i);
      if (m == null || m % interval !== 0) continue;
      const x = px(i);
      g.fillStyle = this.dim(0.16); g.fillRect(x, S.y, 0.5, A.h);
      const label = this.clock(m), lw = textWidth(label, sfs);
      const lx = Math.min(Math.max(x - lw / 2, A.x), A.x + A.w - lw);
      if (lx > lastMaxX + 4) { g.fillStyle = this.dim(); g.fillText(label, lx, V.y + V.h + 1 + SM.asc); lastMaxX = lx + lw; }
    }

    const i0 = Math.max(0, Math.floor(lo)), i1 = Math.min(d.spark.length - 1, Math.ceil(hi));
    if (d.spark.length > 1 && i0 <= i1) {
      // 纵轴按可见区间撑满：放大后波形会跟着变大
      const hasAvg = d.avg.length === d.spark.length;
      const seg = d.spark.slice(i0, i1 + 1);
      let vmin = Math.min(...seg), vmax = Math.max(...seg);
      if (hasAvg) { const sa = d.avg.slice(i0, i1 + 1); vmin = Math.min(vmin, ...sa); vmax = Math.max(vmax, ...sa); }
      if (!this.zoom && d.prevClose > 0) { vmin = Math.min(vmin, d.prevClose); vmax = Math.max(vmax, d.prevClose); }
      if (vmax - vmin < 0.0001) { vmax += 0.01; vmin -= 0.01; }
      const py = (v) => S.y + S.h - 1 - (v - vmin) / (vmax - vmin) * (S.h - 2);
      g.save();
      g.beginPath(); g.rect(A.x, A.y, A.w, A.h); g.clip();
      if (d.prevClose >= vmin && d.prevClose <= vmax) {       // 昨收参考线
        g.beginPath(); g.moveTo(A.x, py(d.prevClose)); g.lineTo(A.x + A.w, py(d.prevClose));
        g.setLineDash([2, 3]); g.lineWidth = 0.5; g.strokeStyle = this.dim(0.4); g.stroke(); g.setLineDash([]);
      }
      if (hasAvg) {          // 均价线：比价格线细、颜色偏黄
        g.beginPath();
        for (let i = i0; i <= i1; i++) { const x = px(i), y = py(d.avg[i]); i === i0 ? g.moveTo(x, y) : g.lineTo(x, y); }
        g.lineWidth = 0.8; g.lineJoin = 'round'; g.strokeStyle = this.cfg.color ? rgb(0.86, 0.72, 0.36, 0.85) : this.dim(); g.stroke();
      }
      g.beginPath();
      for (let i = i0; i <= i1; i++) { const x = px(i), y = py(d.spark[i]); i === i0 ? g.moveTo(x, y) : g.lineTo(x, y); }
      g.lineWidth = 1; g.lineJoin = 'round'; g.strokeStyle = this.color(d.direction, 0.9); g.stroke();
      // 分时成交量柱：这一分钟价格比上一分钟高（或持平）算涨色，低算跌色
      if (d.vols.length === d.spark.length) {
        const vm = Math.max(...d.vols.slice(i0, i1 + 1));
        if (vm > 0) {
          const bw = Math.max(A.w / (span + 1) - 0.4, 0.5);
          for (let i = i0; i <= i1; i++) {
            if (!(d.vols[i] > 0)) continue;
            const prev = i === 0 ? d.prevClose : d.spark[i - 1];
            const bh = Math.max(d.vols[i] / vm * V.h, 0.5);
            g.fillStyle = this.color(d.spark[i] >= prev ? 1 : -1, 0.85);
            g.fillRect(px(i) - bw / 2, V.y + V.h - bh, bw, bh);
          }
        }
      }
      // 十字线
      const hs = this.hoverSlot;
      if (hs != null && hs >= i0 && hs <= i1) {
        const x = px(hs);
        g.fillStyle = this.ink(0.45); g.fillRect(x - 0.25, A.y, 0.5, A.h);
        g.beginPath(); g.ellipse(x, py(d.spark[hs]), 2, 2, 0, 0, Math.PI * 2); g.fillStyle = this.ink(); g.fill();
      }
      g.restore();
    }
    if (d.spark.length <= 1 && d.chartNote) {
      const nw = textWidth(d.chartNote, sfs);
      text(d.chartNote, S.x + S.w / 2 - nw / 2, S.y + S.h / 2 - SM.lineH / 2, sfs, this.dim());
    }
    // 放大后右上角出现「全天」，点一下回到全天
    if (this.zoom) {
      const t = T('全天', 'All day'), tw = textWidth(t, sfs);
      this.resetRect = { x: S.x + S.w - tw - 8, y: S.y, w: tw + 8, h: SM.lineH + 3 };
      roundRect(g, this.resetRect.x, this.resetRect.y, this.resetRect.w, this.resetRect.h, 3);
      g.fillStyle = this.cfg.theme === 'light' ? gray(0.85, 0.95) : gray(0.28, 0.95); g.fill();
      text(t, this.resetRect.x + 4, this.resetRect.y + 1, sfs, this.ink());
    } else this.resetRect = null;

    // 今日区间条：横线 = 最低到最高，色块 = 开盘到现价，小竖线 = 昨收
    if (L.range) {
      const r = L.range, lt = T('低 ', 'L '), ht = T(' 高', ' H'), lv = fmt(d.low), hv = fmt(d.high);
      let x = r.x;
      text(lt, x, r.y, fs, this.dim()); x += textWidth(lt, fs);
      text(lv, x, r.y, fs, this.ink()); x += textWidth(lv, fs);
      const hvw = textWidth(hv, fs), htw = textWidth(ht, fs);
      text(hv, r.x + r.w - htw - hvw, r.y, fs, this.ink());
      text(ht, r.x + r.w - htw, r.y, fs, this.dim());
      const x0 = x + 9, x1 = r.x + r.w - htw - hvw - 9, cy = r.y + rowH / 2 - 1;
      if (x1 - x0 > 20) {
        const bx = (v) => x0 + (Math.min(Math.max(v, d.low), d.high) - d.low) / (d.high - d.low) * (x1 - x0);
        g.fillStyle = this.dim(0.55); g.fillRect(x0, cy - 0.5, x1 - x0, 1);
        if (d.open > 0 && d.price > 0) {
          const a = Math.min(bx(d.open), bx(d.price)), b = Math.max(bx(d.open), bx(d.price));
          roundRect(g, a, cy - 2.5, Math.max(b - a, 2), 5, 1); g.fillStyle = this.color(d.direction); g.fill();
        }
        if (d.prevClose >= d.low && d.prevClose <= d.high) { g.fillStyle = this.dim(); g.fillRect(bx(d.prevClose) - 0.5, cy - 5, 1, 10); }
        if (d.price > 0) { g.beginPath(); g.ellipse(bx(d.price), cy, 2.5, 2.5, 0, 0, Math.PI * 2); g.fillStyle = this.ink(); g.fill(); }
      }
    }
    // 买卖力道条：主动买 vs 主动卖
    if (L.flow) {
      const r = L.flow, total = d.buy + d.sell;
      const bt = T(`买 ${Math.round(d.buy / total * 100)}%`, `Buy ${Math.round(d.buy / total * 100)}%`);
      const st = T(`${Math.round(d.sell / total * 100)}% 卖`, `${Math.round(d.sell / total * 100)}% Sell`);
      text(bt, r.x, r.y, fs, this.color(1));
      const stw = textWidth(st, fs);
      text(st, r.x + r.w - stw, r.y, fs, this.color(-1));
      const x0 = r.x + textWidth(bt, fs) + 9, x1 = r.x + r.w - stw - 9, cy = r.y + rowH / 2 - 1;
      if (x1 - x0 > 20) {
        const mid = x0 + (x1 - x0) * d.buy / total;
        roundRect(g, x0, cy - 2, Math.max(mid - x0 - 1, 1), 4, 1.5); g.fillStyle = this.color(1, 0.85); g.fill();
        roundRect(g, mid + 1, cy - 2, Math.max(x1 - mid - 1, 1), 4, 1.5); g.fillStyle = this.color(-1, 0.85); g.fill();
      }
    }
    // 指标格子
    for (const { rect: r, stat: st } of L.stats) {
      text(st.label, r.x, r.y, fs, this.dim());
      text(st.value, r.x + r.w - textWidth(st.value, fs), r.y, fs, st.tint != null ? this.color(st.tint) : this.ink());
    }
    // 底部小箭头：朝下 = 还有更多指标，朝上 = 收起
    if (L.toggle) {
      const r = L.toggle;
      if (this.hoverToggle) { roundRect(g, r.x + r.w / 2 - 16, r.y, 32, r.h, 4); g.fillStyle = this.ink(0.10); g.fill(); }
      const cx = r.x + r.w / 2, cy = r.y + r.h / 2, sgn = this.showMore ? -1 : 1;
      g.beginPath(); g.moveTo(cx - 5, cy - sgn * 2); g.lineTo(cx, cy + sgn * 2); g.lineTo(cx + 5, cy - sgn * 2);
      g.lineWidth = 1.2; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = this.hoverToggle ? this.ink() : this.dim(); g.stroke();
    }
  },

  // ───────── 页面（添加 / 设置 / 引导） ─────────

  get backRect() { return { x: 0, y: this.headerTop, w: this.padX + 12 + Math.ceil(textWidth(this.pageTitle, this.tabFs)) + 8, h: this.headerH }; },
  pageLayout(width) {
    const rowH = this.layout().rowH, W = width ?? this.width;
    const L = { rows: [], nav: [], footY: 0 };
    let y = this.listTop;
    if (this.page === 'add') { L.field = { x: this.padX, y, w: W - this.padX * 2, h: rowH + 2 }; y += rowH + 2 + 5; }
    for (const r of this.pageRows) {
      const h = r.sep ? 7 : rowH;
      L.rows.push({ x: 0, y, w: W, h }); y += h;
    }
    if (this.pageRows.length < this.pageMinRows) y += rowH * (this.pageMinRows - this.pageRows.length);
    if (this.pageFoot || this.pageNav.length || this.pageDots) {
      y += 5; L.footY = y;
      let x = W - this.padX + 5;
      for (let i = this.pageNav.length - 1; i >= 0; i--) {
        const w = Math.ceil(textWidth(this.pageNav[i][0], this.tabFs)) + 12;
        x -= w;
        L.nav.unshift({ x, y, w, h: rowH + 2 });
        x -= 2;
      }
      y += rowH + 2;
    }
    L.bottom = y + this.padY;
    return L;
  },
  /** 可点的行里第 keySel 个，对应 pageRows 的下标 */
  get keyRow() {
    const live = this.pageRows.map((r, i) => (r.action ? i : -1)).filter((i) => i >= 0);
    return live.length ? live[Math.min(Math.max(this.keySel, 0), live.length - 1)] : null;
  },

  drawPage(g) {
    const rowH = this.layout().rowH, L = this.pageLayout(), fs = this.fs, M = fontMetrics(fs);
    const headMid = this.headerTop + this.headerH / 2, tfs = this.tabFs, TM = fontMetrics(tfs), sfs = this.smallFs, SM = fontMetrics(sfs);
    // 标题条：左边「‹ 页面名」点一下返回
    const bx = this.padX + 3;
    g.beginPath(); g.moveTo(bx + 2, headMid - 3.5); g.lineTo(bx - 2, headMid); g.lineTo(bx + 2, headMid + 3.5);
    g.lineWidth = 1.2; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = this.hoverBack ? this.ink() : this.dim(); g.stroke();
    g.font = `${tfs}px ${FONT_FAMILY}`; g.fillStyle = this.ink();
    g.fillText(this.pageTitle, this.padX + 12, headMid - TM.lineH / 2 - 0.5 + TM.asc);
    if (this.pageAction) {           // 恢复默认：一个转回去的箭头；指着它或等确认时，左边显示一句话
      const a = this.pageAction, r = this.btnRect(this.btnCount - 2), on = this.hoverBtn === this.btnCount - 2 || a.armed;
      if (on) { roundRect(g, r.x + 1, r.y, r.w - 2, r.h, 4); g.fillStyle = this.ink(a.armed ? 0.24 : 0.16); g.fill(); }
      const c = { x: r.x + r.w / 2, y: headMid + 0.3 }, rad = 3.5;
      const ap = (deg) => ({ x: c.x - rad * Math.cos(deg * Math.PI / 180), y: c.y + rad * Math.sin(deg * Math.PI / 180) });
      g.beginPath();
      for (let dgr = -60; dgr <= 215; dgr += 11) { const p = ap(dgr); dgr === -60 ? g.moveTo(p.x, p.y) : g.lineTo(p.x, p.y); }
      const tip = ap(-60);
      g.moveTo(tip.x + 2.7, tip.y - 0.2); g.lineTo(tip.x, tip.y); g.lineTo(tip.x + 0.3, tip.y + 2.7);
      g.lineWidth = 1.2; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = on ? this.ink() : this.dim(); g.stroke();
      if (on) { g.font = `${sfs}px ${FONT_FAMILY}`; g.fillStyle = this.ink(0.85); g.fillText(a.tip, r.x - 5 - textWidth(a.tip, sfs), headMid - SM.lineH / 2 - 0.5 + SM.asc); }
    }
    // 页面右上角是「收起」（和列表页的收起同一个图标：叉）
    const cr = this.btnRect(this.btnCount - 1);
    if (this.hoverBtn === this.btnCount - 1) { roundRect(g, cr.x + 1, cr.y, cr.w - 2, cr.h, 4); g.fillStyle = this.ink(0.16); g.fill(); }
    const c = { x: cr.x + cr.w / 2, y: headMid }, k = 3.5;
    g.beginPath(); g.moveTo(c.x - k, c.y - k); g.lineTo(c.x + k, c.y + k); g.moveTo(c.x + k, c.y - k); g.lineTo(c.x - k, c.y + k);
    g.lineWidth = 1.2; g.lineCap = 'round'; g.strokeStyle = this.hoverBtn === this.btnCount - 1 ? this.ink() : this.dim(); g.stroke();

    // 搜索行：放大镜 + 输入框（输入框本身是网页里真的文本框，盖在这上面）+ 底下一条细线
    if (this.page === 'add') {
      const f = L.field, my = f.y + f.h / 2;
      g.beginPath(); g.ellipse(f.x + 1 + 3.25, my - 4 + 3.25, 3.25, 3.25, 0, 0, Math.PI * 2);
      g.moveTo(f.x + 6.6, my + 1.7); g.lineTo(f.x + 9.2, my + 4.3);
      g.lineWidth = 1.1; g.lineCap = 'round'; g.strokeStyle = this.dim(); g.stroke();
      g.fillStyle = this.dim(0.35); g.fillRect(f.x, f.y + f.h + 1, f.w, 1);
    }
    const kr = this.page === 'add' || this.keyNav ? this.keyRow : null;
    this.pageRows.forEach((r, i) => {
      const rect = L.rows[i];
      if (r.sep) { g.fillStyle = this.dim(0.3); g.fillRect(this.padX, rect.y + rect.h / 2, rect.w - this.padX * 2, 1); return; }
      if (r.action && (this.hoverPRow === i || kr === i)) {
        roundRect(g, 3, rect.y - 1, rect.w - 6, rect.h, 3); g.fillStyle = this.ink(this.hoverPRow === i ? 0.10 : 0.07); g.fill();
      }
      const tx = this.padX + (r.indent || 0);
      if (r.check === true) { roundRect(g, 3, rect.y - 1, rect.w - 6, rect.h, 3); g.fillStyle = this.ink(0.18); g.fill(); }
      let rightW = 0;
      if (r.right) {
        g.font = `${fs}px ${FONT_FAMILY}`;
        rightW = Math.ceil(textWidth(r.right, fs));
        g.fillStyle = r.rightAccent ? this.color(1) : this.dim();
        g.fillText(r.right, rect.x + rect.w - this.padX - rightW, rect.y + M.asc);
        rightW += 8;
      }
      g.font = `${r.bold ? '600 ' : ''}${fs}px ${FONT_FAMILY}`;
      g.fillStyle = r.dim ? this.dim() : this.ink();
      g.fillText(this.fit(r.text, rect.x + rect.w - this.padX - rightW - tx), tx, rect.y + M.asc);
    });
    // 底部：进度点 / 一句提示，右边是文字按钮
    if (L.footY > 0) {
      const y = L.footY;
      g.fillStyle = this.dim(0.3); g.fillRect(this.padX, y - 2.5, this.width - this.padX * 2, 1);
      let fx = this.padX;
      if (this.pageDots) {
        const [cur, total] = this.pageDots;
        for (let i = 0; i < total; i++) {
          g.beginPath(); g.ellipse(fx + i * 8 + 2, y + (rowH + 2) / 2, 2, 2, 0, 0, Math.PI * 2);
          g.fillStyle = this.ink(i === cur ? 0.9 : 0.25); g.fill();
        }
        fx += total * 8 + 4;
      }
      const navLeft = L.nav.length ? L.nav[0].x : this.width - this.padX;
      if (this.pageFoot) {
        g.font = `${sfs}px ${FONT_FAMILY}`; g.fillStyle = this.pageFootAccent ? this.ink() : this.dim();
        g.fillText(this.fit(this.pageFoot, navLeft - fx - 4, sfs), fx, y + 2.5 + SM.asc);
      }
      L.nav.forEach((r, i) => {
        const last = i === L.nav.length - 1;
        if (this.hoverNav === i) { roundRect(g, r.x + 1, r.y, r.w - 2, r.h, 4); g.fillStyle = this.ink(0.16); g.fill(); }
        const t = this.pageNav[i][0];
        g.font = `${tfs}px ${FONT_FAMILY}`; g.fillStyle = last || this.hoverNav === i ? this.ink() : this.dim();
        g.fillText(t, r.x + r.w / 2 - textWidth(t, tfs) / 2, r.y + r.h / 2 - TM.lineH / 2 - 0.5 + TM.asc);
      });
    }
  },

  /** 收起后的笑脸（配置里 miniStyle 是 face 时）：嘴是一条往右上翘的线，末端带箭头，像一根上涨的走势 */
  drawFace(g, side) {
    const u = side / 26, P = (x, y) => [x * u, y * u];
    roundRect(g, 0, 0, side, side, side / 2);
    if (this.cfg.theme !== 'none') { g.fillStyle = panelFill(this.cfg.theme); g.fill(); }
    g.fillStyle = this.ink(); g.strokeStyle = this.ink();
    const ey = 8.4;
    for (const ex of [8.3, 16.3]) {
      g.beginPath(); g.moveTo(...P(ex - 2.3, ey)); g.lineTo(...P(ex + 2.3, ey)); g.lineWidth = 1.0 * u; g.lineCap = 'round'; g.stroke();
      g.beginPath(); g.moveTo(...P(ex - 1.1, ey)); g.bezierCurveTo(...P(ex - 1.2, ey + 3.9), ...P(ex + 1.7, ey + 3.9), ...P(ex + 1.5, ey)); g.closePath(); g.fill();
    }
    g.strokeStyle = this.cfg.color ? rgb(0.85, 0.42, 0.40) : this.ink();
    const tip = P(19.4, 15.0), c2 = P(15.6, 21.4);
    g.beginPath(); g.moveTo(...P(7.0, 16.4)); g.bezierCurveTo(...P(9.0, 21.4), c2[0], c2[1], tip[0], tip[1]);
    g.lineWidth = 1.5 * u; g.lineCap = 'round'; g.stroke();
    const ang = Math.atan2(tip[1] - c2[1], tip[0] - c2[0]);
    g.beginPath();
    g.moveTo(tip[0] - Math.cos(ang - 0.7) * 3.3 * u, tip[1] - Math.sin(ang - 0.7) * 3.3 * u); g.lineTo(tip[0], tip[1]);
    g.lineTo(tip[0] - Math.cos(ang + 0.7) * 3.3 * u, tip[1] - Math.sin(ang + 0.7) * 3.3 * u);
    g.lineJoin = 'round'; g.stroke();
  },

  /** 设置项的下拉列表：浮在那一行的值下面 */
  settingDropY(row) { const L = this.pageLayout(); return row < L.rows.length ? L.rows[row].y + L.rows[row].h + 1 : null; },

  // ───────── 键盘（借到键盘时才会收到） ─────────

  keyDown(key) {
    const d = this.dropdown;
    if (d) {        // 下拉列表开着：方向键在选项里移动
      const n = d.options.length;
      if (key === 'ArrowDown') { this.dropSel = (this.dropSel + 1 + n) % n; this.changed(); }
      else if (key === 'ArrowUp') { this.dropSel = (this.dropSel - 1 + n) % n; this.changed(); }
      else if (key === 'Enter' || key === ' ') { this.dropdown = null; this.changed(); if (this.dropSel >= 0) d.pick(this.dropSel); }
      else if (key === 'Escape') { this.dropdown = null; this.changed(); }
      return true;
    }
    const live = this.pageRows.filter((r) => r.action).length;
    if (this.page === 'list') {
      switch (key) {
        case 'ArrowDown': this.onArrow && this.onArrow(1); return true;
        case 'ArrowUp': this.onArrow && this.onArrow(-1); return true;
        case 'Escape': this.onClickRow && this.onClickRow(null); return true;
        case '=': case '+': this.keyZoom(0.6); return true;
        case '-': case '_': this.keyZoom(1 / 0.6); return true;
        case 'ArrowLeft': this.keyPan(-1); return true;
        case 'ArrowRight': this.keyPan(1); return true;
        case '0': this.resetZoom(); return true;
        case 'Backspace': case 'Delete': if (this.detail) this.onRemove && this.onRemove(); return true;
        default: return false;
      }
    }
    switch (key) {
      case 'ArrowDown': if (live > 0) { this.keySel = this.keyNav ? (this.keySel + 1) % live : 0; this.keyNav = true; this.changed(); } return true;
      case 'ArrowUp': if (live > 0) { this.keySel = this.keyNav ? (this.keySel + live - 1) % live : live - 1; this.keyNav = true; this.changed(); } return true;
      case 'Enter': case ' ': if (this.keyNav && this.keyRow != null) this.pageRows[this.keyRow].action(); return true;
      case 'Escape': this.onBack && this.onBack(); return true;
      default: return false;
    }
  },
}));
