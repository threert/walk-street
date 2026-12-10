// Generates a 2048x2048 high-resolution signage, menu, noren, vending, and shop-interior atlas
// using headless Chrome (crisp Japanese + Latin typography) -> tex/street-atlas.png + scene/atlas-rects.ts.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const SIZE = 2048;
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

type Rect = [x: number, y: number, w: number, h: number];
const rects: Record<string, Rect> = {};
const html: string[] = [];

const SANS = `'Hiragino Sans','Hiragino Kaku Gothic ProN','Helvetica Neue',sans-serif`;
const SERIF = `'Hiragino Mincho ProN','Georgia',serif`;

function place(id: string, r: Rect) {
  rects[id] = r;
}

// 1. Horizontal Shopfront Fascia Signs (3 cols x 4 rows, 640x112 each -> y: 8..480)
const FASCIAS: [string, string, string, string, string, string, "sans" | "serif"][] = [
  ["f_cafe", "KISSA KAGERO", "COFFEE ROASTERS · 珈琲焙煎", "#1e1712", "#f4e5c8", "#b38b59", "serif"],
  ["f_bakery", "BOULANGERIE SORA", "ARTISAN BREAD · 焼きたてパン", "#1c2b3a", "#f9f1df", "#d4a857", "serif"],
  ["f_books", "古書 銀杏堂", "ANTIQUARIAN BOOKS & PRINTS", "#173025", "#f2ead8", "#a89870", "serif"],
  ["f_ramen", "麺屋 鴨川", "HANDCRAFTED RAMEN · 餃子", "#8d1c1c", "#fbf3e4", "#d9b06c", "serif"],
  ["f_vinyl", "ONBANDO HI-FI", "RECORDS & ANALOG AUDIO · 音盤堂", "#18181b", "#f5a623", "#f5a623", "sans"],
  ["f_gallery", "GALLERY MINAMI", "CONTEMPORARY ART · 現代美術", "#f4f2ec", "#141414", "#222222", "sans"],
  ["f_florist", "花屋 翠 · MIDORI", "BOTANICAL & SEASONAL FLOWERS", "#2c4034", "#f5f1e6", "#9db39b", "serif"],
  ["f_izakaya", "酒場 宵待", "SAKE · YAKITORI · SMALL PLATES", "#162033", "#f8deb0", "#c9924b", "serif"],
  ["f_tailor", "ATELIER KŌBŌ", "BESPOKE TAILOR & LEATHER", "#5c2c20", "#f6ede0", "#c49a6c", "serif"],
  ["f_mart", "24H DAILY MART", "FRESH COFFEE · BENTO · コンビニ", "#f7f7f4", "#0e7c47", "#e87a1e", "sans"],
  ["f_wagashi", "菓子処 楓", "MATCHA & SEASONAL WAGASHI", "#3b1d28", "#f7e7ce", "#c49a6c", "serif"],
  ["f_bar", "BAR NOCTURNE", "JAZZ · SINGLE MALT · 2F", "#101218", "#e8c882", "#b38b4d", "serif"],
];

FASCIAS.forEach(([id, title, sub, bg, fg, border, fam], i) => {
  const col = i % 3;
  const row = Math.floor(i / 3);
  const x = 16 + col * 672;
  const y = 16 + row * 120;
  place(id, [x, y, 640, 104]);
  const font = fam === "serif" ? SERIF : SANS;
  html.push(`<div style="left:${x}px;top:${y}px;width:640px;height:104px;background:${bg};box-shadow:inset 0 0 0 4px ${border}, inset 0 0 0 10px ${bg}, inset 0 0 0 12px ${border}66;display:flex;flex-direction:column;align-items:center;justify-content:center;box-sizing:border-box">
    <div style="font:700 40px ${font};color:${fg};letter-spacing:6px;line-height:1.05">${title}</div>
    <div style="font:600 15px ${SANS};color:${fg};opacity:.85;letter-spacing:3.5px;margin-top:6px">${sub}</div>
  </div>`);
});

