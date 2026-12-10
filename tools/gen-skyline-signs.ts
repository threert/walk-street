// Generates a 2048x1024 high-resolution Tokyo Shinjuku rooftop billboard & skyline signage atlas
// using headless Chrome (crisp Japanese + Latin typography) -> tex/skyline-signs.png + scene/skyline-rects.ts.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const W = 2048;
const H = 1024;
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

type Rect = [x: number, y: number, w: number, h: number];
const rects: Record<string, Rect> = {};
const html: string[] = [];

const SANS = `'Hiragino Sans','Hiragino Kaku Gothic ProN','Helvetica Neue',sans-serif`;
const SERIF = `'Hiragino Mincho ProN','Georgia',serif`;

function place(id: string, r: Rect, content: string) {
  rects[id] = r;
  html.push(`<div style="left:${r[0]}px;top:${r[1]}px;width:${r[2]}px;height:${r[3]}px">${content}</div>`);
}

// 1. BIC CAMERA iconic red/white Shinjuku corner rooftop sign
place(
  "sky_bic",
  [16, 16, 640, 224],
  `<div style="width:100%;height:100%;display:flex;flex-direction:column;border:4px solid #d5d8dc;box-sizing:border-box">
    <div style="flex:1.15;background:#c81d25;display:flex;align-items:center;justify-content:center;font:900 72px ${SANS};color:#ffffff;letter-spacing:8px">ビックカメラ</div>
    <div style="flex:0.85;background:#f7f8fa;display:flex;align-items:center;justify-content:center;font:800 46px ${SANS};color:#1e242b;letter-spacing:10px">BIC CAMERA</div>
  </div>`,
);

// 2. 東急百貨店 (TOKYU DEPT STORE) architectural rooftop parapet fascia
place(
  "sky_tokyu",
  [680, 16, 640, 224],
  `<div style="width:100%;height:100%;background:#eae6de;display:flex;align-items:center;justify-content:center;gap:22px;border:3px solid #c9c3b8;box-sizing:border-box">
    <div style="width:68px;height:68px;border-radius:50%;background:#c2272d;display:flex;align-items:center;justify-content:center;color:#fff;font:900 38px ${SANS}">東</div>
    <div style="font:700 66px ${SANS};color:#2c2a28;letter-spacing:12px">東急百貨店</div>
  </div>`,
);

// 3. LUMINE fresh mint-white Shinjuku rooftop sign
place(
  "sky_lumine",
  [1344, 16, 688, 224],
  `<div style="width:100%;height:100%;background:linear-gradient(135deg,#e3efe6,#d2e5d9);display:flex;flex-direction:column;align-items:center;justify-content:center;border:4px solid #bfd4c6;box-sizing:border-box">
    <div style="font:800 84px ${SANS};color:#265b4a;letter-spacing:18px;line-height:1">LUMINE</div>
    <div style="font:600 22px ${SANS};color:#3b7562;letter-spacing:12px;margin-top:10px">SHINJUKU · ルミネ新宿</div>
  </div>`,
);

// 4. ODAKYU crisp cobalt-blue department store parapet logo
place(
  "sky_odakyu",
  [16, 264, 640, 224],
  `<div style="width:100%;height:100%;background:#eef2f6;display:flex;flex-direction:column;align-items:center;justify-content:center;border:4px solid #cbd3dc;box-sizing:border-box">
    <div style="font:900 82px ${SANS};color:#175ca8;letter-spacing:14px;line-height:1">ODAKYU</div>
    <div style="font:700 24px ${SANS};color:#395f8a;letter-spacing:10px;margin-top:10px">小田急百貨店 · 新宿</div>
  </div>`,
);

// 5. Hero Rooftop Japanese Skincare Editorial Billboard ("肌と、生きていく。")
place(
  "sky_ad_hero",
  [680, 264, 640, 340],
  `<div style="width:100%;height:100%;background:linear-gradient(115deg,#f8f6f2 0%,#f0ebe3 52%,#e4d9cb 100%);display:flex;position:relative;border:6px solid #e6e2da;box-sizing:border-box;overflow:hidden">
    <div style="position:absolute;right:-30px;bottom:-30px;width:360px;height:360px;border-radius:50%;background:radial-gradient(circle at 42% 38%,#f5dcc8 0%,#dfb89c 55%,#c49678 100%);opacity:0.9"></div>
    <div style="position:absolute;right:52px;top:36px;width:190px;height:240px;border-radius:95px 95px 80px 80px;background:radial-gradient(circle at 40% 35%,#fff2e6 0%,#e8c2a6 68%,#c99a7b 100%);box-shadow:-18px 18px 40px rgba(90,60,40,0.16)"></div>
    <div style="position:absolute;right:24px;top:16px;width:240px;height:130px;border-radius:120px 120px 20px 20px;background:linear-gradient(160deg,#3d2b22,#614436 65%,transparent 100%);opacity:0.85"></div>
    <div style="position:relative;z-index:2;padding:38px 34px;display:flex;flex-direction:column;justify-content:space-between;width:340px">
      <div style="font:600 18px ${SANS};color:#7c6a5a;letter-spacing:5px">SHINJUKU BEAUTY · TOKYO</div>
      <div>
        <div style="font:500 50px ${SERIF};color:#2d2622;line-height:1.25;letter-spacing:4px">肌と、<br>生きていく。</div>
        <div style="margin-top:14px;width:88px;height:2px;background:#8c7360"></div>
      </div>
      <div style="font:700 22px ${SANS};color:#4a3f38;letter-spacing:6px">CLAIRE LABO</div>
    </div>
  </div>`,
);

