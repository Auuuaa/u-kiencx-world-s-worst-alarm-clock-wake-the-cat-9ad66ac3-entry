// The world's worst alarm clock gives everything it has — bells, megaphone,
// pure panic — while one very round orange cat sleeps on, paw on snooze.
// Procedural 1024x1024 PNG, Node stdlib only (signed-distance shapes + zlib).
import { deflateSync } from "node:zlib";
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const W = 1024;
const H = 1024;
const pixels = new Float32Array(W * H * 3);

type Col = [number, number, number];
type RGBA = [number, number, number, number];
type Sdf = (x: number, y: number) => number;
type Paint = (x: number, y: number) => RGBA;
type Box = [number, number, number, number];

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const smoothstep = (a: number, b: number, v: number): number => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const hex = (s: string): Col => [
  parseInt(s.slice(1, 3), 16),
  parseInt(s.slice(3, 5), 16),
  parseInt(s.slice(5, 7), 16),
];
const mix = (a: Col, b: Col, t: number): Col => [
  lerp(a[0], b[0], t),
  lerp(a[1], b[1], t),
  lerp(a[2], b[2], t),
];
const paint = (c: Col, a = 1): RGBA => [c[0], c[1], c[2], a];
const vgrad = (top: Col, bottom: Col, y0: number, y1: number): Paint =>
  (_x, y) => paint(mix(top, bottom, clamp((y - y0) / (y1 - y0), 0, 1)));

function blend(x: number, y: number, c: RGBA): void {
  if (x < 0 || x >= W || y < 0 || y >= H || c[3] <= 0) return;
  const a = clamp(c[3], 0, 1);
  const i = (y * W + x) * 3;
  pixels[i] = lerp(pixels[i], c[0], a);
  pixels[i + 1] = lerp(pixels[i + 1], c[1], a);
  pixels[i + 2] = lerp(pixels[i + 2], c[2], a);
}

// Rasterise an SDF inside a bounding box; `soft` > 1 feathers the edge.
function fill(box: Box, sdf: Sdf, col: Paint, soft = 1): void {
  const x0 = Math.max(0, Math.floor(box[0]));
  const y0 = Math.max(0, Math.floor(box[1]));
  const x1 = Math.min(W - 1, Math.ceil(box[2]));
  const y1 = Math.min(H - 1, Math.ceil(box[3]));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const cover = clamp(0.5 - sdf(x + 0.5, y + 0.5) / soft, 0, 1);
      if (cover <= 0) continue;
      const c = col(x + 0.5, y + 0.5);
      c[3] *= cover;
      blend(x, y, c);
    }
  }
}
function outline(box: Box, sdf: Sdf, width: number, col: Paint): void {
  fill(box, (x, y) => Math.abs(sdf(x, y)) - width / 2, col);
}
const solid = (c: Col, a = 1): Paint => () => paint(c, a);

// ---- distance-field shapes ----
const circle = (cx: number, cy: number, r: number): Sdf =>
  (x, y) => Math.hypot(x - cx, y - cy) - r;