// 2. Vertical Projecting Blade Signs (10 signs, 112x360 each -> y: 512..872)
const BLADES: [string, string, string, string, string, string, "sans" | "serif"][] = [
  ["b_cafe", "珈琲焙煎", "1F", "#f5efe2", "#26180f", "#26180f", "serif"],
  ["b_books", "古書店", "1F", "#1b3a2b", "#f4ecd8", "#b39c6d", "serif"],
  ["b_ramen", "麺屋鴨川", "1F", "#a81f1f", "#fff6e5", "#3d0a0a", "serif"],
  ["b_vinyl", "レコード", "2F", "#141418", "#f5a623", "#f5a623", "sans"],
  ["b_izakaya", "酒処宵待", "1F", "#16243d", "#ffe3a8", "#d4a259", "serif"],
  ["b_gallery", "現代画廊", "2F", "#f7f6f2", "#141414", "#141414", "sans"],
  ["b_bar", "ジャズ", "2F", "#12151f", "#f0cb78", "#a8833e", "serif"],
  ["b_wagashi", "甘味処", "1F", "#421e2b", "#faebd2", "#c99f6d", "serif"],
  ["b_bakery", "パン工房", "1F", "#1f3247", "#fbf3e2", "#d4a857", "serif"],
  ["b_florist", "生花店", "1F", "#2f4739", "#f4f1e6", "#9cb59a", "serif"],
];

BLADES.forEach(([id, text, fl, bg, fg, frame, fam], i) => {
  const x = 16 + i * 126;
  const y = 512;
  place(id, [x, y, 112, 360]);
  const font = fam === "serif" ? SERIF : SANS;
  const n = [...text].length;
  const sz = Math.min(62, Math.floor((270 / n) * 0.88));
  html.push(`<div style="left:${x}px;top:${y}px;width:112px;height:360px;background:${bg};box-shadow:inset 0 0 0 5px ${frame};display:flex;flex-direction:column;align-items:center">
    <div style="flex:1;display:flex;align-items:center;justify-content:center;writing-mode:vertical-rl;font:700 ${sz}px ${font};color:${fg};letter-spacing:4px">${text}</div>
    <div style="width:100%;height:46px;background:${frame};color:${bg};display:flex;align-items:center;justify-content:center;font:800 26px ${SANS};letter-spacing:1px">${fl}</div>
  </div>`);
});

// 3. Noren Curtains (3 designs, 232x168 each -> right of blades, y: 512..872)
const NORENS: [string, string, string, string, string][] = [
  ["n_ramen", "麺", "鴨川", "#7d1919", "#f8eedc"],
  ["n_sake", "酒", "宵待", "#182844", "#f3e8d2"],
  ["n_tea", "茶", "楓庵", "#263b2d", "#f3ebd8"],
];
NORENS.forEach(([id, crest, sub, bg, fg], i) => {
  const x = 1296 + i * 244;
  const y = 512;
  place(id, [x, y, 228, 176]);
  html.push(`<div style="left:${x}px;top:${y}px;width:228px;height:176px;background:${bg};display:flex;flex-direction:column;align-items:center;justify-content:center;border-top:10px solid #0d0d0d">
    <div style="width:94px;height:94px;border-radius:50%;border:4px solid ${fg};display:flex;align-items:center;justify-content:center;font:700 54px ${SERIF};color:${fg}">${crest}</div>
    <div style="font:600 18px ${SERIF};color:${fg};letter-spacing:8px;margin-top:8px">${sub}</div>
  </div>`);
});

// 4. Street Plaque, Pedestrian Sign, Posters (below norens, y: 704..872)
place("street_sign", [1296, 704, 340, 120]);
html.push(`<div style="left:1296px;top:704px;width:340px;height:120px;background:#17477d;border:5px solid #f0f4f8;border-radius:10px;display:flex;flex-direction:column;align-items:center;justify-content:center;box-sizing:border-box">
  <div style="font:700 36px ${SANS};color:#ffffff;letter-spacing:6px">青山小路通り</div>
  <div style="font:700 16px ${SANS};color:#d8e8fa;letter-spacing:4px;margin-top:4px">AOYAMA KOJI ST.</div>
</div>`);

place("poster_art", [1656, 704, 172, 230]);
html.push(`<div style="left:1656px;top:704px;width:172px;height:230px;background:linear-gradient(150deg,#e9d8be 0%,#d9a066 55%,#273c4d 55%,#1b2633 100%);padding:14px;box-sizing:border-box;display:flex;flex-direction:column;justify-content:space-between;border:3px solid #f5f1e6">
  <div style="font:800 22px ${SANS};color:#1b1815;line-height:1.1">AUTUMN<br>LIGHT</div>
  <div style="width:58px;height:58px;border-radius:50%;background:#c9422b;align-self:center"></div>
  <div style="font:600 12px ${SANS};color:#f5eee2;letter-spacing:2px">GALLERY MINAMI<br>NOV 12 – DEC 20</div>
</div>`);

