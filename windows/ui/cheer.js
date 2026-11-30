// 拉拉队：姿势数据和画法。照 Mac 版 main.swift 的 Pose、armPoints、pomTargets、stepSecondary、drawCheer、drawCheerPass 逐行搬过来，
// 坐标都是「38 格」：小人那一块边长 38 格，x 往右、y 往下（和 Mac 版翻转过的坐标一样）。
'use strict';

class Pose {
  constructor(o = {}) {
    this.aL = -50; this.aR = -50;     // 左臂、右臂的角度
    this.leg = 3.4;                    // 两脚各离中线多远
    this.liftL = 0; this.liftR = 0;    // 脚抬起多高（负数是抬起）
    this.hop = 0;                      // 离地多高：负数是跳起来，正数是下蹲
    this.lean = 0;                     // 上身往哪边倾
    this.spin = 0;                     // 星号转了几格（1 格 = 60°）
    this.toss = 0;                     // 花球抛到哪了：0 在手里，0→1 是抛起、在空中转、落回手里
    this.face = 1;                     // 表情：0 闭眼  1 平时  2 用力  3 偷看  4 淡淡一笑
    this.blink = false;
    this.z = 0;                        // 睡着时头边飘的 z：0 是没有，其余是飘到哪了（0–1 循环）
    this.tuck = 0;                     // 手往脸边收多少
    Object.assign(this, o);
  }
  mix(o, t) {
    const m = (a, b) => a + (b - a) * t;
    return new Pose({
      aL: m(this.aL, o.aL), aR: m(this.aR, o.aR), leg: m(this.leg, o.leg), liftL: m(this.liftL, o.liftL), liftR: m(this.liftR, o.liftR),
      hop: m(this.hop, o.hop), lean: m(this.lean, o.lean), spin: m(this.spin, o.spin), toss: m(this.toss, o.toss),
      face: t < 0.35 ? this.face : o.face, z: o.z, tuck: m(this.tuck, o.tuck),
    });
  }
  /** 休息时也不是一动不动：慢慢呼吸、轻轻晃；睡着时头边飘 z，每隔一阵睁一只眼偷看一下 */
  static resting(t, asleep) {
    const p = Pose.rest();
    const breath = Math.sin(t * 2 * Math.PI / 3.4);
    p.hop = 1.2 + 0.7 * breath;
    p.aL = -32 - 2.5 * breath; p.aR = -32 - 2.5 * breath;
    p.lean = 0.45 * Math.sin(t * 2 * Math.PI / 7.8);
    if (!asleep) p.face = 1;
    if (asleep) {
      p.z = ((t / 4.2) % 1) * 0.98 + 0.01;
      const c = t % 11;
      if (c > 9.6 && c < 10.5) p.face = 3;
    }
    return p;
  }
  static rest() { return new Pose({ aL: -32, aR: -32, leg: 3.2, hop: 0.9, lean: 0, spin: 0, face: 0 }); }
}

const loosePomSpot = { x: 15.6, y: 30.6 };

/** 一个拉拉队员：它的姿势、跟随动作（花球和头慢半拍）、画法 */
class Mascot {
  constructor() {
    this.pose = new Pose();
    this.pomPos = [];                 // 两个花球现在在哪（38 格）
    this.pomVel = [{ x: 0, y: 0 }, { x: 0, y: 0 }];
    this.headOff = { x: 0, y: 0 };    // 头相对脖子偏了多少
    this.headVel = { x: 0, y: 0 };
    this.lastHead = null;
    this.flutter = 0;                 // 花球穗子抖动的相位
    this.lastStep = 0;
    this.fixedStep = null;
    this.legCut = 0.9;                // 画的时候腿短一点（胯以上整体往下放），显得更圆更可爱
    this.zFade = 1;
    this.facing = false;
    this.onBoard = false;             // 站在展开的面板上沿
    this.behind = 0;                  // 换花球：手背到身后的程度
    this.dig = 0;                     // 在身后翻找
    this.offsetX = 0;                 // 整个人往右挪了多少（38 格）
    this.fade = 1;
    this.heldLeft = true;
    this.emptyL = 0;
    this.loosePom = null;
    this.loosePomRot = 0;
    this.isAway = false;
    this.cup = false;
    this.frown = 0;
    this.sip = 0;
    this.thumb = 0;
    this.steam = 0;
    this.pillHot = false;
    this.curious = 0;
    this.gaze = { x: 0, y: 0 };
    this.greenUp = false;
    this.cfg = defaultConfig();
  }