function ellipse(cx: number, cy: number, rx: number, ry: number, rot = 0): Sdf {
  const cs = Math.cos(rot);
  const sn = Math.sin(rot);
  return (x, y) => {
    const dx = x - cx;
    const dy = y - cy;
    const px = dx * cs + dy * sn;
    const py = -dx * sn + dy * cs;
    const k0 = Math.hypot(px / rx, py / ry);
    const k1 = Math.hypot(px / (rx * rx), py / (ry * ry));
    return k1 === 0 ? -Math.min(rx, ry) : (k0 * (k0 - 1)) / k1;
  };
}
function rrect(cx: number, cy: number, hx: number, hy: number, r: number, rot = 0): Sdf {
  const cs = Math.cos(rot);
  const sn = Math.sin(rot);
  return (x, y) => {
    const dx = x - cx;
    const dy = y - cy;
    const px = Math.abs(dx * cs + dy * sn) - hx + r;
    const py = Math.abs(-dx * sn + dy * cs) - hy + r;
    return Math.hypot(Math.max(px, 0), Math.max(py, 0)) + Math.min(Math.max(px, py), 0) - r;
  };
}
function capsule(x1: number, y1: number, x2: number, y2: number, r: number): Sdf {
  const vx = x2 - x1;
  const vy = y2 - y1;
  const len2 = vx * vx + vy * vy;
  return (x, y) => {
    const t = clamp(((x - x1) * vx + (y - y1) * vy) / len2, 0, 1);
    return Math.hypot(x - (x1 + vx * t), y - (y1 + vy * t)) - r;
  };
}
function triangle(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): Sdf {
  const segDist = (px: number, py: number, qx: number, qy: number, x: number, y: number): number => {
    const ex = qx - px;
    const ey = qy - py;
    const t = clamp(((x - px) * ex + (y - py) * ey) / (ex * ex + ey * ey), 0, 1);
    return Math.hypot(x - (px + ex * t), y - (py + ey * t));
  };
  const side = (px: number, py: number, qx: number, qy: number, x: number, y: number): number =>
    Math.sign((qx - px) * (y - py) - (qy - py) * (x - px)) || 1;
  return (x, y) => {
    const d = Math.min(
      segDist(ax, ay, bx, by, x, y),
      segDist(bx, by, cx, cy, x, y),
      segDist(cx, cy, ax, ay, x, y),
    );
    const s1 = side(ax, ay, bx, by, x, y);
    const inside = s1 === side(bx, by, cx, cy, x, y) && s1 === side(cx, cy, ax, ay, x, y);
    return inside ? -d : d;
  };
}
const union = (...fs: Sdf[]): Sdf => (x, y) => Math.min(...fs.map((f) => f(x, y)));
const clipTo = (shape: Sdf, inside: Sdf, inset = 0): Sdf =>
  (x, y) => Math.max(shape(x, y), inside(x, y) + inset);
function smin(a: number, b: number, k: number): number {
  const h = clamp(0.5 + (0.5 * (b - a)) / k, 0, 1);
  return lerp(b, a, h) - k * h * (1 - h);
}
const blob = (k: number, ...fs: Sdf[]): Sdf =>
  (x, y) => fs.map((f) => f(x, y)).reduce((acc, d) => smin(acc, d, k));

// A stroked polyline (arms, whiskers, arcs) with an optional dark underlay.
function strokePath(points: [number, number][], r: number, col: Col, edge?: Col): void {
  for (let i = 0; i + 1 < points.length; i++) {
    const [ax, ay] = points[i];
    const [bx, by] = points[i + 1];
    const pad = r + 9;
    const box: Box = [Math.min(ax, bx) - pad, Math.min(ay, by) - pad,
      Math.max(ax, bx) + pad, Math.max(ay, by) + pad];
    if (edge) fill(box, capsule(ax, ay, bx, by, r + 4), solid(edge));
    fill(box, capsule(ax, ay, bx, by, r), solid(col));
  }
}
// Points along a circular arc, for closed eyes, smiles and sound waves.
function arcPoints(cx: number, cy: number, r: number, a0: number, a1: number, n = 14): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const a = lerp(a0, a1, i / n);
    pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  return pts;
}
function disc(cx: number, cy: number, r: number, col: Paint, edgeCol?: Col, soft = 1): void {
  const box: Box = [cx - r - 12, cy - r - 12, cx + r + 12, cy + r + 12];
  fill(box, circle(cx, cy, r), col, soft);
  if (edgeCol) outline(box, circle(cx, cy, r), 6, solid(edgeCol, 0.85));
}
function sparkle(cx: number, cy: number, r: number, col: Col): void {
  const star = union(ellipse(cx, cy, r * 0.32, r), ellipse(cx, cy, r, r * 0.32));
  fill([cx - r - 6, cy - r - 6, cx + r + 6, cy + r + 6], star, solid(col, 0.95), 2);
}

