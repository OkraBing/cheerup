// 拉拉队的动作数据：整套加油动作、喝咖啡、走开 / 回来、换花球、被拖着走时的晃。
// 数值和时间轴全部照 Mac 版 main.swift 原样搬过来。
'use strict';

/** 被拖着走时站不稳：窗口一动，它因为惯性往反方向微微一歪，松手后轻轻晃一两下才站稳。全程用弹簧算，开始、结束都是连着的 */
class Wobble {
  constructor() { this.tilt = 0; this.tiltV = 0; this.squash = 0; this.squashV = 0; this.amount = 0; }
  get isCalm() { return this.amount < 0.005 && Math.abs(this.tilt) < 0.01 && Math.abs(this.tiltV) < 0.05; }
  /** vx、vy 是窗口这一刻的速度（点 / 秒，右、上为正）；dragging 是不是正被拖着 */
  step(vx, vy, dragging, dt) {
    const goalT = dragging ? Math.min(Math.max(-vx / 520, -1.5), 1.5) : 0;
    const goalS = dragging ? Math.min(Math.max(vy / 700, -0.4), 1.0) : 0;
    let left = dt;
    while (left > 0) {
      const h = Math.min(left, 1 / 120); left -= 1 / 120;
      this.tiltV += (64 * (goalT - this.tilt) - 6.4 * this.tiltV) * h; this.tilt += this.tiltV * h;
      this.squashV += (90 * (goalS - this.squash) - 9 * this.squashV) * h; this.squash += this.squashV * h;
    }
    const unsettled = dragging || Math.abs(this.tilt) > 0.07 || Math.abs(this.tiltV) > 0.5;
    this.amount += ((unsettled ? 1 : 0) - this.amount) * Math.min(1, dt * (unsettled ? 9 : 4));      // 来得快，去得慢
    if (!unsettled && this.amount < 0.004) this.amount = 0;
  }
  /** 把这套反应叠到姿势上，返回嘴往下的程度 */
  apply(p) {
    if (this.amount <= 0.001) return 0;
    const t = Math.min(Math.max(this.tilt, -1.5), 1.5) * this.amount;
    p.lean += t * 0.55;
    p.aL += 6 * t; p.aR -= 6 * t;
    p.liftL += -0.5 * Math.max(0, t); p.liftR += -0.5 * Math.max(0, -t);
    p.hop += 0.35 * this.squash * this.amount;
    return this.amount;
  }
}

// ───────── 喝咖啡 ─────────

const teaSeconds = 10.0;
const teaEveryLoops = 3;            // 跳几轮歇一次
/** 一杯咖啡的全过程：花球收到身后 → 右手端出杯子 → 喝第一口 → 深吸一口气 → 精神一振，左手比个赞 → 再喝一口 → 杯子收回去、花球拿出来 */
function teaFrame(t, from) {
  const ease = (a, b) => { const c = Math.min(Math.max((t - a) / (b - a), 0), 1); return c * c * (3 - 2 * c); };
  const f = { pose: new Pose(), behind: 0, cup: false, sip: 0, thumb: 0, done: false, live: 0 };
  const stand = new Pose({ aL: -58, aR: -28, leg: 3.3, face: 1 });
  stand.hop = 0.35 + 0.3 * Math.sin(t * 2 * Math.PI / 3.2);
  f.cup = t >= 0.72 && t < teaSeconds - 0.78;
  f.behind = t < 1.45 ? ease(0, 0.5) * (1 - ease(0.95, 1.45)) : ease(teaSeconds - 1.5, teaSeconds - 1.0) * (1 - ease(teaSeconds - 0.55, teaSeconds));
  f.pose = t < 0.5 ? from.mix(stand, ease(0, 0.5)) : new Pose(stand);
  for (const [a, b] of [[2.0, 3.2], [6.3, 7.5]]) if (t >= a && t <= b + 0.5) f.sip = ease(a, a + 0.5) * (1 - ease(b, b + 0.5));
  if (f.sip > 0.01) {
    f.pose.lean -= 0.35 * f.sip;
    if (f.sip > 0.6) f.pose.face = 0;
  }
  const inAt = 3.72, inTop = 4.3, outAt = 4.55;
  const breath = ease(inAt, inTop) * (1 - ease(inTop + 0.06, outAt));
  if (breath > 0.01) {
    f.pose.hop -= 0.9 * breath; f.pose.lean -= 0.3 * breath;
    f.pose.aL -= 5 * breath; f.pose.aR += 3 * breath;
    if (breath > 0.35) f.pose.face = 2;
  }
  const upAt = 4.5, downAt = 5.65;
  f.thumb = ease(upAt, upAt + 0.22) * (1 - ease(downAt, downAt + 0.3));
  if (f.thumb > 0.01) {
    f.pose.aL += (-26 - f.pose.aL) * f.thumb;
    const pop = Math.max(0, Math.sin(Math.PI * Math.min(1, Math.max(0, (t - upAt) / 0.34))));
    f.pose.hop -= 1.1 * pop;
    if (f.thumb > 0.4) f.pose.face = 4;
  }
  f.live = ease(teaSeconds - 0.55, teaSeconds);
  f.done = t >= teaSeconds;
  return f;
}