  get drawnPose() { const q = new Pose(this.pose); q.hop += this.legCut; return q; }
  setPose(p) { this.pose = p; this.stepSecondary(); }

  /** 手臂的三个点（肩、肘、手），以 38 格为单位 */
  armPoints(p) {
    const shoulder = { x: 19 + p.lean, y: 17.4 + p.hop };
    const out = [];
    for (const [side, deg] of [[-1, p.aL], [1, p.aR]]) {
      const behind = this.behind;
      const a = (deg + (-78 - deg) * behind) * Math.PI / 180;
      const full = 10.0 * (side < 0 ? 1 - 0.17 * this.emptyL : 1);
      const reach = full - 4.9 * behind - 3.2 * p.tuck * (1 - behind);
      const sh = { x: shoulder.x + side * 1.0, y: shoulder.y };
      const d = this.dig * side;
      let h = { x: sh.x + side * Math.cos(a) * reach, y: sh.y - Math.sin(a) * reach + d * 0.5 };
      // 手举到头边时花球挨着脸颊，但不盖到脸上
      const headC = { x: 19 + p.lean * 1.25, y: 10.4 + p.hop }, keep = 5.4 + 4.0;
      const gx = h.x - headC.x, gy = h.y - headC.y, gd = Math.max(Math.hypot(gx, gy), 0.001);
      if (gd < keep && behind < 0.01) {
        const ox = Math.abs(gx) < 0.5 ? side : gx / gd, oy = Math.abs(gx) < 0.5 ? -0.3 : gy / gd, on = Math.hypot(ox, oy);
        h = { x: headC.x + ox / on * keep, y: headC.y + oy / on * keep };
      }
      if (side > 0 && this.sip > 0.001 && behind < 0.01) {         // 喝茶：右手把杯子举到嘴边
        const mouth = { x: headC.x + 3.9, y: headC.y + 5.4 };
        h = { x: h.x + (mouth.x - h.x) * this.sip, y: h.y + (mouth.y - h.y) * this.sip };
      }
      if (side > 0 && this.curious > 0.001 && behind < 0.01) {     // 「嗯？」：右手抬到下巴旁边
        const chin = { x: headC.x + 6.0, y: headC.y + 6.6 };
        h = { x: h.x + (chin.x - h.x) * this.curious, y: h.y + (chin.y - h.y) * this.curious };
      }
      // 手肘：手离肩膀比臂长近多少，手肘就弯出去多少（朝下、朝外）
      const ax = h.x - sh.x, ay = h.y - sh.y, al = Math.max(Math.hypot(ax, ay), 0.01);
      const nx = side * 0.92, ny = 0.39;
      const slack = Math.max(0, full * full - al * al);
      const bendOut = Math.sqrt(slack) / 2 * 0.95 * (1 - behind);
      const sag = (0.5 + 1.2 * Math.abs(Math.cos(a))) * (1 - behind) * (1 - p.tuck);
      const ex = (sh.x + h.x) / 2 + nx * bendOut + side * (0.5 * Math.sin(a) + (2.2 - d * 0.4) * behind);
      const ey = (sh.y + h.y) / 2 + ny * bendOut + sag + d * 0.35;
      const elbow = { x: ex, y: ey };
      // 举起的手臂如果贴着头的边缘过去，会把头的轮廓线盖掉一段：手肘往外弓
      if (behind < 0.01) {
        const vx = h.x - sh.x, vy = h.y - sh.y;
        const tt = Math.min(Math.max(((headC.x - sh.x) * vx + (headC.y - sh.y) * vy) / Math.max(vx * vx + vy * vy, 0.01), 0.25), 1);
        const qx = sh.x + vx * tt - headC.x, qy = sh.y + vy * tt - headC.y;
        const qd = Math.max(Math.hypot(qx, qy), 0.01), need = 5.4 + 2.3;
        if (qd < need) { elbow.x += qx / qd * (need - qd) * 1.25; elbow.y += qy / qd * (need - qd) * 1.25; }
      }
      out.push({ sh, elbow, h });
    }
    return out;
  }