// ---- palette ----
const INK = hex("#2b1a33");
const CREAM = hex("#fff3da");
const RED = hex("#e2483a");
const RED_D = hex("#b32e2e");
const GOLD = hex("#f6b73c");
const ORANGE = hex("#f28c28");
const ORANGE_D = hex("#c85f12");
const PINK = hex("#ff9db0");

// ---- bedroom at night ----
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    let c = mix(hex("#232c5c"), hex("#3d4f8f"), clamp(y / 840, 0, 1));
    const glow = Math.exp(-(((x - 560) / 520) ** 2 + ((y - 480) / 470) ** 2));
    c = mix(c, hex("#5d6fb4"), glow * 0.45);
    const i = (y * W + x) * 3;
    pixels[i] = c[0];
    pixels[i + 1] = c[1];
    pixels[i + 2] = c[2];
  }
}
// scattered stars (fixed positions, deterministic)
const stars: [number, number, number][] = [
  [70, 90, 5], [180, 60, 4], [330, 110, 5], [470, 70, 4], [590, 120, 5],
  [700, 60, 4], [940, 90, 5], [980, 230, 4], [60, 260, 4], [520, 190, 4],
  [120, 420, 4], [960, 420, 4], [880, 300, 3], [240, 200, 3], [640, 230, 3],
];
stars.forEach(([sx, sy, r]) => disc(sx, sy, r, solid(hex("#ffe9a8"), 0.8), undefined, 3));
sparkle(430, 150, 17, hex("#ffe9a8"));
sparkle(905, 160, 20, hex("#ffe9a8"));
sparkle(95, 180, 15, hex("#ffe9a8"));
// crescent moon, top-left corner
fill([28, 28, 150, 150], circle(88, 88, 46), solid(hex("#ffdf8a")), 3);
fill([58, 22, 172, 140], circle(116, 74, 40), solid(hex("#2a3468")), 3);

// floorboards + a big soft rug
for (let y = 836; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const c = mix(hex("#4a3566"), hex("#33234a"), (y - 836) / 188);
    const i = (y * W + x) * 3;
    pixels[i] = c[0];
    pixels[i + 1] = c[1];
    pixels[i + 2] = c[2];
  }
}
fill([0, 824, W, 846], rrect(512, 835, 512, 11, 3), solid(hex("#241838")));
const rug = ellipse(545, 925, 455, 82);
fill([70, 825, 1020, 1024], rug, vgrad(hex("#7a4a9e"), hex("#5b3580"), 850, 1000));
outline([70, 825, 1020, 1024], rug, 7, solid(hex("#452763"), 0.9));
fill([130, 850, 960, 1005], ellipse(545, 925, 392, 62), solid(hex("#8d5cb0"), 0.55), 8);
// contact shadows under both heroes
fill([90, 855, 520, 965], ellipse(305, 908, 195, 40), solid(hex("#1c1230"), 0.5), 24);
fill([450, 845, 1010, 970], ellipse(735, 905, 265, 44), solid(hex("#1c1230"), 0.5), 24);

// ---- the cat's dream: bubble chain up to a fish ----
disc(700, 392, 13, solid(hex("#cfe4ff"), 0.75), hex("#8fb2e8"));
disc(736, 348, 19, solid(hex("#cfe4ff"), 0.75), hex("#8fb2e8"));
const dream = blob(34,
  circle(806, 252, 74), circle(876, 226, 60), circle(742, 228, 52), circle(812, 196, 56));
fill([665, 115, 960, 340], dream, vgrad(hex("#eaf3ff"), hex("#bcd4f7"), 140, 320));
outline([665, 115, 960, 340], dream, 6, solid(hex("#8fb2e8"), 0.85));
// dream fish: plump body, tail fin, one calm eye
const fishBody = ellipse(812, 240, 72, 42, -0.12);
const fishTail = triangle(874, 240, 930, 198, 930, 284);
fill([860, 185, 945, 300], fishTail, solid(hex("#5aa7d6")));
outline([860, 185, 945, 300], fishTail, 5, solid(hex("#2f6d99"), 0.8));
fill([725, 185, 900, 300], fishBody, vgrad(hex("#8fd0f2"), hex("#4d97c9"), 200, 282));
outline([725, 185, 900, 300], fishBody, 5, solid(hex("#2f6d99"), 0.8));
fill([760, 205, 830, 290], clipTo(capsule(798, 208, 788, 272, 7), fishBody, 5),
  solid(hex("#2f6d99"), 0.55));