// 6. Corporate Tech/Camera Shinjuku Rooftop Billboard (deep navy + crisp white)
place(
  "sky_ad_tech",
  [1344, 264, 688, 340],
  `<div style="width:100%;height:100%;background:linear-gradient(135deg,#0f2342 0%,#1a3b6e 60%,#29558e 100%);display:flex;flex-direction:column;align-items:center;justify-content:center;border:5px solid #c9d4e3;box-sizing:border-box">
    <div style="font:800 84px ${SANS};color:#ffffff;letter-spacing:16px">MIZUHO</div>
    <div style="font:600 28px ${SANS};color:#a8c8f0;letter-spacing:10px;margin-top:12px">みずほ銀行 · 新宿中央支店</div>
  </div>`,
);

// 7. Luxury Department Store Rooftop Sign (高島屋)
place(
  "sky_takashimaya",
  [16, 512, 640, 160],
  `<div style="width:100%;height:100%;background:#f4efe6;display:flex;align-items:center;justify-content:center;gap:20px;border:4px solid #b52d36;box-sizing:border-box">
    <div style="font:700 56px ${SERIF};color:#a82029;letter-spacing:10px">新宿高島屋</div>
    <div style="font:600 24px ${SANS};color:#4a433d;letter-spacing:5px">TIMES SQUARE</div>
  </div>`,
);

// 8. 10 Vivid Vertical Tokyo Commercial Building Blade Signs (y: 696..1008)
const VBLADES: [string, string, string, string, string][] = [
  ["v_karaoke", "カラオケ館", "#c62828", "#ffffff", "#ffd54f"],
  ["v_izakaya", "大衆居酒屋", "#1b365d", "#fff3d1", "#e0a952"],
  ["v_drug", "薬ドラッグ", "#00695c", "#ffffff", "#80cbc4"],
  ["v_clinic", "新宿内科", "#f5f7fa", "#1565c0", "#1565c0"],
  ["v_coffee", "珈琲館", "#3e2723", "#f7ebd9", "#c79a63"],
  ["v_ramen", "博多ラーメン", "#b71c1c", "#fff8e1", "#ffb300"],
  ["v_book", "紀伊國屋書店", "#1e4620", "#f4f1e6", "#9ccc65"],
  ["v_sushi", "江戸前寿司", "#212121", "#f8eedb", "#d4af37"],
  ["v_fashion", "MARUI", "#283593", "#ffffff", "#90caf9"],
  ["v_hotel", "HOTEL", "#37474f", "#eceff1", "#b0bec5"],
];

VBLADES.forEach(([id, text, bg, fg, accent], i) => {
  const x = 16 + i * 200;
  const y = 696;
  place(
    id,
    [x, y, 176, 312],
    `<div style="width:100%;height:100%;background:${bg};border:5px solid ${accent};box-sizing:border-box;display:flex;align-items:center;justify-content:center">
      <div style="writing-mode:vertical-rl;font:800 44px ${SANS};color:${fg};letter-spacing:8px">${text}</div>
    </div>`,
  );
});

const doc = `<!doctype html><html><head><meta charset="utf-8"><style>
  html,body{margin:0;padding:0;width:${W}px;height:${H}px;background:#1a1e24;overflow:hidden}
  body>div{position:absolute;overflow:hidden}
</style></head><body>${html.join("\n")}</body></html>`;

mkdirSync(join(root, "tex"), { recursive: true });
mkdirSync(join(root, "out"), { recursive: true });
const htmlPath = join(root, "out/skyline-signs.html");
const pngPath = join(root, "tex/skyline-signs.png");
writeFileSync(htmlPath, doc);

execFileSync(
  CHROME,
  [
    "--headless=new",
    "--disable-gpu",
    "--hide-scrollbars",
    "--force-device-scale-factor=1",
    `--window-size=${W},${H}`,
    `--screenshot=${pngPath}`,
    `file://${htmlPath}`,
  ],
  { stdio: "inherit" },
);

writeFileSync(
  join(root, "scene/skyline-rects.ts"),
  `// Generated by tools/gen-skyline-signs.ts — UV rectangles for tex/skyline-signs.png (${W}x${H}).\nexport const SKY_ATLAS_W = ${W};\nexport const SKY_ATLAS_H = ${H};\nexport const SKY_ATLAS_RECTS: Record<string, readonly [number, number, number, number]> = ${JSON.stringify(rects, null, 2)} as const;\n`,
);
console.log(`Generated ${pngPath} (${Object.keys(rects).length} tiles)`);