  /** 花球该在的位置：平时在手上，抛起来时沿一条弧线离开手 */
  pomTargets(p) {
    const arc = 4 * p.toss * (1 - p.toss);
    return this.armPoints(p).map((a, i) => ({ x: a.h.x + (i === 0 ? -1 : 1) * 1.0 * arc, y: a.h.y - 7 * arc }));
  }

  /** 姿势没变的那些帧也要让花球和头的弹簧接着走。返回它们是不是还在动 */
  stepIdle() {
    if (this.fixedStep != null) return false;
    this.stepSecondary();
    const moving = this.pomVel.some((v) => Math.hypot(v.x, v.y) > 0.15) || Math.hypot(this.headVel.x, this.headVel.y) > 0.15;
    const tg = this.pomTargets(this.drawnPose);
    const off = this.pomPos.length === 2 && this.pomPos.some((p, i) => Math.hypot(p.x - tg[i].x, p.y - tg[i].y) > 0.03);
    return moving || off || (this.emptyL > 0 && this.emptyL < 1);
  }

  /** 花球和头按弹簧往该在的位置追一步 */
  stepSecondary() {
    const now = performance.now() / 1000;
    let dt = this.fixedStep != null ? this.fixedStep : Math.min(Math.max(now - this.lastStep, 1 / 120), 1 / 15);
    const goal = this.heldLeft ? 0 : 1;
    this.emptyL += (goal - this.emptyL) * Math.min(1, dt * 9);
    if (Math.abs(this.emptyL - goal) < 0.01) this.emptyL = goal;
    this.lastStep = now;
    const targets = this.pomTargets(this.drawnPose), head = { x: 19 + this.pose.lean * 1.25, y: 10.4 + this.pose.hop };
    if (this.pomPos.length !== 2) { this.pomPos = targets; this.lastHead = head; return; }
    if (this.behind > 0.02) {
      const h = Math.max(dt, 1 / 120);
      this.pomVel = targets.map((t, i) => ({ x: (t.x - this.pomPos[i].x) / h, y: (t.y - this.pomPos[i].y) / h }));
      this.pomPos = targets; this.lastHead = head; return;
    }
    const last = this.lastHead || head;
    const headMove = { x: head.x - last.x, y: head.y - last.y };
    this.lastHead = head;
    this.headOff.x -= headMove.x * 0.5; this.headOff.y -= headMove.y * 0.5;
    while (dt > 0) {
      const h = Math.min(dt, 1 / 120); dt -= 1 / 120;
      for (let i = 0; i < 2; i++) {
        const w = 24, z = 0.42, v = this.pomVel[i], p = this.pomPos[i], t = targets[i];
        v.x += (w * w * (t.x - p.x) - 2 * z * w * v.x) * h;
        v.y += (w * w * (t.y - p.y) - 2 * z * w * v.y) * h;
        p.x += v.x * h; p.y += v.y * h;
        const dx = p.x - t.x, dy = p.y - t.y, d = Math.hypot(dx, dy), lim = 1.4;
        if (d > lim) { p.x = t.x + dx / d * lim; p.y = t.y + dy / d * lim; }
      }
      const w = 30, z = 0.5, o = this.headOff, hv = this.headVel;
      hv.x += (-w * w * o.x - 2 * z * w * hv.x) * h; hv.y += (-w * w * o.y - 2 * z * w * hv.y) * h;
      o.x += hv.x * h; o.y += hv.y * h;
      o.x = Math.min(Math.max(o.x, -0.45), 0.45); o.y = Math.min(Math.max(o.y, -0.2), 0.7);
      this.flutter += h * 34 * Math.min(1, (Math.hypot(this.pomVel[0].x, this.pomVel[0].y) + Math.hypot(this.pomVel[1].x, this.pomVel[1].y)) / 30);
    }
  }

  pillRect(side) { const u = side / 38; return { x: 11.5 * u, y: 32.4 * u, w: 15 * u, h: 3.4 * u }; }
  loosePomRect(side) { const u = side / 38, c = this.loosePom || loosePomSpot; return { x: (c.x - 4.2) * u, y: (c.y - 4.2) * u, w: 8.4 * u, h: 8.4 * u }; }