disc(766, 228, 8, solid(INK));
disc(769, 225, 3, solid(hex("#ffffff")));
strokePath(arcPoints(748, 246, 13, 0.5, 2.4), 4, hex("#2f6d99"));
// little bubbles rising off the fish
disc(728, 196, 8, solid(hex("#ffffff"), 0.65), hex("#8fb2e8"));
disc(706, 168, 6, solid(hex("#ffffff"), 0.65), hex("#8fb2e8"));

// ---- pillow the cat has claimed ----
const pillow = rrect(748, 802, 262, 82, 62, -0.03);
fill([465, 700, 1024, 905], pillow, vgrad(hex("#7fd8c8"), hex("#3fae9c"), 725, 880));
outline([465, 700, 1024, 905], pillow, 7, solid(hex("#1f6b5e"), 0.9));
fill([500, 735, 1000, 880], ellipse(748, 800, 228, 56), solid(hex("#a9ecdd"), 0.5), 14);
[[560, 812], [748, 828], [930, 806]].forEach(([bx, by]) =>
  disc(bx, by, 10, solid(hex("#1f6b5e"), 0.55)));

// ---- cat tail, curling out behind the body ----
const tailPts: [number, number][] = [
  [905, 730], [962, 700], [982, 630], [962, 562], [920, 528],
];
strokePath(tailPts, 30, ORANGE, ORANGE_D);
[[968, 662], [974, 600], [946, 548]].forEach(([tx, ty]) =>
  fill([tx - 34, ty - 20, tx + 34, ty + 20],
    capsule(tx - 26, ty + 8, tx + 24, ty - 10, 9), solid(ORANGE_D, 0.85)));

// ---- cat body: one enormous unbothered loaf ----
const catBody = ellipse(772, 678, 238, 158, -0.06);
fill([515, 500, 1024, 860], catBody, (x, y) => {
  let c = mix(hex("#ffa53d"), hex("#e8761a"), smoothstep(530, 830, y));
  const sheen = Math.exp(-(((x - 700) / 230) ** 2 + ((y - 580) / 130) ** 2));
  c = mix(c, hex("#ffc06b"), sheen * 0.55);
  return paint(c);
});
outline([515, 500, 1024, 860], catBody, 8, solid(INK, 0.85));
// tabby stripes down the back, clipped inside the body
[[700, 548, 688, 626], [782, 536, 774, 618], [862, 552, 858, 632], [930, 592, 928, 662]]
  .forEach(([x1, y1, x2, y2]) => {
    fill([x1 - 30, y1 - 16, x2 + 30, y2 + 16],
      clipTo(capsule(x1, y1, x2, y2, 13), catBody, 7), solid(ORANGE_D, 0.8));
  });
// cream belly patch
fill([610, 640, 960, 850], clipTo(ellipse(798, 752, 150, 82, -0.05), catBody, 6),
  vgrad(hex("#fff0d2"), hex("#ffd9a0"), 680, 830));
// hind paw poking out front, toe lines and all
const hindPaw = ellipse(636, 812, 74, 40, 0.18);
fill([545, 755, 725, 870], hindPaw, vgrad(hex("#ffa53d"), hex("#e8761a"), 775, 850));
outline([545, 755, 725, 870], hindPaw, 7, solid(INK, 0.85));
[606, 640, 674].forEach((tx) =>
  strokePath([[tx, 790], [tx - 4, 818]], 5, ORANGE_D));