place("poster_jazz", [1844, 704, 172, 230]);
html.push(`<div style="left:1844px;top:704px;width:172px;height:230px;background:linear-gradient(180deg,#121724 0%,#261a2e 100%);padding:14px;box-sizing:border-box;display:flex;flex-direction:column;justify-content:space-between;border:3px solid #d4a656">
  <div style="font:700 24px ${SERIF};color:#f2ca78;line-height:1.1">NIGHT<br>QUARTET</div>
  <div style="height:4px;background:#d4a656;width:60%"></div>
  <div style="font:600 13px ${SANS};color:#e0d8c8;line-height:1.4">LIVE JAZZ<br>FRI &amp; SAT 20:00<br>BAR NOCTURNE 2F</div>
</div>`);

// 5. A-Frame Chalkboard Menus (4 menus, 224x320 each -> y: 896..1216)
const MENUS: [string, string, [string, string][], string][] = [
  ["m_cafe", "TODAY'S ROAST", [["Pour Over Ethiopia", "¥680"], ["Oat Flat White", "¥650"], ["Matcha Terrine", "¥580"], ["Canelé de Bordeaux", "¥380"]], "#d9b478"],
  ["m_ramen", "本日のおすすめ", [["特製 醤油ラーメン", "¥1,150"], ["柚子塩ラーメン", "¥1,080"], ["焼き餃子 (5個)", "¥480"], ["生ビール", "¥600"]], "#e88b5a"],
  ["m_bakery", "FRESH FROM OVEN", [["Pain de Campagne", "¥540"], ["Butter Croissant", "¥340"], ["Fig & Walnut Loaf", "¥620"], ["Espresso Tonic", "¥580"]], "#e6d29c"],
  ["m_vinyl", "NEW ARRIVALS", [["70s Japanese Jazz", "LP"], ["Ambient & Dub", "LP"], ["Blue Note Reissues", "LP"], ["Listening Bar 18h–", "2F"]], "#f5a623"],
];
MENUS.forEach(([id, head, items, accent], i) => {
  const x = 16 + i * 240;
  const y = 896;
  place(id, [x, y, 224, 320]);
  const rows = items.map(([k, v]) => `<div style="display:flex;justify-content:space-between;width:100%;font:500 14px ${SANS};color:#ece8df;border-bottom:1px dashed #ffffff33;padding:7px 0"><span>${k}</span><span style="color:${accent};font-weight:700">${v}</span></div>`).join("");
  html.push(`<div style="left:${x}px;top:${y}px;width:224px;height:320px;background:#1c201e;border:10px solid #6b4c32;padding:14px;box-sizing:border-box;display:flex;flex-direction:column;align-items:center">
    <div style="font:700 18px ${SERIF};color:${accent};letter-spacing:2px;margin-bottom:10px;border-bottom:2px solid ${accent};padding-bottom:6px;width:100%;text-align:center">${head}</div>
    ${rows}
    <div style="margin-top:auto;font:600 12px ${SANS};color:#aab5ac;letter-spacing:2px">OPEN 10:00 – 22:00</div>
  </div>`);
});

// 6. Vending Machine Drink Showcase (256x320 -> x: 992, y: 896)
place("vending_front", [992, 896, 256, 320]);
const canColors = [
  ["#c92a2a", "#1e6bb8", "#2d8a4e", "#d49b27", "#f2efe9", "#3b2314", "#1b7a78"],
  ["#e86f1c", "#2d6a4f", "#c92a2a", "#4a90d9", "#d4a843", "#6a3d9a", "#f5f5f0"],
  ["#2a4d8f", "#2f7d44", "#b83227", "#d97b29", "#333333", "#1e88a8", "#8f2d56"],
];
const shelves = canColors.map((row) =>
  `<div style="display:flex;gap:6px;padding:10px 8px 6px;background:linear-gradient(180deg,#eef3f7,#d4dde6);border-bottom:8px solid #b5c0cc;align-items:flex-end;justify-content:center">
    ${row.map((c) => `<div style="width:24px;height:48px;border-radius:4px 4px 2px 2px;background:linear-gradient(90deg,${c}cc,${c},${c}99);box-shadow:inset 0 6px 0 #ffffff55;position:relative"><div style="position:absolute;bottom:-14px;left:2px;right:2px;height:8px;background:#1e3a5f;border-radius:2px"></div></div>`).join("")}
  </div>`
).join("");
html.push(`<div style="left:992px;top:896px;width:256px;height:320px;background:#e8eef2;border:8px solid #d5dce2;box-sizing:border-box;display:flex;flex-direction:column;justify-content:space-between;padding:8px">
  ${shelves}
  <div style="height:44px;background:#1d2630;border-radius:4px;display:flex;align-items:center;justify-content:space-between;padding:0 12px;color:#8ef0b0;font:700 13px ${SANS}"><span>COLD / HOT</span><span>¥140</span></div>
</div>`);