  pomAccent() {
    switch (this.cfg.pomColor) {
      case 'red': return rgb(0.90, 0.45, 0.42);
      case 'green': return rgb(0.42, 0.74, 0.53);
      case 'yellow': return rgb(0.90, 0.74, 0.36);
      case 'blue': return rgb(0.42, 0.62, 0.95);
      case 'white': return gray(0.93);
      default: return this.cfg.color ? upDownColor(1, this.greenUp) : gray(0.93);
    }
  }

  /** 画在 g 上：(0,0) 是小人那一块的左上角，边长 side */
  draw(g, side) {
    const u = side / 38;
    if (!this.onBoard) {
      // 脚下那块板：就是收起来的看板，颜色和面板一样，点它展开；鼠标指着时亮一点
      const r = this.pillRect(side);
      roundRect(g, r.x, r.y, r.w, r.h, r.h / 2);
      g.fillStyle = panelFill(this.cfg.theme, true); g.fill();
      if (this.pillHot) { g.fillStyle = this.cfg.theme === 'light' ? gray(0.15, 0.16) : gray(0.88, 0.22); g.fill(); }
    }
    if (this.fade > 0.99) {
      g.save(); g.translate(this.offsetX * u, 0); this.drawPass(g, side); g.restore();
    } else if (this.fade > 0.01) {
      // 淡出时整个人作为一张图一起变淡（和 Mac 版一样）：一笔一笔各自变淡的话，被压住的描边会透出来
      const t = g.getTransform(), k = Math.hypot(t.a, t.b) || 1;
      const off = this.fadeCanvas || (this.fadeCanvas = document.createElement('canvas'));
      const px = Math.ceil(side * k);
      if (off.width !== px) { off.width = px; off.height = px; }
      const og = off.getContext('2d');
      og.setTransform(1, 0, 0, 1, 0, 0); og.clearRect(0, 0, px, px);
      og.setTransform(k, 0, 0, k, 0, 0); og.translate(this.offsetX * u, 0);
      this.drawPass(og, side);
      g.save(); g.globalAlpha *= this.fade; g.drawImage(off, 0, 0, side, side); g.restore();
    }
    if (this.loosePom) {
      const c = this.loosePom, sw = Math.pow(u, 0.85);
      g.beginPath();
      for (let k = 0; k < 3; k++) {
        const a = k * Math.PI / 3 + this.loosePomRot;
        g.moveTo((c.x - Math.cos(a) * 2.8) * u, (c.y - Math.sin(a) * 2.8) * u); g.lineTo((c.x + Math.cos(a) * 2.8) * u, (c.y + Math.sin(a) * 2.8) * u);
      }
      g.lineCap = 'round';
      g.lineWidth = 3.5 * sw; g.strokeStyle = gray(0.17); g.stroke();
      g.lineWidth = 2.0 * sw; g.strokeStyle = this.pomAccent(); g.stroke();
    }
  }

