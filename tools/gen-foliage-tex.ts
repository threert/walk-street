// Generates a crisp 1024x1024 transparent PNG botanical leaf-twig cluster texture (tex/leaf-cluster.png)
// AND a realistic multi-pane upper window curtain/interior texture (tex/window-interiors.png) via headless Chrome!
// Transparent background lets ThreeRT's hardware ray tracer cast true dappled serrated-leaf sunlight shadows!
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
mkdirSync(join(root, "tex"), { recursive: true });
mkdirSync(join(root, "out"), { recursive: true });

// 1. Botanical Zelkova / Japanese Maple Leaf-Twig Cluster (1024x1024, true RGBA alpha transparency!)
const leafHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;padding:0;width:1024px;height:1024px;background:transparent;overflow:hidden}
canvas{display:block;width:1024px;height:1024px;background:transparent}
</style></head><body><canvas id="c" width="1024" height="1024"></canvas><script>
const c = document.getElementById('c');
const ctx = c.getContext('2d');
ctx.clearRect(0, 0, 1024, 1024);

let s = 133791;
const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);

function drawLeaf(x, y, ang, len, wid, hueShift, sunlit) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  // Subtle serrated zelkova leaf silhouette
  ctx.beginPath();
  ctx.moveTo(0, 0);
  const steps = 7;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const w = Math.sin(t * Math.PI) * wid * (1 - 0.12 * t);
    const tooth = i < steps ? 1.12 : 1.0;
    ctx.lineTo(len * (t - 0.04), -w * tooth);
    ctx.lineTo(len * t, -w * 0.88);
  }
  ctx.lineTo(len * 1.04, 0);
  for (let i = steps; i >= 1; i--) {
    const t = i / steps;
    const w = Math.sin(t * Math.PI) * wid * (1 - 0.12 * t);
    const tooth = i < steps ? 1.12 : 1.0;
    ctx.lineTo(len * t, w * 0.88);
    ctx.lineTo(len * (t - 0.04), w * tooth);
  }
  ctx.closePath();

  // Natural autumn-touched Japanese zelkova palette: fresh sunlit leaf green -> golden olive -> warm amber tip!
  const g = ctx.createLinearGradient(0, -wid, len, wid);
  if (sunlit > 0.78) {
    g.addColorStop(0, '#7e9133');
    g.addColorStop(0.55, '#b89632');
    g.addColorStop(1, '#c87228');
  } else if (sunlit > 0.42) {
    g.addColorStop(0, '#4f732c');
    g.addColorStop(0.5, '#6e8c35');
    g.addColorStop(1, '#8fa33c');
  } else {
    g.addColorStop(0, '#365423');
    g.addColorStop(0.55, '#4b6e2d');
    g.addColorStop(1, '#5e8034');
  }
  ctx.fillStyle = g;
  ctx.fill();

  // Subtle dark edge AO + central midrib & lateral veins
  ctx.strokeStyle = 'rgba(28,42,16,0.35)';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(len * 0.94, 0);
  ctx.strokeStyle = 'rgba(175,195,95,0.42)';
  ctx.lineWidth = 2.0;
  ctx.stroke();

  for (let v = 1; v <= 4; v++) {
    const vx = len * (v * 0.18);
    const vw = Math.sin((v * 0.18) * Math.PI) * wid * 0.72;
    ctx.beginPath();
    ctx.moveTo(vx, 0);
    ctx.lineTo(vx + len * 0.12, -vw);
    ctx.moveTo(vx, 0);
    ctx.lineTo(vx + len * 0.12, vw);
    ctx.strokeStyle = 'rgba(150,175,80,0.28)';
    ctx.lineWidth = 1.1;
    ctx.stroke();
  }
  ctx.restore();
}