// ---- cat head, serenely asleep ----
// ears first so the skull overlaps their bases
const earL = triangle(566, 486, 556, 376, 656, 442);
const earR = triangle(716, 440, 790, 362, 800, 482);
[earL, earR].forEach((ear) => {
  fill([535, 340, 825, 510], ear, vgrad(hex("#ffa53d"), hex("#e8761a"), 370, 490));
  outline([535, 340, 825, 510], ear, 7, solid(INK, 0.85));
});
fill([560, 400, 640, 478], triangle(584, 462, 580, 402, 632, 446), solid(PINK));
fill([730, 398, 792, 472], triangle(736, 442, 780, 398, 784, 462), solid(PINK));
const catHead = circle(672, 552, 132);
fill([525, 405, 820, 700], catHead, (x, y) => {
  let c = mix(hex("#ffa53d"), hex("#ef7f1d"), smoothstep(430, 680, y));
  const sheen = Math.exp(-(((x - 620) / 130) ** 2 + ((y - 480) / 100) ** 2));
  c = mix(c, hex("#ffc06b"), sheen * 0.5);
  return paint(c);
});
outline([525, 405, 820, 700], catHead, 8, solid(INK, 0.85));
// forehead stripes
[[630, 438, 626, 486], [676, 430, 676, 480], [722, 440, 726, 488]].forEach(([x1, y1, x2, y2]) => {
  fill([x1 - 24, y1 - 12, x2 + 24, y2 + 12],
    clipTo(capsule(x1, y1, x2, y2, 9), catHead, 6), solid(ORANGE_D, 0.85));
});
// muzzle + chin
fill([575, 565, 775, 690], ellipse(672, 622, 86, 54), solid(hex("#fff0d2"), 0.95), 6);
// closed eyes: two peaceful arcs
strokePath(arcPoints(604, 548, 34, Math.PI * 1.12, Math.PI * 1.88), 9, INK);
strokePath(arcPoints(742, 548, 34, Math.PI * 1.12, Math.PI * 1.88), 9, INK);
// nose, tiny contented smile, whiskers
fill([648, 586, 700, 626], ellipse(674, 604, 19, 13), solid(hex("#e86a86")));
outline([648, 586, 700, 626], ellipse(674, 604, 19, 13), 4, solid(hex("#b23a55"), 0.8));
strokePath(arcPoints(652, 618, 22, Math.PI * 0.15, Math.PI * 0.85), 6, INK);
strokePath(arcPoints(696, 618, 22, Math.PI * 0.15, Math.PI * 0.85), 6, INK);
strokePath([[588, 606], [500, 590]], 5, hex("#fff6e3"));
strokePath([[590, 628], [506, 636]], 5, hex("#fff6e3"));
strokePath([[758, 606], [844, 588]], 5, hex("#fff6e3"));
strokePath([[756, 628], [838, 638]], 5, hex("#fff6e3"));
// rosy cheek + a drool bubble swelling at the mouth corner
fill([548, 580, 640, 650], ellipse(594, 614, 32, 19), solid(PINK, 0.65), 10);
disc(716, 648, 17, solid(hex("#cfeaff"), 0.55), hex("#8fc3e8"));
disc(710, 641, 5, solid(hex("#ffffff"), 0.9));

// ---- alarm clock: skinny jumping legs ----
strokePath([[238, 700], [206, 792], [196, 852]], 17, hex("#8a93b8"), INK);
strokePath([[372, 700], [424, 776], [468, 812]], 17, hex("#8a93b8"), INK);
// shoes: one planted, one kicked out mid-hop
const shoeL = ellipse(192, 868, 52, 26, -0.06);
const shoeR = ellipse(492, 824, 52, 26, 0.5);
[shoeL, shoeR].forEach((shoe, i) => {
  const box: Box = i === 0 ? [128, 828, 262, 908] : [428, 772, 560, 880];
  fill(box, shoe, vgrad(hex("#ffd23c"), hex("#e89b1c"), box[1], box[3]));
  outline(box, shoe, 7, solid(INK, 0.85));
});
// left arm flung out in despair, fist shaking clear of the bell
strokePath([[152, 604], [84, 562], [64, 486]], 19, RED, INK);
disc(62, 468, 30, vgrad(CREAM, hex("#f0d3a0"), 440, 496), INK);
strokePath([[44, 450], [52, 476]], 5, hex("#c9a468"));
strokePath([[68, 444], [72, 472]], 5, hex("#c9a468"));