// ───────── 走开 / 回来 ─────────

const leaveSeconds = 1.12, returnSeconds = 1.5;
function awayEase(x) { const c = Math.min(Math.max(x, 0), 1); return c * c * (3 - 2 * c); }
function newAway() { return { pose: new Pose(), x: 0, fade: 1, held: true, loose: null, rot: 0, gazeY: 0, gazeX: 0, live: 0 }; }

function walkPose(t, dir) {
  const ph = t / 0.36 * 2 * Math.PI, sn = Math.sin(ph);
  return new Pose({ aL: -66 + 8 * sn, aR: -66 - 8 * sn, liftL: -1.5 * Math.max(0, sn), liftR: -1.5 * Math.max(0, -sn), hop: 0.35 * Math.abs(sn), lean: 0.7 * dir, leg: 3.0, face: 1 });
}
/** 「隐藏」的过场：弯腰把花球轻轻放在脚边 → 直起身，淡淡一笑 → 微微一蓄力，哧溜一下滑出画面 */
function leaveFrame(t, from) {
  const bend = new Pose({ aL: -84, aR: -56, hop: 2.3, lean: -0.7, leg: 3.6, face: 1 });
  const up = new Pose({ aL: -50, aR: -46, face: 4 });
  const wind = new Pose({ aL: -50, aR: -50, hop: 0.9, lean: -0.5, leg: 3.6, face: 4, tuck: 0.35 });
  const zip = new Pose({ aL: -46, aR: -40, hop: -0.5, lean: 1.4, leg: 4.0, tuck: 0.55, liftL: -1.4, liftR: -0.4, face: 4 });
  const f = newAway();
  const putAt = 0.4, upAt = 0.64, goAt = 0.78;
  if (t < putAt) { f.pose = from.mix(bend, awayEase(t / putAt)); f.gazeY = 0.7 * awayEase(t / putAt); return f; }
  f.held = false; f.loose = { ...loosePomSpot };
  if (t < upAt) { f.pose = bend.mix(up, awayEase((t - putAt) / (upAt - putAt))); f.pose.face = t > putAt + 0.1 ? 4 : 1; return f; }
  if (t < goAt) { f.pose = up.mix(wind, awayEase((t - upAt) / (goAt - upAt))); return f; }
  const u = Math.min(1, (t - goAt) / (leaveSeconds - goAt));
  f.pose = wind.mix(zip, awayEase(u / 0.35));
  f.x = 29 * u * u;
  f.fade = 1 - awayEase((u - 0.62) / 0.38);
  return f;
}
function runPose(t, dir) {
  const ph = t / 0.2 * 2 * Math.PI, sn = Math.sin(ph);
  return new Pose({ aL: -54 + 13 * sn, aR: -54 - 13 * sn, tuck: 0.5, liftL: -2.2 * Math.max(0, sn), liftR: -2.2 * Math.max(0, -sn), hop: 0.3 + 0.5 * Math.abs(sn), lean: 1.25 * dir, leg: 3.4, face: 1 });
}
/** 「回来」的过场：从右边冲回来、冲过了头 → 刹住、滑回花球旁边 → 弯腰捡起来 → 边直起身边接上后面的动作 */
function returnFrame(t) {
  const seg = (a, b) => awayEase((t - a) / (b - a));
  const outCubic = (x) => { const c = Math.min(Math.max(x, 0), 1); return 1 - Math.pow(1 - c, 3); };
  const stopAt = 0.4, backAt = 0.62, pickAt = 0.98;
  const over = -5.2, reachX = -1.4;
  const f = newAway(); f.held = false; f.loose = { ...loosePomSpot };
  const brake = new Pose({ aL: -40, aR: -46, lean: 1.1, hop: 0.9, leg: 4.2, face: 2, tuck: 0.3 });
  const bend = new Pose({ aL: -84, aR: -56, hop: 2.3, lean: -0.9, leg: 3.6, face: 1 });
  if (t < stopAt) {
    const k = outCubic(t / stopAt);
    f.x = 27 + (over - 27) * k; f.fade = awayEase(t / 0.14);
    f.pose = runPose(t, -1).mix(brake, awayEase((t - stopAt + 0.14) / 0.14));
    return f;
  }
  f.gazeX = 0.3 * seg(stopAt, backAt); f.gazeY = 0.6 * seg(stopAt, backAt);
  if (t < backAt) { f.x = over + (reachX - over) * seg(stopAt, backAt + 0.1); f.pose = brake; return f; }
  if (t < pickAt) {
    f.x = over + (reachX - over) * seg(stopAt, backAt + 0.1);
    f.pose = brake.mix(bend, seg(backAt, pickAt - 0.06)); return f;
  }
  f.held = true; f.loose = null;
  f.x = reachX * (1 - seg(pickAt, returnSeconds - 0.05));
  f.pose = bend;
  f.live = seg(pickAt, returnSeconds);
  f.gazeX *= 1 - f.live; f.gazeY *= 1 - f.live;
  return f;
}