  drawPass(g, side) {
    const u = side / 38;
    const p = this.drawnPose;
    const lift = Math.min(this.pose.hop, 0);
    const behind = this.behind;
    const ink = gray(0.93), halo = gray(0.17), accent = this.pomAccent();
    const sw = Math.pow(u, 0.85);
    const P = (x, y) => [x * u, y * u];
    g.lineCap = 'round'; g.lineJoin = 'round';
    const stroke = (path, w, color) => {
      g.lineCap = 'round'; g.lineJoin = 'round';
      g.lineWidth = (w + 1.5) * sw; g.strokeStyle = halo; g.stroke(path);
      g.lineWidth = w * sw; g.strokeStyle = color; g.stroke(path);
    };

    // 躯干和腿：比例上躯干短、腿长
    const hipY = 21.6 + p.hop;
    const body = new Path2D();
    body.moveTo(...P(19 + p.lean, 14.4 + p.hop)); body.lineTo(...P(19, hipY));
    for (const [side2, footLift] of [[-1, p.liftL], [1, p.liftR]]) {
      const ax = 19 + side2 * p.leg, ay = 30.4 + lift + footLift;
      const airborne = lift + footLift < -0.4;
      const wide = p.leg > 5.0;
      const ft = airborne ? (wide ? 0.75 : 0.9) : (wide ? 0.6 : 1.0), fl = 1.7;
      body.moveTo(...P(19, hipY)); body.lineTo(...P(ax, ay));
      body.lineTo(...P(ax + side2 * Math.cos(ft) * fl, ay + Math.sin(ft) * fl));
    }
    // 手臂和花球的路径先算好。手臂在头之前画，花球在最后画
    const hands = [], arms = new Path2D(), armGeo = this.armPoints(p);
    for (const a of armGeo) {
      const h = P(a.h.x, a.h.y), e = P(a.elbow.x, a.elbow.y);
      arms.moveTo(...P(a.sh.x, a.sh.y)); arms.bezierCurveTo(e[0], e[1], e[0], e[1], h[0], h[1]);
      hands.push({ x: h[0], y: h[1] });
    }
    const star = new Path2D();
    const targets = this.pomTargets(p);
    if (behind > 0.02 && this.pomPos.length === 2) this.pomPos = targets.map((t) => ({ ...t }));
    for (let i = 0; i < 2; i++) {
      if (i === 0 && !this.heldLeft) continue;
      if (i === 1 && this.cup) continue;
      const dir = i === 0 ? -1 : 1;
      let c = this.pomPos.length === 2 && behind <= 0.02 ? { ...this.pomPos[i] } : { ...targets[i] };
      const hcx = 19 + p.lean * 1.25, hcy = 10.4 + p.hop, clear = 5.4 + 3.7;
      const qx = c.x - hcx, qy = c.y - hcy, qd = Math.max(Math.hypot(qx, qy), 0.001);
      if (qd < clear && behind <= 0.02 && p.toss <= 0.001 && !(i === 1 && this.curious > 0.3)) c = { x: hcx + qx / qd * clear, y: hcy + qy / qd * clear };
      const lagX = c.x - targets[i].x, speed = Math.min(1, Math.hypot(this.pomVel[i].x, this.pomVel[i].y) / 26);
      const cx = Math.min(Math.max(c.x, 4.1), 33.9) * u, cy = Math.max(c.y, 4.1) * u;
      const hide = Math.min(Math.max((behind - 0.34) / 0.3, 0), 1);
      const size = 2.8 * u * (1 - hide * hide * (3 - 2 * hide));
      for (let k = 0; k < 3; k++) {
        const a = (k + (p.toss * 5 + p.spin) * dir) * Math.PI / 3 + lagX * 0.2;
        const len = size * (1 + 0.13 * speed * Math.sin(this.flutter + k * 2.1 + i * 1.3));
        star.moveTo(cx - Math.cos(a) * len, cy - Math.sin(a) * len);
        star.lineTo(cx + Math.cos(a) * len, cy + Math.sin(a) * len);
      }
    }

    // 手背到身后时（换花球）：手臂和花球真的在身体后面，先画它们，再画躯干和腿盖上去
    const armsBehind = behind > 0.66;
    if (armsBehind) {
      stroke(arms, 2.2, ink);
      if (behind < 0.95) stroke(star, 2.0, accent);
    }
    stroke(body, 2.2, ink);
    if (!armsBehind) {
      // 平时：手臂压在躯干上，但在头之前画；手臂的描边会在肩膀处横切过躯干，用整段躯干本体盖回去
      stroke(arms, 2.2, ink);
      const patch = new Path2D();
      const neckT = 1.9 / Math.max(hipY - 14.4 - p.hop, 0.1);
      patch.moveTo(...P(19 + p.lean * (1 - neckT), 16.3 + p.hop)); patch.lineTo(...P(19, hipY));
      g.lineWidth = 2.2 * sw; g.lineCap = 'round'; g.strokeStyle = ink; g.stroke(patch);
    } else {
      // 手在身后时，肩膀这一块画得和平时一模一样：肩头的圆、手臂从肩膀出来的前三成（带描边），再把躯干中间盖回白色
      const roots = new Path2D();
      for (const a of armGeo) {
        const shp = P(a.sh.x, a.sh.y), rr = (2.2 + 1.5) / 2 * sw;
        g.beginPath(); g.ellipse(shp[0], shp[1], rr, rr, 0, 0, Math.PI * 2); g.fillStyle = halo; g.fill();
        roots.moveTo(...shp);
        for (const t of [0.1, 0.2, 0.3]) {
          const A = (1 - t) ** 3, B = 3 * (1 - t) * t, C = t ** 3;
          roots.lineTo(...P(A * a.sh.x + B * a.elbow.x + C * a.h.x, A * a.sh.y + B * a.elbow.y + C * a.h.y));
        }
      }
      g.lineJoin = 'round';
      g.lineCap = 'butt'; g.lineWidth = (2.2 + 1.5) * sw; g.strokeStyle = halo; g.stroke(roots);
      g.lineCap = 'round'; g.lineWidth = 2.2 * sw; g.strokeStyle = ink; g.stroke(roots);
      const cover = new Path2D(), nT = 1.9 / Math.max(hipY - 14.4 - p.hop, 0.1);
      cover.moveTo(...P(19 + p.lean * (1 - nT), 16.3 + p.hop)); cover.lineTo(...P(19, hipY));
      g.lineWidth = 2.2 * sw; g.lineCap = 'round'; g.strokeStyle = ink; g.stroke(cover);
    }

    // 睡着时的 z：一串斜体小 z，从头边冒出来，越飘越高、越大，然后淡掉
    if (p.z > 0) {
      for (let k = 0; k < 3; k++) {
        const t = (p.z + k / 3) % 1;
        const a = Math.pow(Math.sin(Math.PI * t), 1.6) * this.zFade;
        const r = (0.45 + 0.8 * t) * u;
        const cx = (19 + p.lean * 1.25 + 5.8 + 8.2 * t + 0.4 * Math.sin(t * 2 * Math.PI)) * u;
        const cy = (10.4 + p.hop - 1.6 - 6.6 * t) * u;
        const sk = r * 0.35;
        const zp = new Path2D();
        zp.moveTo(cx - r + sk, cy - r); zp.lineTo(cx + r + sk, cy - r);
        zp.lineTo(cx - r - sk, cy + r); zp.lineTo(cx + r - sk, cy + r);
        g.lineCap = 'round'; g.lineJoin = 'round';
        g.lineWidth = 1.35 * sw; g.strokeStyle = gray(0.17, 0.36 * a); g.stroke(zp);
        g.lineWidth = 0.65 * sw; g.strokeStyle = gray(0.93, a); g.stroke(zp);
      }
    }

    // 「嗯？」的问号：从头的右上角冒出来
    if (this.curious > 0.05 && behind < 0.01) {
      const k = this.curious * this.curious * (3 - 2 * this.curious);
      const qx = (19 + p.lean * 1.25 + 7.6) * u, qy = (10.4 + p.hop - 5.6 - 0.6 * k) * u, q = 1.25 * u * (0.6 + 0.4 * k);
      const mark = new Path2D();
      mark.moveTo(qx - q, qy - q * 0.9);
      mark.bezierCurveTo(qx - q, qy - q * 2.3, qx + q, qy - q * 2.3, qx + q, qy - q * 0.9);
      mark.bezierCurveTo(qx + q, qy - q * 0.1, qx, qy - q * 0.1, qx, qy + q * 0.7);
      g.lineCap = 'round'; g.lineJoin = 'round';
      g.lineWidth = 1.9 * sw; g.strokeStyle = gray(0.17, 0.45 * k); g.stroke(mark);
      g.lineWidth = 0.95 * sw; g.strokeStyle = gray(0.93, k); g.stroke(mark);
      g.beginPath(); g.ellipse(qx, qy + q * 1.5 + 0.34 * u, 0.34 * u, 0.34 * u, 0, 0, Math.PI * 2); g.fillStyle = gray(0.93, k); g.fill();
    }

    // 脑袋：实心圆，五官用深色刻在上面
    const hc = { x: (19 + p.lean * 1.25 + this.headOff.x) * u, y: (10.4 + p.hop + this.headOff.y) * u }, hr = 5.4 * u;
    const head = new Path2D(); head.ellipse(hc.x, hc.y, hr, hr, 0, 0, Math.PI * 2);
    g.lineWidth = 1.5 * sw; g.strokeStyle = halo; g.stroke(head);
    g.fillStyle = ink; g.fill(head);
    const feat = gray(0.10);
    g.strokeStyle = feat; g.fillStyle = feat;
    // 五官不是贴死在脸上的：身体往哪边倾，脸就往哪边看；跳起来时抬头，蹲下去时低头
    const ox = p.lean * 0.55 + this.gaze.x * 0.75, oy = Math.min(Math.max(p.hop * 0.15, -0.4), 0.4) + this.gaze.y * 0.55;
    const fp = (dx, dy) => [hc.x + (dx + ox) * u, hc.y + (dy + oy) * u];
    const f = new Path2D();
    const ex = 2.35, ey = -2.3, my = 2.75;
    const lid = (dx, half = 0.95, closed = true) => {
      const l = new Path2D();
      if (closed) {         // 闭着的眼睛：中间微微往下兜的一小段弧（‿）
        l.moveTo(...fp(dx - half, ey + 0.1));
        l.bezierCurveTo(...fp(dx - half * 0.5, ey + 0.55), ...fp(dx + half * 0.5, ey + 0.55), ...fp(dx + half, ey + 0.1));
        g.lineWidth = 0.95 * sw; g.lineCap = 'round'; g.stroke(l);
        return;
      }
      l.moveTo(...fp(dx - half, ey)); l.lineTo(...fp(dx + half, ey));
      g.lineWidth = 0.7 * sw; g.lineCap = 'round'; g.stroke(l);
    };
    const halfEye = (dx) => {
      lid(dx, 1.25, false);                       // 眉毛
      const e = new Path2D();                     // 眼睛是一个圆，上面一小部分被眉毛遮住
      e.moveTo(...fp(dx - 1.0, ey));
      e.bezierCurveTo(...fp(dx - 1.1, ey + 2.05), ...fp(dx + 1.1, ey + 2.05), ...fp(dx + 1.0, ey));
      e.closePath(); g.fill(e);
    };
    const flatMouth = (w) => { f.moveTo(...fp(0.3 - w, my)); f.lineTo(...fp(0.3 + w, my)); };
    const strokeF = () => { g.lineWidth = 1.05 * sw; g.lineCap = 'round'; g.lineJoin = 'round'; g.stroke(f); };
    switch (p.face) {
      case 2: {    // 用力：嘴张成一个小小的 o
        halfEye(-ex); halfEye(ex); strokeF();
        const c = fp(0.3, my);
        g.beginPath(); g.ellipse(c[0], c[1], 0.8 * u, 0.58 * u, 0, 0, Math.PI * 2); g.lineWidth = 0.6 * sw; g.stroke();
        break;
      }
      case 4: {    // 淡淡一笑：嘴是一小段往右上翘的弧
        halfEye(-ex); halfEye(ex); strokeF();
        const s = new Path2D();
        s.moveTo(...fp(-0.7, my + 0.25)); s.bezierCurveTo(...fp(0.0, my + 0.6), ...fp(0.9, my + 0.35), ...fp(1.4, my - 0.35));
        g.lineWidth = 0.8 * sw; g.lineCap = 'round'; g.stroke(s);
        break;
      }
      case 0:      // 放松：眼睛闭上
        lid(-ex); lid(ex); flatMouth(0.6); strokeF(); break;
      case 3:      // 偷看：一只眼闭着，一只半睁
        lid(-ex); flatMouth(0.6); halfEye(ex); strokeF(); break;
      default:     // 平时：半垂眼，嘴是一条短横线
        if (p.blink) { lid(-ex); lid(ex); } else { halfEye(-ex); halfEye(ex); }
        if (this.frown > 0.03) {
          strokeF();
          const hw = (0.85 - 0.22 * this.frown) * u, hh = (0.05 + 0.36 * this.frown) * u, c = fp(0.3, my);
          g.beginPath(); g.ellipse(c[0], c[1], hw, hh, 0, 0, Math.PI * 2); g.lineWidth = (1.05 - 0.45 * this.frown) * sw; g.stroke();
        } else { flatMouth(0.85); strokeF(); }
    }

    // 最上面一层：花球
    if (!armsBehind && behind < 0.95) stroke(star, 2.0, accent);
    // 比赞：手留在原位，末端变成一只小小的连指手套
    if (this.thumb > 0.02 && behind < 0.5 && hands.length === 2) {
      const a = armGeo[0], hp = hands[0], k = this.thumb;
      const pop = k < 1 ? k * (1 + 0.35 * Math.sin(Math.PI * k)) : 1;
      const fr = 1.3 * u * pop;
      const nub = new Path2D();
      nub.moveTo(hp.x + 0.25 * u, hp.y - fr * 0.55); nub.lineTo(hp.x + 0.35 * u, hp.y - fr * 0.55 - 1.05 * u * pop);
      const fist = new Path2D(); fist.ellipse(hp.x, hp.y, fr, fr * 0.9, 0, 0, Math.PI * 2);
      g.lineCap = 'round';
      g.lineWidth = (1.35 + 1.5) * sw; g.strokeStyle = halo; g.stroke(nub);
      g.lineWidth = 1.5 * sw; g.stroke(fist);
      g.lineWidth = 1.35 * sw; g.strokeStyle = ink; g.stroke(nub);
      g.fillStyle = ink; g.fill(fist);
      const e = P(a.elbow.x, a.elbow.y), join = new Path2D();
      join.moveTo(hp.x + (e[0] - hp.x) * 0.45, hp.y + (e[1] - hp.y) * 0.45); join.lineTo(hp.x, hp.y);
      g.lineWidth = 2.2 * sw; g.strokeStyle = ink; g.stroke(join);
    }
    // 喝茶的杯子：杯子和花球一个颜色；端在胸前时冒热气，举到嘴边时往里倾
    if (this.cup && behind < 0.66 && hands.length === 2) {
      const hpt = hands[1], cw = 3.0 * u, chh = 3.1 * u;
      g.save();
      g.translate(hpt.x, hpt.y - 0.9 * u);
      g.rotate(-0.55 * this.sip);
      g.scale(1 - behind, 1 - behind);
      const handle = new Path2D();
      handle.arc(cw / 2, 0.1 * u, 1.05 * u, -80 * Math.PI / 180, 80 * Math.PI / 180, false);
      g.lineWidth = 2.1 * sw; g.strokeStyle = halo; g.stroke(handle);
      g.lineWidth = 0.8 * sw; g.strokeStyle = accent; g.stroke(handle);
      roundRect(g, -cw / 2, -chh / 2, cw, chh, 0.7 * u);
      g.lineWidth = 1.5 * sw; g.strokeStyle = halo; g.stroke();
      g.fillStyle = accent; g.fill();
      g.restore();
      if (this.sip < 0.35) {
        const vis = (1 - this.sip / 0.35) * (1 - behind);
        const topY = hpt.y - 0.9 * u - chh / 2 - 0.5 * u;
        for (let k = 0; k < 3; k++) {
          const t = (this.steam + k / 3) % 1;
          const a = Math.pow(Math.sin(Math.PI * t), 1.5) * vis;
          const x = hpt.x + (k - 1) * 0.8 * u + 0.55 * u * Math.sin(t * 2 * Math.PI + k * 2.1);
          const y = topY - 4.6 * u * t, hgt = (0.9 + 0.9 * t) * u, wd = (0.45 + 0.35 * t) * u;
          const st = new Path2D(); st.moveTo(x, y);
          st.bezierCurveTo(x + wd, y - hgt * 0.33, x - wd, y - hgt * 0.66, x, y - hgt);
          g.lineCap = 'round';
          g.lineWidth = 1.35 * sw; g.strokeStyle = gray(0.17, 0.36 * a); g.stroke(st);
          g.lineWidth = 0.65 * sw; g.strokeStyle = gray(0.93, a); g.stroke(st);
        }
      }
    }
  }
}

// ───────── 画图用的小工具（看板也用） ─────────

function gray(w, a = 1) { const v = Math.round(w * 255); return a >= 1 ? `rgb(${v},${v},${v})` : `rgba(${v},${v},${v},${a})`; }
function rgb(r, g, b, a = 1) { return `rgba(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)},${a})`; }
/** 涨跌的颜色：d 是 1 涨 / -1 跌；greenUp 表示这一页绿涨红跌 */
function upDownColor(d, greenUp, a = 1) {
  const dir = greenUp ? -d : d;
  return dir > 0 ? rgb(0.85, 0.42, 0.40, a) : rgb(0.40, 0.70, 0.50, a);
}
/** 面板的底色 */
function panelFill(theme, pill = false) {
  if (theme === 'light') return gray(1, 0.85);
  if (theme === 'none' && !pill) return 'rgba(0,0,0,0)';
  return gray(0.08, 0.8);
}
function roundRect(g, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