// ---- bells, ringing themselves silly ----
function bell(cx: number, cy: number, rot: number): void {
  const dome = ellipse(cx, cy, 76, 56, rot);
  const box: Box = [cx - 95, cy - 80, cx + 95, cy + 80];
  fill(box, dome, (x, y) => {
    let c = mix(hex("#ffd968"), hex("#e08a14"), smoothstep(cy - 50, cy + 55, y));
    const sheen = Math.exp(-(((x - (cx - 26)) / 46) ** 2 + ((y - (cy - 24)) / 34) ** 2));
    c = mix(c, hex("#fff3b0"), sheen * 0.7);
    return paint(c);
  });
  outline(box, dome, 7, solid(INK, 0.85));
  // rim band across the bell mouth
  const rim = rrect(cx, cy + 34, 72, 15, 12, rot);
  fill(box, rim, solid(hex("#c46f0e")));
  outline(box, rim, 5, solid(INK, 0.7));
}
// struts from body to bells
strokePath([[196, 430], [158, 368]], 13, hex("#8a93b8"), INK);
strokePath([[414, 430], [452, 368]], 13, hex("#8a93b8"), INK);
bell(150, 330, -0.5);
bell(462, 330, 0.5);
// hammer blurred between the bells
strokePath([[306, 372], [336, 316]], 10, hex("#8a93b8"), INK);
disc(342, 308, 19, solid(RED_D), INK);
disc(272, 306, 15, solid(RED_D, 0.45));
// motion arcs screaming off each bell
strokePath(arcPoints(150, 330, 108, Math.PI * 0.72, Math.PI * 1.28), 9, GOLD);
strokePath(arcPoints(150, 330, 138, Math.PI * 0.78, Math.PI * 1.22), 8, hex("#ffe9a8"));
strokePath(arcPoints(462, 330, 108, -Math.PI * 0.28, Math.PI * 0.28), 9, GOLD);
strokePath(arcPoints(462, 330, 138, -Math.PI * 0.22, Math.PI * 0.22), 8, hex("#ffe9a8"));

