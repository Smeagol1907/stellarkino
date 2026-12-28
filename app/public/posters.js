// Afişler: hiçbir filmin gerçek afişi kullanılmaz, hepsi burada kodla çizilen özgün sahnelerdir.
// Aynı ad her zaman aynı afişi verir.
const NS = "http://www.w3.org/2000/svg";
let uid = 0;

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}
function hash(s) {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  return h >>> 0;
}

function s(tag, attrs, parent) {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  parent?.append(e);
  return e;
}

// [gök üst, gök alt, ışık, orta ton, koyu]
const PAL = {
  moon: ["#0b1a3a", "#3d5a8f", "#f6e7b8", "#24406e", "#081226"],
  castle: ["#10201f", "#4f7a6b", "#dfe8c4", "#1f3d38", "#06100f"],
  train: ["#5a1f3a", "#f08a4b", "#ffd98a", "#8f3340", "#1d0b16"],
  city: ["#2a1445", "#b5476f", "#ffc857", "#4a2263", "#120720"],
  sea: ["#0a4a5e", "#0b2438", "#9fe8d8", "#0f6474", "#04121d"],
  stage: ["#3a0710", "#8f1626", "#ffe2b0", "#650d1b", "#170306"],
  desert: ["#c2452d", "#f7b256", "#fff0c2", "#a83a34", "#3a1220"],
  jungle: ["#e0803a", "#f3c969", "#fff3c9", "#4f6b3a", "#142214"],
};
const ALT = [
  ["#1b2a5c", "#8a5aa8", "#ffd9a0", "#33306f", "#0d0d26"],
  ["#123a3a", "#5fa07a", "#f5efb5", "#1f5a50", "#061716"],
  ["#4a1a4e", "#e2647a", "#ffd2a8", "#77305f", "#1a0820"],
  ["#12304f", "#4fa3b8", "#fdf0c8", "#1d5273", "#061420"],
  ["#6a2418", "#e89a45", "#ffefc0", "#8c3a22", "#210b08"],
];

function stars(g, r, n, color) {
  for (let i = 0; i < n; i++) s("circle", { cx: r() * 320, cy: r() * 110, r: 0.3 + r() * 0.8, fill: color, opacity: 0.35 + r() * 0.6 }, g);
}
function ridge(g, r, y, amp, fill, step = 40) {
  let d = `M0 180V${y}`;
  for (let x = 0; x <= 320 + step; x += step) d += `Q${x - step / 2} ${y - amp * r()} ${x} ${y - amp * 0.4 * r()}`;
  s("path", { d: d + "V180Z", fill }, g);
}