// ───────── 换花球 ─────────

const swapSeconds = 1.6;
const swapIn = 0.26, swapFound = 0.58, swapOut = 0.68;
/** 背手换花球的时间轴（x 从 0 到 1）：手收到身后 → 在身后微微掏一下 → 找到了，顿一下 → 拿出新的 */
function swapState(x) {
  const ease = (t) => { const c = Math.min(Math.max(t, 0), 1); return c * c * c * (c * (c * 6 - 15) + 10); };
  if (x < swapIn) return { behind: ease(x / swapIn), dig: 0, found: false };
  if (x < swapFound) {
    const t = (x - swapIn) / (swapFound - swapIn);
    return { behind: 1, dig: Math.sin(t * 2 * Math.PI) * Math.sin(t * Math.PI), found: false };
  }
  if (x < swapOut) return { behind: 1, dig: 0, found: true };
  return { behind: 1 - ease((x - swapOut) / (1 - swapOut)), dig: 0, found: true };
}

// ───────── 整套加油动作 ─────────

/** 一整套动作：每一步是「用多久摆到这个姿势」和「停多久」。主题是上涨 */
const cheerRoutine = [
  [new Pose(), 0.40, 0.45],                                                                                   // 预备，微笑
  [new Pose({ aL: -52, aR: -52, leg: 4.4, hop: 1.9, face: 2, tuck: 0.7 }), 0.24, 0.10],                      // 深蹲蓄力
  [new Pose({ aL: 34, aR: 44, leg: 3.1, liftL: -1.2, liftR: -1.2, hop: -3.3, lean: -0.4, spin: 1, face: 2 }), 0.34, 0.16],   // 跳起，双手举成 V
  [new Pose({ aL: 28, aR: 28, leg: 4.2, hop: 1.8, spin: 1 }), 0.24, 0.08],                                   // 落地，蹲一下缓冲
  [new Pose({ aL: 33, aR: 33, spin: 1 }), 0.16, 0.25],                                                       // 站直定住
  [new Pose({ aL: 38, aR: 38, toss: 1, face: 2 }), 0.70, 0.12],                                              // 把花球抛起来，在空中转，接住
  [new Pose({ aL: -12, aR: 44, liftL: -2.2, lean: 0.8, spin: 1 }), 0.30, 0.30],                              // 右手上举，左手斜伸，抬左脚
  [new Pose({ aL: 44, aR: -12, liftR: -2.2, lean: -0.8, spin: 1 }), 0.30, 0.30],                             // 换边，抬右脚
  [new Pose({ aL: 0, aR: 0, leg: 5.6, hop: 1.9, spin: 1 }), 0.28, 0.14],                                     // 双手平举，扎个马步
  [new Pose({ aL: 0, aR: 0, leg: 5.6, hop: 1.0, spin: 1 }), 0.14, 0.00],                                     // 弹一下
  [new Pose({ aL: 0, aR: 0, leg: 5.6, hop: 1.9, spin: 1 }), 0.14, 0.18],                                     // 再蹲
  [new Pose({ aL: -18, aR: 47, leg: 4.6, lean: 1.5, spin: 1 }), 0.30, 0.60],                                 // 左手压低、右手高举：上涨的手势
  [new Pose({ aL: -50, aR: -50, leg: 4.2, hop: 1.8, spin: 1, face: 2, tuck: 0.7 }), 0.28, 0.12],             // 收回并蹲到底，用力
  [new Pose({ aL: -15, aR: -15, leg: 4.0, hop: 1.1, spin: 1, face: 2, tuck: 0.3 }), 0.16, 0.12],             // 台阶一
  [new Pose({ aL: 12, aR: 12, leg: 3.6, hop: 0.4, spin: 1, face: 2 }), 0.16, 0.12],                          // 台阶二
  [new Pose({ aL: 33, aR: 33, hop: -1.2, spin: 1, face: 2 }), 0.16, 0.12],                                   // 台阶三
  [new Pose({ aL: 50, aR: 36, leg: 6.4, hop: -3.6, lean: 0.6, spin: 4, face: 2 }), 0.36, 0.26],              // 大跳，手脚全打开成一个 X
  [new Pose({ aL: 26, aR: 26, leg: 4.4, hop: 1.5, spin: 4 }), 0.26, 0.08],                                   // 落地，蹲一下
  [new Pose({ aL: 40, aR: 16, leg: 4.0, hop: 1.1, lean: 0.8, spin: 4 }), 0.20, 0.30],                        // 一手高一手低，微蹲，歪头
  [new Pose({ aL: 38, aR: 38, toss: 1, face: 2 }), 0.85, 0.00],                                              // 再抛一次，抛得更高
  [new Pose({ aL: 16, aR: 40, leg: 4.0, hop: 1.1, lean: -0.8, face: 4 }), 0.16, 0.85],                       // 接住，换一边，淡淡一笑
  [new Pose({ face: 0 }), 0.50, 1.20],                                                                        // 放下，闭眼歇一口气再来
];
const cheerRoutineLength = cheerRoutine.reduce((s, [, m, h]) => s + m + h, 0);
/** 换完花球、喝完咖啡、走回来时，后面的动作从「跳起、双手举高」那一拍接上 */
const cheerRejoinAt = cheerRoutine[0][1] + cheerRoutine[0][2] + cheerRoutine[1][1] + cheerRoutine[1][2] + cheerRoutine[2][1] * 0.55;