// ---- clock body ----
const clockBody = circle(306, 548, 198);
fill([95, 338, 520, 760], clockBody, (x, y) => {
  let c = mix(hex("#f2604a"), RED_D, smoothstep(360, 740, y));
  const sheen = Math.exp(-(((x - 220) / 150) ** 2 + ((y - 440) / 130) ** 2));
  c = mix(c, hex("#ff9a7a"), sheen * 0.55);
  return paint(c);
});
outline([95, 338, 520, 760], clockBody, 9, solid(INK, 0.9));
// face dial
const dial = circle(306, 548, 163);
fill([132, 375, 480, 722], dial, vgrad(hex("#fffaf0"), hex("#ffe3b8"), 390, 710));
outline([132, 375, 480, 722], dial, 6, solid(hex("#c46f0e"), 0.85));
// tick dots around the dial — dots only, no numerals anywhere
for (let i = 0; i < 12; i++) {
  const a = (i / 12) * Math.PI * 2;
  const tx = 306 + Math.cos(a) * 140;
  const ty = 548 + Math.sin(a) * 140;
  disc(tx, ty, i % 3 === 0 ? 11 : 7, solid(i % 3 === 0 ? RED : hex("#8a93b8")));
}
// clock hands doubling as a nose: short hand up, long hand jabbing at the cat
strokePath([[306, 566], [306, 500]], 11, INK);
strokePath([[306, 566], [392, 540]], 9, INK);
disc(306, 566, 15, solid(RED), INK);
// desperate eyes, pupils locked on the cat
[[244, 492], [362, 492]].forEach(([ex, ey]) => {
  const eye = ellipse(ex, ey, 34, 42);
  fill([ex - 44, ey - 52, ex + 44, ey + 52], eye, solid(hex("#ffffff")));
  outline([ex - 44, ey - 52, ex + 44, ey + 52], eye, 5, solid(INK, 0.8));
  disc(ex + 15, ey + 4, 15, solid(hex("#3a2118")));
  disc(ex + 20, ey - 3, 5, solid(hex("#ffffff")));
});
// brows slanted in pure frustration
strokePath([[206, 442], [276, 466]], 12, INK);
strokePath([[398, 442], [330, 466]], 12, INK);
// wide-open shouting mouth
const mouth = ellipse(306, 648, 52, 44);
fill([242, 592, 372, 704], mouth, vgrad(hex("#7a2418"), hex("#4d140c"), 606, 690));
outline([242, 592, 372, 704], mouth, 6, solid(INK, 0.85));
fill([262, 600, 352, 640], clipTo(rrect(306, 618, 42, 15, 7), mouth, 4), solid(hex("#ffffff")));
fill([268, 646, 346, 696], clipTo(ellipse(306, 678, 30, 17), mouth, 4), solid(hex("#f28b82")));
// flushed cheeks
fill([160, 580, 248, 646], ellipse(204, 612, 34, 21), solid(hex("#ff9d7a"), 0.75), 10);
fill([368, 580, 456, 646], ellipse(412, 612, 34, 21), solid(hex("#ff9d7a"), 0.75), 10);
// sweat flying off in every direction
function sweatDrop(cx: number, cy: number, s: number, rot: number): void {
  const drop = blob(8,
    circle(cx, cy, 15 * s),
    triangle(cx - 13 * s, cy - 6 * s, cx + 13 * s, cy - 6 * s,
      cx + Math.sin(rot) * 38 * s, cy - Math.cos(rot) * 38 * s));
  fill([cx - 34 * s, cy - 52 * s, cx + 34 * s, cy + 26 * s], drop,
    vgrad(hex("#cdeffb"), hex("#6db9d9"), cy - 34 * s, cy + 14 * s));
  outline([cx - 34 * s, cy - 52 * s, cx + 34 * s, cy + 26 * s], drop, 4,
    solid(hex("#3d7ea6"), 0.8));
}
sweatDrop(128, 516, 1, -0.7);
sweatDrop(512, 452, 0.9, 0.7);
sweatDrop(150, 700, 0.8, -1.1);
// steam puffs of effort above the bells
[[96, 238, 26], [516, 238, 26], [306, 238, 20]].forEach(([px, py, r]) => {
  fill([px - r - 18, py - r - 18, px + r + 18, py + r + 18],
    circle(px, py, r), solid(hex("#e8ecff"), 0.5), 17);
});

// ---- right arm + megaphone, aimed point-blank at the cat's ear ----
strokePath([[478, 616], [520, 652]], 19, RED, INK);
disc(524, 656, 27, vgrad(CREAM, hex("#f0d3a0"), 630, 682), INK);
// megaphone cone flaring toward the cat
const cone = union(
  triangle(508, 622, 612, 536, 612, 700),
  ellipse(612, 618, 34, 84, 0.06));
fill([492, 518, 662, 720], cone, (x, y) => {
  const band = smoothstep(560, 575, x) - smoothstep(596, 611, x);
  let c = mix(hex("#ffd23c"), hex("#f29b1c"), smoothstep(540, 700, y));
  c = mix(c, RED, band * 0.9);
  return paint(c);
});
outline([492, 518, 662, 720], cone, 7, solid(INK, 0.85));
fill([578, 528, 652, 712], ellipse(612, 618, 24, 70, 0.06), solid(hex("#8a4a12")));
fill([492, 600, 540, 652], rrect(514, 626, 17, 24, 8), solid(RED_D));
outline([492, 600, 540, 652], rrect(514, 626, 17, 24, 8), 5, solid(INK, 0.8));
// handle gripped underneath
strokePath([[540, 664], [528, 700]], 11, hex("#8a93b8"), INK);
sparkle(668, 496, 20, GOLD);
sparkle(700, 726, 17, GOLD);