// 7. Lantern Texture (192x220 -> x: 1280, y: 944)
place("lantern_warm", [1280, 944, 192, 220]);
html.push(`<div style="left:1280px;top:944px;width:192px;height:220px;background:repeating-linear-gradient(180deg,#ffeed4 0px,#ffeed4 18px,#e3c69a 19px,#e3c69a 21px);display:flex;align-items:center;justify-content:center">
  <div style="writing-mode:vertical-rl;font:700 44px ${SERIF};color:#26140c;letter-spacing:6px">酒処</div>
</div>`);

place("lantern_red", [1488, 944, 192, 220]);
html.push(`<div style="left:1488px;top:944px;width:192px;height:220px;background:repeating-linear-gradient(180deg,#d63626 0px,#d63626 18px,#a32116 19px,#a32116 21px);display:flex;align-items:center;justify-content:center">
  <div style="writing-mode:vertical-rl;font:700 44px ${SERIF};color:#fff4dc;letter-spacing:6px">焼鳥</div>
</div>`);

// 8. Rich Architectural Shop Interior Back-Walls (6 shops, 640x256 each, 3x2 grid -> y: 1248..1780)
const INTERIORS: [string, string][] = [
  ["int_cafe", `
    <div style="width:100%;height:100%;background:linear-gradient(180deg,#3d2b1f 0%,#2b1d14 60%,#1c130d 100%);position:relative;overflow:hidden;padding:20px;box-sizing:border-box">
      <div style="position:absolute;top:0;left:0;right:0;height:68px;background:linear-gradient(180deg,#f5d09244,transparent)"></div>
      <div style="display:flex;gap:18px;height:140px;align-items:flex-end">
        <div style="width:200px;height:125px;background:#191c1b;border:5px solid #8a6440;padding:10px;color:#f0e2c8;font:600 13px ${SANS};line-height:1.5">
          <div style="color:#e0b26e;font-weight:700;margin-bottom:4px">COFFEE MENU</div>
          ESPRESSO ··· 480<br>HAND DRIP ··· 680<br>CAFE LATTE ··· 620<br>CHEESECAKE ··· 580
        </div>
        <div style="flex:1;display:flex;flex-direction:column;gap:14px">
          <div style="height:12px;background:#785233;box-shadow:0 6px 12px #00000066;display:flex;gap:12px;padding:0 16px;align-items:flex-end">
            ${Array.from({ length: 8 }, (_, k) => `<div style="width:24px;height:${22 + (k % 3) * 8}px;background:${k % 2 ? "#e8dcc8" : "#4a3322"};border-radius:3px 3px 0 0;margin-bottom:12px"></div>`).join("")}
          </div>
          <div style="height:12px;background:#785233;box-shadow:0 6px 12px #00000066;display:flex;gap:14px;padding:0 12px;align-items:flex-end">
            ${Array.from({ length: 7 }, (_, k) => `<div style="width:28px;height:${24 + (k % 2) * 10}px;background:${k % 3 === 0 ? "#c87a42" : "#dfd8cc"};border-radius:4px 4px 0 0;margin-bottom:12px"></div>`).join("")}
          </div>
        </div>
      </div>
      <div style="position:absolute;bottom:0;left:0;right:0;height:74px;background:linear-gradient(180deg,#a6784e,#6b492c);border-top:6px solid #d4b086"></div>
    </div>`],
  ["int_books", `
    <div style="width:100%;height:100%;background:#261b12;display:grid;grid-template-rows:repeat(4,1fr);gap:8px;padding:12px;box-sizing:border-box">
      ${Array.from({ length: 4 }, (_, r) => `<div style="background:#17100b;border-bottom:7px solid #6e4b2e;display:flex;align-items:flex-end;gap:3px;padding:0 8px">
        ${Array.from({ length: 28 }, (_, c) => {
          const cols = ["#8c2d23", "#264653", "#c9a25e", "#3d5a45", "#dfd4be", "#5e3c28", "#2d3a54", "#a85c32"];
          const col = cols[(r * 11 + c * 7) % cols.length];
          const h = 30 + ((r * 13 + c * 17) % 18);
          return `<div style="flex:1;height:${h}px;background:${col};border-top:2px solid #ffffff33"></div>`;
        }).join("")}
      </div>`).join("")}
    </div>`],
  ["int_bakery", `
    <div style="width:100%;height:100%;background:linear-gradient(180deg,#f0e3cc,#d9c29e);padding:18px;box-sizing:border-box;display:flex;flex-direction:column;justify-content:space-between">
      <div style="display:flex;gap:14px;height:130px">
        ${Array.from({ length: 3 }, () => `<div style="flex:1;background:#593b24;border:5px solid #8a603c;display:flex;flex-direction:column;justify-content:space-around;padding:6px">
          <div style="display:flex;gap:6px;justify-content:center">${Array.from({ length: 4 }, () => `<div style="width:32px;height:18px;border-radius:14px 14px 4px 4px;background:linear-gradient(180deg,#d48e3b,#96551c)"></div>`).join("")}</div>
          <div style="display:flex;gap:6px;justify-content:center">${Array.from({ length: 4 }, () => `<div style="width:34px;height:20px;border-radius:16px 16px 4px 4px;background:linear-gradient(180deg,#e0a552,#a36426)"></div>`).join("")}</div>
        </div>`).join("")}
      </div>
      <div style="height:68px;background:#efe9de;border-top:6px solid #b58d5e;display:flex;align-items:center;justify-content:space-around;font:700 18px ${SERIF};color:#4a3520"><span>CAMPAGNE</span><span>CROISSANT</span><span>BAGUETTE</span></div>
    </div>`],
  ["int_ramen", `
    <div style="width:100%;height:100%;background:repeating-linear-gradient(90deg,#4a311e 0px,#4a311e 28px,#332013 28px,#332013 34px);padding:16px;box-sizing:border-box;display:flex;flex-direction:column;justify-content:space-between">
      <div style="display:flex;gap:10px;justify-content:center">
        ${["醤油", "味噌", "柚子塩", "特製", "餃子", "地酒", "焼鳥"].map((t) => `<div style="width:48px;height:112px;background:#e6cfa4;border:3px solid #593b22;display:flex;align-items:center;justify-content:center;writing-mode:vertical-rl;font:700 22px ${SERIF};color:#1e140c">${t}</div>`).join("")}
      </div>
      <div style="height:64px;background:linear-gradient(180deg,#c99a62,#8f6537);border-top:5px solid #e6c38c;display:flex;align-items:center;justify-content:space-around">
        ${Array.from({ length: 5 }, () => `<div style="width:34px;height:24px;border-radius:0 0 14px 14px;background:#1e1e1e;border-top:4px solid #b82b24"></div>`).join("")}
      </div>
    </div>`],
  ["int_vinyl", `
    <div style="width:100%;height:100%;background:#1e1916;padding:16px;box-sizing:border-box;display:flex;flex-direction:column;gap:12px">
      <div style="display:grid;grid-template-columns:repeat(6,1fr);gap:10px;height:130px">
        ${["#c9402e", "#2b5c8f", "#d9a036", "#2e6b54", "#8c3b6b", "#e6dfd1"].map((c, k) => `<div style="background:${c};border:3px solid #f0ece2;display:flex;align-items:center;justify-content:center"><div style="width:46px;height:46px;border-radius:50%;background:#141414;border:12px solid ${k % 2 ? "#f2c14e" : "#ffffff"}44"></div></div>`).join("")}
      </div>
      <div style="flex:1;background:#36261b;border-top:5px solid #8a623f;display:flex;align-items:center;justify-content:space-around;padding:0 20px">
        <div style="width:140px;height:44px;background:#121212;border:2px solid #888;display:flex;align-items:center;justify-content:center;color:#f5a623;font:700 13px ${SANS}">ANALOG HI-FI</div>
        <div style="width:140px;height:44px;background:#121212;border:2px solid #888;display:flex;align-items:center;justify-content:center;color:#9ef0d0;font:700 13px ${SANS}">VU -3dB</div>
      </div>
    </div>`],
  ["int_gallery", `
    <div style="width:100%;height:100%;background:linear-gradient(180deg,#f5f3ee,#e6e2d8);padding:24px 36px;box-sizing:border-box;display:flex;align-items:center;justify-content:space-between;gap:28px">
      <div style="flex:1;height:175px;background:#fff;border:8px solid #26221e;box-shadow:0 12px 24px #00000025;padding:14px;box-sizing:border-box;background:linear-gradient(135deg,#213a54 45%,#d96b43 45%,#e8c48b 80%)"></div>
      <div style="flex:1;height:175px;background:#fff;border:8px solid #26221e;box-shadow:0 12px 24px #00000025;padding:14px;box-sizing:border-box;display:flex;align-items:center;justify-content:center"><div style="width:90px;height:90px;border-radius:50%;background:#1a1a1a"></div></div>
      <div style="flex:1;height:175px;background:#fff;border:8px solid #26221e;box-shadow:0 12px 24px #00000025;padding:14px;box-sizing:border-box;background:linear-gradient(180deg,#e8dfd0 50%,#325444 50%)"></div>
    </div>`],
];

INTERIORS.forEach(([id, inner], i) => {
  const col = i % 3;
  const row = Math.floor(i / 3);
  const x = 16 + col * 672;
  const y = 1248 + row * 268;
  place(id, [x, y, 640, 248]);
  html.push(`<div style="left:${x}px;top:${y}px;width:640px;height:248px">${inner}</div>`);
});

// 9. Extra Clean Awning Stripes & Traffic Signal Lens (y: 1800..2020)
place("awning_navy", [16, 1800, 256, 128]);
html.push(`<div style="left:16px;top:1800px;width:256px;height:128px;background:repeating-linear-gradient(90deg,#1c2c42 0px,#1c2c42 32px,#efe8da 32px,#efe8da 64px)"></div>`);

place("awning_burgundy", [288, 1800, 256, 128]);
html.push(`<div style="left:288px;top:1800px;width:256px;height:128px;background:repeating-linear-gradient(90deg,#6e2024 0px,#6e2024 32px,#f0e6d2 32px,#f0e6d2 64px)"></div>`);

place("awning_forest", [560, 1800, 256, 128]);
html.push(`<div style="left:560px;top:1800px;width:256px;height:128px;background:repeating-linear-gradient(90deg,#203b2c 0px,#203b2c 32px,#ece5d5 32px,#ece5d5 64px)"></div>`);

place("awning_ochre", [832, 1800, 256, 128]);
html.push(`<div style="left:832px;top:1800px;width:256px;height:128px;background:repeating-linear-gradient(90deg,#9c5a24 0px,#9c5a24 32px,#f5ebd8 32px,#f5ebd8 64px)"></div>`);

const doc = `<!doctype html><html><head><meta charset="utf-8"><style>
  html,body{margin:0;padding:0;width:${SIZE}px;height:${SIZE}px;background:#111;overflow:hidden}
  body>div{position:absolute;overflow:hidden}
</style></head><body>${html.join("\n")}</body></html>`;

mkdirSync(join(root, "tex"), { recursive: true });
mkdirSync(join(root, "out"), { recursive: true });
const htmlPath = join(root, "out/atlas.html");
const pngPath = join(root, "tex/street-atlas.png");
writeFileSync(htmlPath, doc);

execFileSync(CHROME, [
  "--headless=new",
  "--disable-gpu",
  "--hide-scrollbars",
  "--force-device-scale-factor=1",
  `--window-size=${SIZE},${SIZE}`,
  `--screenshot=${pngPath}`,
  `file://${htmlPath}`,
], { stdio: "inherit" });

writeFileSync(
  join(root, "scene/atlas-rects.ts"),
  `// Generated by tools/gen-atlas.ts — UV rectangles for tex/street-atlas.png (${SIZE}x${SIZE}).\nexport const ATLAS_SIZE = ${SIZE};\nexport const ATLAS_RECTS: Record<string, readonly [number, number, number, number]> = ${JSON.stringify(rects, null, 2)} as const;\n`,
);
console.log(`Generated ${pngPath} (${Object.keys(rects).length} tiles)`);