/** 这套动作播到第 time 秒时的姿势（循环） */
function cheerPose(time) {
  let t = time % cheerRoutineLength;
  if (t < 0) t += cheerRoutineLength;
  let prev = new Pose(cheerRoutine[cheerRoutine.length - 1][0]);
  prev.spin = 0;
  const lerp = (a, b, k) => a + (b - a) * k;
  for (const [pose, move, hold] of cheerRoutine) {
    if (t < move) {
      const x = t / move;
      const smooth = x * x * (3 - 2 * x);
      const r = prev.mix(pose, smooth);
      // 高度单独算：往上是先快后慢，从空中往下是先慢后快，这样才有腾空感
      const rising = pose.hop < prev.hop - 0.5, falling = prev.hop < -0.5 && pose.hop > prev.hop;
      const eh = rising ? 1 - Math.pow(1 - x, 3) : (falling ? x * x * x : smooth);
      r.hop = lerp(prev.hop, pose.hop, eh);
      r.leg = lerp(prev.leg, pose.leg, rising ? 1 - Math.pow(1 - x, 2) : smooth);
      // 手臂甩过头一点再回来，动作更脆
      const k = 1.4, y = x - 1;
      const ea = 1 + (k + 1) * y * y * y + k * y * y;
      r.aL = lerp(prev.aL, pose.aL, ea); r.aR = lerp(prev.aR, pose.aR, ea);
      return r;
    }
    t -= move;
    if (t < hold) {
      const r = new Pose(pose);
      // 定住的时候也不是僵着：脚不离地，轻轻弹两下（只在举着手的定格上弹）
      if (hold >= 0.25 && r.hop > -0.5 && r.face !== 0 && (r.aL > 0 || r.aR > 0)) {
        r.hop += 0.35 * Math.abs(Math.sin(Math.PI * t / 0.3)) * Math.sin(Math.PI * t / hold);
      }
      return r;
    }
    t -= hold;
    prev = new Pose(pose);
    if (prev.toss >= 1) prev.toss = 0;
  }
  return prev;
}

/** 两个姿势一样不一样（定住不动的那些拍子不重画） */
function samePose(a, b) {
  for (const k of ['aL', 'aR', 'leg', 'liftL', 'liftR', 'hop', 'lean', 'spin', 'toss', 'face', 'blink', 'z', 'tuck']) if (a[k] !== b[k]) return false;
  return true;
}