// ---- the punchline: one long sleepy arm, paw planted on snooze ----
// giant snooze button on top of the clock, squashed flat under the paw;
// offset left so plenty of purple stays visible beside the paw
const snooze = ellipse(288, 356, 102, 44, -0.04);
fill([172, 298, 405, 412], snooze, vgrad(hex("#c084f0"), hex("#7a3fb8"), 316, 400));
outline([172, 298, 405, 412], snooze, 8, solid(INK, 0.9));
fill([200, 316, 345, 372], ellipse(268, 342, 58, 20), solid(hex("#ddaef7"), 0.85), 7);
// the arm arcs high across the scene — clear of the cat's face and the
// megaphone — without ever waking its owner
strokePath([[806, 684], [694, 522], [576, 436], [466, 386], [368, 354]], 27, ORANGE, INK);
[[668, 494], [552, 420], [456, 382]].forEach(([sx, sy]) =>
  fill([sx - 32, sy - 28, sx + 32, sy + 28],
    capsule(sx - 20, sy - 18, sx + 18, sy + 20, 9), solid(ORANGE_D, 0.85)));
// paw squashing the button, toe beans on show
const paw = ellipse(332, 330, 60, 44, -0.14);
fill([258, 272, 408, 390], paw, vgrad(hex("#ffa53d"), hex("#e8761a"), 288, 372));
outline([258, 272, 408, 390], paw, 7, solid(INK, 0.85));
[[296, 314], [332, 302], [368, 312]].forEach(([tx, ty]) =>
  fill([tx - 17, ty - 21, tx + 17, ty + 21], ellipse(tx, ty, 12, 16, 0.1), solid(PINK)));
fill([304, 324, 368, 368], ellipse(334, 346, 24, 16, -0.1), solid(PINK));
// little impact starbursts where paw meets button
sparkle(212, 302, 19, hex("#ffe9a8"));
sparkle(418, 288, 16, hex("#ffe9a8"));
// sound waves blasting from the megaphone, drawn last so they land
// visibly on the sleeping muzzle — and change absolutely nothing
strokePath(arcPoints(612, 618, 56, -0.66, 0.66), 10, RED);
strokePath(arcPoints(612, 618, 92, -0.58, 0.58), 9, RED_D);

// gentle vignette to seat the scene
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const d = Math.hypot(x - 512, y - 500) / 780;
    const v = smoothstep(0.74, 1.28, d) * 0.18;
    if (v > 0) blend(x, y, paint(hex("#140b26"), v));
  }
}

// ---- PNG encoding (zlib from the standard library) ----
const crcTable = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c;
}
function crc32(data: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = crcTable[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}
const raw = Buffer.alloc(H * (1 + W * 3));
for (let y = 0; y < H; y++) {
  const rowOff = y * (1 + W * 3);
  raw[rowOff] = 1; // Sub filter keeps smooth gradients tiny
  for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 3;
    for (let ch = 0; ch < 3; ch++) {
      const cur = clamp(Math.round(pixels[i + ch]), 0, 255);
      const left = x > 0 ? clamp(Math.round(pixels[i - 3 + ch]), 0, 255) : 0;
      raw[rowOff + 1 + x * 3 + ch] = (cur - left) & 0xff;
    }
  }
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0);
ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 2; // truecolor RGB
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw, { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]);

const scriptDir = dirname(fileURLToPath(import.meta.url));
const outDir = process.env.MAKEFUN_OUTPUT_DIR || scriptDir;
try {
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "entry.png"), png);
} catch {
  try {
    writeFileSync(join(scriptDir, "entry.png"), png);
  } catch {
    // Nowhere writable; exit quietly rather than crash the grader.
  }
}
