// 鼠标停在拉拉队身上时，它旁边冒出来的气泡：加油 C、休息 R、隐藏 H、退出。照 Mac 版 BubbleView 搬。
'use strict';

class Bubble {
  constructor() {
    this.items = [];             // [{icon, text}]
    this.theme = 'dark';
    this.fontSize = 11;
    this.tailY = 20;             // 尖角指向的高度（拉拉队脑袋的位置）
    this.hover = null;
    this.pressed = null;         // 按下去还没松手的那一项
    this.selected = null;
    this.maxH = 0;               // 气泡最高能有多高；放不下时把行压紧一点
    this.x = 0; this.y = 0;      // 在窗口里的位置（左上角）
  }
  static get tail() { return 6; }
  get rowsN() { return this.items.length; }
  /** 地方不够时把行压紧，但不压到字都挤在一起 */
  get rowH() {
    const fs = this.fontSize, full = Math.ceil(fs * 1.85);
    return this.maxH > 0 && this.items.length ? Math.max(Math.ceil(fs * 1.5), Math.min(full, Math.floor((this.maxH - 8) / this.rowsN))) : full;
  }
  /** 字母按键帽的边长 */
  get cap() { return Math.min(Math.ceil(this.fontSize * 1.28), this.rowH - 3); }
  ink(a = 1) { return this.theme === 'light' ? gray(0.15, a) : gray(0.88, a); }
  get colW() {
    const w = Math.max(0, ...this.items.map((it) => textWidth(it.text, this.fontSize)));
    return Math.ceil(6 + this.cap + 6 + w + 9);
  }
  size() { return { w: this.colW + 6 + Bubble.tail, h: this.rowH * this.rowsN + 8 }; }
  rowRect(i) { return { x: 3, y: 4 + i * this.rowH, w: this.colW, h: this.rowH }; }
  /** 窗口里的这一点落在第几项上 */
  rowAt(px, py) {
    const p = { x: px - this.x, y: py - this.y };
    for (let i = 0; i < this.items.length; i++) if (inRect(p, this.rowRect(i))) return i;
    return null;
  }
  contains(px, py, pad = 0) {
    const s = this.size();
    return px >= this.x - pad && px < this.x + s.w + pad && py >= this.y - pad && py < this.y + s.h + pad;
  }

  draw(g) {
    const { w: W, h } = this.size(), bodyW = W - Bubble.tail, r = 7;
    const ty = Math.min(Math.max(this.tailY, r + 7), h - r - 7), tw = 5.5, tip = W - 0.5;
    g.save();
    g.translate(this.x, this.y);
    // 外形是一笔画成的：右边的小尖角是从边上平滑鼓出来的一个小弧，不是硬贴上去的三角
    g.beginPath();
    g.moveTo(r, 0);
    g.arcTo(bodyW, 0, bodyW, r, r);
    g.lineTo(bodyW, ty - tw);
    g.bezierCurveTo(bodyW, ty - tw * 0.45, tip - 1.5, ty - 1.6, tip, ty);
    g.bezierCurveTo(tip - 1.5, ty + 1.6, bodyW, ty + tw * 0.45, bodyW, ty + tw);
    g.arcTo(bodyW, h, bodyW - r, h, r);
    g.arcTo(0, h, 0, h - r, r);
    g.arcTo(0, 0, r, 0, r);
    g.closePath();
    g.fillStyle = panelFill(this.theme, true); g.fill();
    const fs = this.fontSize, M = fontMetrics(fs), cap = this.cap;
    this.items.forEach((it, i) => {
      const rr = this.rowRect(i), q = { x: rr.x + 1, y: rr.y + 1, w: rr.w - 2, h: rr.h - 2 };
      const down = this.pressed === i, sel = this.selected === i, on = this.hover === i || down || sel;
      const bg = down ? 0.34 : (this.hover === i ? (sel ? 0.26 : 0.16) : (sel ? 0.18 : 0));
      if (bg > 0) { roundRect(g, q.x, q.y, q.w, q.h, 5); g.fillStyle = this.ink(bg); g.fill(); }
      const tint = on ? this.ink() : this.ink(0.6);
      const midY = q.y + q.h / 2;
      const box = { x: q.x + 5, y: midY - cap / 2, w: cap, h: cap };
      const letter = { rest: 'R', cheer: 'C', hide: 'H' }[it.icon];
      if (letter) {
        // 字母画成一个小键帽：一看就知道是可以按的键
        roundRect(g, box.x + 0.5, box.y + 0.5, box.w - 1, box.h - 1, 3.5);
        g.fillStyle = this.ink(sel ? 0.85 : (on ? 0.2 : 0.1)); g.fill();
        g.strokeStyle = this.ink(on ? 0.55 : 0.3); g.lineWidth = 1; g.stroke();
        const ls = fs * 0.78;
        g.font = `600 ${ls}px ${FONT_FAMILY}`;
        g.fillStyle = sel ? (this.theme === 'light' ? gray(1) : gray(0.12)) : tint;
        const lw = g.measureText(letter).width, lm = fontMetrics(ls);
        g.fillText(letter, box.x + box.w / 2 - lw / 2, box.y + box.h / 2 - lm.lineH / 2 + lm.asc);
      } else {
        // 退出：电源符号，没有键帽（它没有快捷键）
        const k = fs * 0.32, cx = box.x + box.w / 2, cy = box.y + box.h / 2;
        g.beginPath();
        g.arc(cx, cy + 0.3, k, -50 * Math.PI / 180, 230 * Math.PI / 180, false);
        g.moveTo(cx, cy - k - 0.5); g.lineTo(cx, cy);
        g.lineWidth = 1.2; g.lineCap = 'round'; g.strokeStyle = tint; g.stroke();
      }
      g.font = `${fs}px ${FONT_FAMILY}`;
      g.fillStyle = on ? this.ink() : this.ink(0.8);
      g.fillText(it.text, box.x + box.w + 7, midY - M.lineH / 2 + M.asc);
    });
    g.restore();
  }
}