function drawTwig(x0, y0, ang, len, thick, depth) {
  const x1 = x0 + Math.cos(ang) * len;
  const y1 = y0 + Math.sin(ang) * len;
  const xm = (x0 + x1) * 0.5 + (rnd() - 0.5) * len * 0.16;
  const ym = (y0 + y1) * 0.5 + (rnd() - 0.5) * len * 0.16;

  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.quadraticCurveTo(xm, ym, x1, y1);
  ctx.strokeStyle = depth === 0 ? '#42352a' : '#524335';
  ctx.lineWidth = thick;
  ctx.lineCap = 'round';
  ctx.stroke();

  // Fine delicate Japanese zelkova micro-leaves (smaller, sharper, natural olive-green & sunlit chartreuse — no giant blobs!)
  const nLeaves = depth === 0 ? 14 : depth === 1 ? 18 : 12;
  for (let i = 1; i <= nLeaves; i++) {
    const t = i / (nLeaves + 0.25);
    const lx = (1 - t) * (1 - t) * x0 + 2 * (1 - t) * t * xm + t * t * x1;
    const ly = (1 - t) * (1 - t) * y0 + 2 * (1 - t) * t * ym + t * t * y1;
    for (const side of [-1, 1]) {
      if (depth > 0 && rnd() < 0.22) continue;
      const la = ang + side * (0.42 + rnd() * 0.58) + (rnd() - 0.5) * 0.28;
      const baseLen = depth === 0 ? 52 : depth === 1 ? 44 : 36;
      const ll = baseLen * (0.76 + rnd() * 0.44) * (1.08 - 0.22 * t);
      const lw = ll * (0.34 + rnd() * 0.08);
      drawLeaf(lx + (rnd() - 0.5) * 8, ly + (rnd() - 0.5) * 8, la, ll, lw, rnd(), rnd());
    }
  }
  if (depth < 2) {
    const branches = depth === 0 ? [
      { t: 0.18, da: -0.76, sc: 0.64 },
      { t: 0.26, da:  0.72, sc: 0.62 },
      { t: 0.44, da: -0.64, sc: 0.60 },
      { t: 0.52, da:  0.60, sc: 0.58 },
      { t: 0.72, da: -0.50, sc: 0.52 },
      { t: 0.78, da:  0.48, sc: 0.50 },
      { t: 0.95, da:  0.03, sc: 0.44 },
    ] : [
      { t: 0.38, da: -0.58, sc: 0.52 },
      { t: 0.54, da:  0.55, sc: 0.48 },
      { t: 0.85, da: -0.22, sc: 0.40 },
    ];
    for (const b of branches) {
      const bx = (1 - b.t) * (1 - b.t) * x0 + 2 * (1 - b.t) * b.t * xm + b.t * b.t * x1;
      const by = (1 - b.t) * (1 - b.t) * y0 + 2 * (1 - b.t) * b.t * ym + b.t * b.t * y1;
      drawTwig(bx, by, ang + b.da + (rnd() - 0.5) * 0.14, len * b.sc, Math.max(2.2, thick * 0.54), depth + 1);
    }
  } else {
    drawLeaf(x1, y1, ang - 0.26, 36, 13, rnd(), rnd());
    drawLeaf(x1, y1, ang + 0.26, 34, 12, rnd(), rnd());
    drawLeaf(x1, y1, ang, 38, 13, rnd(), rnd());
  }
}

// Fine airy zelkova twig spray (origin bottom-center)
drawTwig(512, 955, -Math.PI * 0.5, 560, 9, 0);
</script></body></html>`;

const leafHtmlPath = join(root, "out/leaf-cluster.html");
const leafPngPath = join(root, "tex/leaf-cluster.png");
writeFileSync(leafHtmlPath, leafHtml);

execFileSync(CHROME, [
  "--headless=new",
  "--disable-gpu",
  "--hide-scrollbars",
  "--default-background-color=00000000",
  "--force-device-scale-factor=1",
  "--window-size=1024,1024",
  `--screenshot=${leafPngPath}`,
  `file://${leafHtmlPath}`,
], { stdio: "inherit" });