const SCENES = {
  moon(g, r, [, , glow, mid, dark]) {
    stars(g, r, 70, "#fff");
    s("circle", { cx: 215, cy: 92, r: 58, fill: glow }, g);
    for (const [x, y, q] of [[195, 72, 11], [236, 84, 7], [212, 112, 14], [244, 116, 6], [184, 102, 5], [222, 58, 5]])
      s("circle", { cx: x, cy: y, r: q, fill: mid, opacity: 0.22 }, g);
    const k = s("g", { transform: "translate(118 62) rotate(68)" }, g);
    s("path", { d: "M-7 40Q-5 70 0 96Q5 70 7 40Z", fill: glow, opacity: 0.35 }, k);
    s("path", { d: "M0-24C10-12 10 12 7 34H-7C-10 12-10-12 0-24Z", fill: "#f4f1ea" }, k);
    s("path", { d: "M-7 18L-16 38L-7 34ZM7 18L16 38L7 34Z", fill: "#d9553f" }, k);
    s("circle", { cx: 0, cy: 0, r: 4, fill: dark }, k);
    ridge(g, r, 168, 22, dark, 54);
  },
  castle(g, r, [, , glow, mid, dark]) {
    stars(g, r, 30, "#fff");
    s("circle", { cx: 214, cy: 66, r: 44, fill: glow, opacity: 0.92 }, g);
    ridge(g, r, 140, 50, mid, 64);
    s("path", { d: "M90 180Q170 118 196 108H252Q276 124 330 180Z", fill: dark }, g);
    s("path", { d: "M198 110V74H195L203 54L211 74H209V86H218V60H214L224 34L234 60H230V86H238V70H235L243 50L251 70H249V110Z", fill: dark }, g);
    for (const [x, y] of [[202, 80], [222, 66], [222, 92], [242, 78]]) s("rect", { x, y, width: 3, height: 6, rx: 1.5, fill: glow }, g);
    for (const [x, y, k] of [[150, 46, 1], [170, 62, 0.7], [132, 72, 0.6], [272, 36, 0.8]])
      s("path", { d: "M0 0Q-5-7-14-5Q-10-1-10 4Q-5 0 0 5Q5 0 10 4Q10-1 14-5Q5-7 0 0Z", fill: dark, transform: `translate(${x} ${y}) scale(${k})` }, g);
  },
  train(g, r, [, , glow, mid, dark]) {
    s("circle", { cx: 200, cy: 112, r: 46, fill: glow }, g);
    ridge(g, r, 122, 46, mid, 70);
    for (const [x, y, q] of [[150, 82, 9], [134, 72, 13], [112, 62, 17], [84, 54, 21], [50, 48, 26]]) s("circle", { cx: x, cy: y, r: q, fill: "#fff", opacity: 0.2 }, g);
    s("rect", { x: 0, y: 146, width: 320, height: 34, fill: dark }, g);
    s("path", { d: "M0 138V108H58V138ZM64 138V108H112V138ZM118 138V100H146V112H156V94H152V90H168V94H164V112H190Q198 114 198 126V138H206L212 146H112Z", fill: dark }, g);
    for (const x of [8, 24, 40, 72, 88]) s("rect", { x, y: 114, width: 10, height: 9, fill: glow }, g);
    s("rect", { x: 124, y: 106, width: 14, height: 10, fill: glow }, g);
    for (const x of [14, 44, 76, 102, 130, 156, 178]) s("circle", { cx: x, cy: 140, r: 7, fill: dark, stroke: mid, "stroke-width": 1.6 }, g);
    s("path", { d: "M198 120L320 98V142Z", fill: glow, opacity: 0.28 }, g);
  },
  city(g, r, [, , glow, mid, dark]) {
    s("circle", { cx: 226, cy: 58, r: 26, fill: glow }, g);
    const row = (base, fill, op, w0) => {
      for (let x = -10; x < 330; ) {
        const w = w0 + r() * 20, h = base * (0.6 + r() * 0.7), k = (r() - 0.5) * 22;
        s("path", { d: `M${x} 180L${x + k} ${180 - h}L${x + w / 2 + k} ${180 - h - 8 - r() * 20}L${x + w + k * 1.3} ${180 - h}L${x + w} 180Z`, fill }, g);
        for (let y = 180 - h + 8; y < 172; y += 13)
          if (r() > 0.42) s("path", { d: `M${x + w * 0.35 + (k * (180 - y)) / h} ${y}l5-1l1 7l-6 1z`, fill: glow, opacity: op }, g);
        x += w * 0.9;
      }
    };
    row(92, mid, 0.35, 24);
    row(60, dark, 0.95, 30);
  },
  sea(g, r, [, , glow, mid, dark]) {
    for (const [x, w] of [[120, 26], [180, 44], [250, 30]]) s("path", { d: `M${x} 0H${x + w}L${x + w * 2 - 60} 180H${x - w - 60}Z`, fill: glow, opacity: 0.1 }, g);
    for (let i = 0; i < 34; i++) s("circle", { cx: r() * 320, cy: r() * 170, r: 0.6 + r() * 2.2, fill: glow, opacity: 0.3 }, g);
    const k = s("g", { transform: "translate(206 88) rotate(-5)" }, g);
    s("path", { d: "M52 0L190-34V34Z", fill: glow, opacity: 0.2 }, k);
    s("path", { d: "M-58 0Q-40-22 6-22Q48-20 56 0Q48 20 6 22Q-40 22-58 0Z", fill: dark }, k);
    s("path", { d: "M-10-20L-4-36H16L20-20ZM-54 0L-72-15V15Z", fill: dark }, k);
    for (const x of [-20, 2, 24]) s("circle", { cx: x, cy: -2, r: 6, fill: glow, stroke: mid, "stroke-width": 2 }, k);
    ridge(g, r, 162, 26, mid, 36);
    ridge(g, r, 174, 20, dark, 28);
  },
  stage(g, r, [, , glow, mid, dark]) {
    s("path", { d: "M196 0H214L272 180H136Z", fill: glow, opacity: 0.2 }, g);
    s("ellipse", { cx: 205, cy: 158, rx: 66, ry: 11, fill: glow, opacity: 0.5 }, g);
    s("path", { d: "M178 62Q206 48 234 62Q238 98 222 116Q214 124 208 112Q204 100 190 104Q176 92 178 62Z", fill: "#fbf3e2" }, g);
    s("path", { d: "M186 76Q194 70 201 77Q194 84 186 76ZM212 77Q219 70 227 76Q219 84 212 77Z", fill: dark }, g);
    for (let i = 0; i < 8; i++) {
      const c = i % 2 ? mid : dark;
      s("path", { d: `M${i * 15} 0H${i * 15 + 16}Q${i * 12 + 12} 90 ${i * 13 + 14} 180H${i * 13 - 2}Q${i * 12 - 2} 90 ${i * 15} 0Z`, fill: c }, g);
      s("path", { d: `M${320 - i * 9} 0H${311 - i * 9}Q${313 - i * 7} 90 ${312 - i * 7} 180H${321 - i * 7}Z`, fill: c }, g);
    }
    let d = "M0 0H320V16";
    for (let x = 320; x > 0; x -= 40) d += `Q${x - 20} 40 ${x - 40} 16`;
    s("path", { d: d + "Z", fill: mid }, g);
  },
  desert(g, r, [, , glow, mid, dark]) {
    s("circle", { cx: 214, cy: 88, r: 50, fill: glow }, g);
    s("path", { d: "M168 150V116Q168 100 184 92Q200 100 200 116V122H208V96Q208 74 230 60Q252 74 252 96V122H260V112Q260 98 272 92Q284 98 284 112V150Z", fill: mid }, g);
    s("path", { d: "M183 92V82H185V92ZM229 60V46H231V60ZM271 92V83H273V92ZM154 150V82L157 74L160 82V150ZM294 150V88L297 80L300 88V150Z", fill: mid }, g);
    ridge(g, r, 146, 26, mid, 110);
    ridge(g, r, 164, 34, dark, 130);
    s("path", { d: "M96 62Q112 54 126 62T156 60L150 68Q134 74 122 68T92 70Z", fill: dark }, g);
    s("path", { d: "M118 62Q118 48 125 46A4 4 0 1 1 129 46Q134 50 134 62Z", fill: dark }, g);
  },
  jungle(g, r, [, , glow, mid, dark]) {
    s("circle", { cx: 150, cy: 70, r: 26, fill: glow }, g);
    s("path", { d: "M150 150L214 58Q222 64 232 58L306 150Z", fill: mid, opacity: 0.75 }, g);
    for (const [x, y, q] of [[224, 46, 9], [234, 34, 12], [250, 22, 15]]) s("circle", { cx: x, cy: y, r: q, fill: dark, opacity: 0.3 }, g);
    ridge(g, r, 142, 24, mid, 46);
    s("path", { d: "M172 164Q178 128 204 122Q220 116 226 92Q230 70 246 66Q258 66 260 74L248 78Q240 82 240 100Q240 124 232 138V164H224V148Q212 152 198 148V164H190V146Q182 156 160 160Z", fill: dark }, g);
    ridge(g, r, 166, 20, dark, 22);
    for (const x of [20, 296]) for (let a = -70; a <= 70; a += 28)
      s("path", { d: "M0 0Q10-34 0-70Q-10-34 0 0Z", fill: dark, transform: `translate(${x} 176) rotate(${a})` }, g);
  },
};
export const FILMS = Object.keys(SCENES);

// name: afişin tohumu, film: bilinen klasiklerden biriyse sahne adı.
export function poster(name, film) {
  const h = hash(name);
  const key = SCENES[film] ? film : FILMS[h % FILMS.length];
  const p = SCENES[film] ? PAL[film] : ALT[(h >>> 8) % ALT.length];
  const id = `sky${uid++}`;
  const svg = s("svg", { viewBox: "0 0 320 180", preserveAspectRatio: "xMidYMid slice", "aria-hidden": "true", class: "art" });
  const lg = s("linearGradient", { id, x1: 0, y1: 0, x2: 0, y2: 1 }, s("defs", {}, svg));
  s("stop", { offset: 0, "stop-color": p[0] }, lg);
  s("stop", { offset: 1, "stop-color": p[1] }, lg);
  s("rect", { width: 320, height: 180, fill: `url(#${id})` }, svg);
  SCENES[key](svg, rng(SCENES[film] ? hash(film) : h), p);
  return svg;
}