// 2. Realistic Daytime Upper-Floor Window Interiors Atlas (4 variants in 1024x512: sheer curtains, wood blinds, potted plant on sill, studio interior)
const winHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;padding:0;width:1024px;height:512px;background:#1a1c1e;display:grid;grid-template-columns:repeat(4,256px);grid-template-rows:512px;overflow:hidden}
.cell{width:256px;height:512px;position:relative;overflow:hidden;box-sizing:border-box}
</style></head><body>
  <!-- 0: Sheer sunlit lace curtains + wooden desk + potted plant on sill -->
  <div class="cell" style="background:linear-gradient(180deg,#5b5449 0%,#3c3730 55%,#24211c 100%)">
    <div style="position:absolute;inset:0;background:repeating-linear-gradient(90deg,rgba(232,226,214,0.34) 0px,rgba(232,226,214,0.14) 16px,rgba(245,240,230,0.42) 32px)"></div>
    <div style="position:absolute;bottom:24px;left:36px;width:44px;height:56px;background:#9a5a3a;border-radius:4px 4px 10px 10px"></div>
    <div style="position:absolute;bottom:72px;left:22px;width:72px;height:58px;background:radial-gradient(circle,#4e7a34 30%,#2d4d1d 80%);border-radius:50%"></div>
    <div style="position:absolute;bottom:24px;right:34px;width:54px;height:42px;background:#8c7d68;border-radius:3px"></div>
    <div style="position:absolute;bottom:0;left:0;right:0;height:26px;background:#594635"></div>
  </div>
  <!-- 1: Warm wooden venetian blinds half-drawn + dim office ceiling -->
  <div class="cell" style="background:linear-gradient(180deg,#4a453e,#262421)">
    <div style="position:absolute;top:0;left:0;right:0;height:310px;background:repeating-linear-gradient(180deg,#8a7356 0px,#8a7356 11px,#2e251c 12px,#2e251c 16px)"></div>
    <div style="position:absolute;bottom:0;left:0;right:0;height:140px;background:linear-gradient(180deg,transparent,#181715)"></div>
    <div style="position:absolute;bottom:28px;left:95px;width:66px;height:90px;background:#3a322a;border:3px solid #635443"></div>
  </div>
  <!-- 2: Parted linen curtains revealing warm backlit bookshelf & hanging pendant -->
  <div class="cell" style="background:linear-gradient(180deg,#4e4235,#2a221a)">
    <div style="position:absolute;top:0;left:118px;width:2px;height:110px;background:#1a1a1a"></div>
    <div style="position:absolute;top:110px;left:98px;width:42px;height:34px;border-radius:50%;background:radial-gradient(circle,#ffe4b5,#c98c44 65%,transparent)"></div>
    <div style="position:absolute;top:0;bottom:0;left:0;width:62px;background:linear-gradient(90deg,#c8bfb0,#9e9484 70%,#6b6255)"></div>
    <div style="position:absolute;top:0;bottom:0;right:0;width:62px;background:linear-gradient(270deg,#c8bfb0,#9e9484 70%,#6b6255)"></div>
    <div style="position:absolute;bottom:16px;left:70px;right:70px;height:160px;background:repeating-linear-gradient(180deg,#3d2b1d 0px,#3d2b1d 36px,#6b4b30 36px,#6b4b30 42px)"></div>
  </div>
  <!-- 3: Modern studio gallery / office window with cool skylight bounce & framed art -->
  <div class="cell" style="background:linear-gradient(180deg,#7a8694 0%,#4f5863 45%,#282d33 100%)">
    <div style="position:absolute;top:40px;left:42px;right:42px;height:190px;background:#d6d2c8;border:10px solid #2b2926;box-shadow:0 10px 24px rgba(0,0,0,0.45)"></div>
    <div style="position:absolute;bottom:0;left:0;right:0;height:120px;background:linear-gradient(180deg,#38342f,#1f1d1a)"></div>
  </div>
</body></html>`;

const winHtmlPath = join(root, "out/window-interiors.html");
const winPngPath = join(root, "tex/window-interiors.png");
writeFileSync(winHtmlPath, winHtml);

execFileSync(CHROME, [
  "--headless=new",
  "--disable-gpu",
  "--hide-scrollbars",
  "--force-device-scale-factor=1",
  "--window-size=1024,512",
  `--screenshot=${winPngPath}`,
  `file://${winHtmlPath}`,
], { stdio: "inherit" });

console.log("Generated tex/leaf-cluster.png and tex/window-interiors.png");
