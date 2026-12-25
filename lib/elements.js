/**
 * Element data (Cordero radii and Jmol colors via pymatgen, see THIRD_PARTY_NOTICES.md)
 * and CrystalViz pastel element styling.
 */

// [symbol, covalent_radius_A, jmol_r, jmol_g, jmol_b] (index = atomic number Z)
const ELEMENTS = [
  ['X',  0.20, 1.000, 0.078, 0.576], // 0
  ['H',  0.31, 1.000, 1.000, 1.000], // 1
  ['He', 0.28, 0.851, 1.000, 1.000], // 2
  ['Li', 1.28, 0.800, 0.502, 1.000], // 3
  ['Be', 0.96, 0.761, 1.000, 0.000], // 4
  ['B',  0.84, 1.000, 0.710, 0.710], // 5
  ['C',  0.76, 0.565, 0.565, 0.565], // 6
  ['N',  0.71, 0.188, 0.314, 0.973], // 7
  ['O',  0.66, 1.000, 0.051, 0.051], // 8
  ['F',  0.57, 0.565, 0.878, 0.314], // 9
  ['Ne', 0.58, 0.702, 0.890, 0.961], // 10
  ['Na', 1.66, 0.671, 0.361, 0.949], // 11
  ['Mg', 1.41, 0.541, 1.000, 0.000], // 12
  ['Al', 1.21, 0.749, 0.651, 0.651], // 13
  ['Si', 1.11, 0.941, 0.784, 0.627], // 14
  ['P',  1.07, 1.000, 0.502, 0.000], // 15
  ['S',  1.05, 1.000, 1.000, 0.188], // 16
  ['Cl', 1.02, 0.122, 0.941, 0.122], // 17
  ['Ar', 1.06, 0.502, 0.820, 0.890], // 18
  ['K',  2.03, 0.561, 0.251, 0.831], // 19
  ['Ca', 1.76, 0.239, 1.000, 0.000], // 20
  ['Sc', 1.70, 0.902, 0.902, 0.902], // 21
  ['Ti', 1.60, 0.749, 0.761, 0.780], // 22
  ['V',  1.53, 0.651, 0.651, 0.671], // 23
  ['Cr', 1.39, 0.541, 0.600, 0.780], // 24
  ['Mn', 1.39, 0.612, 0.478, 0.780], // 25
  ['Fe', 1.32, 0.878, 0.400, 0.200], // 26
  ['Co', 1.26, 0.941, 0.565, 0.627], // 27
  ['Ni', 1.24, 0.314, 0.816, 0.314], // 28
  ['Cu', 1.32, 0.784, 0.502, 0.200], // 29
  ['Zn', 1.22, 0.490, 0.502, 0.690], // 30
  ['Ga', 1.22, 0.761, 0.561, 0.561], // 31
  ['Ge', 1.20, 0.400, 0.561, 0.561], // 32
  ['As', 1.19, 0.741, 0.502, 0.890], // 33
  ['Se', 1.20, 1.000, 0.631, 0.000], // 34
  ['Br', 1.20, 0.651, 0.161, 0.161], // 35
  ['Kr', 1.16, 0.361, 0.722, 0.820], // 36
  ['Rb', 2.20, 0.439, 0.180, 0.690], // 37
  ['Sr', 1.95, 0.000, 1.000, 0.000], // 38
  ['Y',  1.90, 0.580, 1.000, 1.000], // 39
  ['Zr', 1.75, 0.580, 0.878, 0.878], // 40
  ['Nb', 1.64, 0.451, 0.761, 0.788], // 41
  ['Mo', 1.54, 0.329, 0.710, 0.710], // 42
  ['Tc', 1.47, 0.231, 0.620, 0.620], // 43
  ['Ru', 1.46, 0.141, 0.561, 0.561], // 44
  ['Rh', 1.42, 0.039, 0.490, 0.549], // 45
  ['Pd', 1.39, 0.000, 0.412, 0.522], // 46
  ['Ag', 1.45, 0.753, 0.753, 0.753], // 47
  ['Cd', 1.44, 1.000, 0.851, 0.561], // 48
  ['In', 1.42, 0.651, 0.459, 0.451], // 49
  ['Sn', 1.39, 0.400, 0.502, 0.502], // 50
  ['Sb', 1.39, 0.620, 0.388, 0.710], // 51
  ['Te', 1.38, 0.831, 0.478, 0.000], // 52
  ['I',  1.39, 0.580, 0.000, 0.580], // 53
  ['Xe', 1.40, 0.259, 0.620, 0.690], // 54
  ['Cs', 2.44, 0.341, 0.090, 0.561], // 55
  ['Ba', 2.15, 0.000, 0.788, 0.000], // 56
  ['La', 2.07, 0.439, 0.831, 1.000], // 57
  ['Ce', 2.04, 1.000, 1.000, 0.780], // 58
  ['Pr', 2.03, 0.851, 1.000, 0.780], // 59
  ['Nd', 2.01, 0.780, 1.000, 0.780], // 60
  ['Pm', 1.99, 0.639, 1.000, 0.780], // 61
  ['Sm', 1.98, 0.561, 1.000, 0.780], // 62
  ['Eu', 1.98, 0.380, 1.000, 0.780], // 63
  ['Gd', 1.96, 0.271, 1.000, 0.780], // 64
  ['Tb', 1.94, 0.188, 1.000, 0.780], // 65
  ['Dy', 1.92, 0.122, 1.000, 0.780], // 66
  ['Ho', 1.92, 0.000, 1.000, 0.612], // 67
  ['Er', 1.89, 0.000, 0.902, 0.459], // 68
  ['Tm', 1.90, 0.000, 0.831, 0.322], // 69
  ['Yb', 1.87, 0.000, 0.749, 0.220], // 70
  ['Lu', 1.87, 0.000, 0.671, 0.141], // 71
  ['Hf', 1.75, 0.302, 0.761, 1.000], // 72
  ['Ta', 1.70, 0.302, 0.651, 1.000], // 73
  ['W',  1.62, 0.129, 0.580, 0.839], // 74
  ['Re', 1.51, 0.149, 0.490, 0.671], // 75
  ['Os', 1.44, 0.149, 0.400, 0.588], // 76
  ['Ir', 1.41, 0.090, 0.329, 0.529], // 77
  ['Pt', 1.36, 0.816, 0.816, 0.878], // 78
  ['Au', 1.36, 1.000, 0.820, 0.137], // 79
  ['Hg', 1.32, 0.722, 0.722, 0.816], // 80
  ['Tl', 1.45, 0.651, 0.329, 0.302], // 81
  ['Pb', 1.46, 0.341, 0.349, 0.380], // 82
  ['Bi', 1.48, 0.620, 0.310, 0.710], // 83
  ['Po', 1.40, 0.671, 0.361, 0.000], // 84
  ['At', 1.50, 0.459, 0.310, 0.271], // 85
  ['Rn', 1.50, 0.259, 0.510, 0.588], // 86
  ['Fr', 2.60, 0.259, 0.000, 0.400], // 87
  ['Ra', 2.21, 0.000, 0.490, 0.000], // 88
  ['Ac', 2.15, 0.439, 0.671, 0.980], // 89
  ['Th', 2.06, 0.000, 0.729, 1.000], // 90
  ['Pa', 2.00, 0.000, 0.631, 1.000], // 91
  ['U',  1.96, 0.000, 0.561, 1.000], // 92
  ['Np', 1.90, 0.000, 0.502, 1.000], // 93
  ['Pu', 1.87, 0.000, 0.420, 1.000], // 94
  ['Am', 1.80, 0.329, 0.361, 0.949], // 95
  ['Cm', 1.69, 0.471, 0.361, 0.890], // 96
  ['Bk', 1.68, 0.541, 0.310, 0.890], // 97
  ['Cf', 1.68, 0.631, 0.212, 0.831], // 98
  ['Es', 1.65, 0.702, 0.122, 0.831], // 99
  ['Fm', 1.67, 0.702, 0.122, 0.729], // 100
  ['Md', 1.73, 0.702, 0.051, 0.651], // 101
  ['No', 1.76, 0.741, 0.051, 0.529], // 102
  ['Lr', 1.61, 0.780, 0.000, 0.400], // 103
  ['Rf', 1.57, 0.800, 0.000, 0.349], // 104
  ['Db', 1.49, 0.820, 0.000, 0.310], // 105
  ['Sg', 1.43, 0.851, 0.000, 0.271], // 106
  ['Bh', 1.41, 0.878, 0.000, 0.220], // 107
  ['Hs', 1.34, 0.902, 0.000, 0.180], // 108
  ['Mt', 1.29, 0.922, 0.000, 0.149], // 109
  ['Ds', 1.28, 0.922, 0.000, 0.149], // 110
  ['Rg', 1.21, 0.922, 0.000, 0.149], // 111
  ['Cn', 1.22, 0.922, 0.000, 0.149], // 112
  ['Nh', 1.36, 0.922, 0.000, 0.149], // 113
  ['Fl', 1.43, 0.922, 0.000, 0.149], // 114
  ['Mc', 1.62, 0.922, 0.000, 0.149], // 115
  ['Lv', 1.75, 0.922, 0.000, 0.149], // 116
  ['Ts', 1.65, 0.922, 0.000, 0.149], // 117
  ['Og', 1.57, 0.922, 0.000, 0.149], // 118
];

export const ATOMIC_NUMBERS = new Map();
export const COVALENT_RADII = new Map();
export const JMOL_COLORS = new Map();

ELEMENTS.forEach(([sym, rad, r, g, b], z) => {
  ATOMIC_NUMBERS.set(sym, z);
  COVALENT_RADII.set(sym, rad);
  JMOL_COLORS.set(sym, [r, g, b]);
});

const BALL_SCALE = 0.5;
const FALLBACK_RGB = [0.98, 0.51, 0.45];
const FALLBACK_RADIUS = 0.8;

export function cleanSymbol(raw) {
  if (!raw) return 'X';
  const m = String(raw).trim().match(/^([A-Z][a-z]?)/);
  if (m && ATOMIC_NUMBERS.has(m[1])) return m[1];
  const m2 = String(raw).trim().match(/^([A-Za-z]{1,2})/);
  if (m2) {
    const cap = m2[1][0].toUpperCase() + m2[1].slice(1).toLowerCase();
    if (ATOMIC_NUMBERS.has(cap)) return cap;
    const cap1 = m2[1][0].toUpperCase();
    if (ATOMIC_NUMBERS.has(cap1)) return cap1;
  }
  return 'X';
}

export function atomicNumber(sym) {
  return ATOMIC_NUMBERS.get(cleanSymbol(sym)) ?? 0;
}

export function covalentRadius(sym) {
  return COVALENT_RADII.get(cleanSymbol(sym)) ?? 1.2;
}

function rgbToHls(r, g, b) {
  const maxc = Math.max(r, g, b);
  const minc = Math.min(r, g, b);
  const sumc = maxc + minc;
  const rangec = maxc - minc;
  const l = sumc / 2.0;
  if (minc === maxc) return [0.0, l, 0.0];
  const s = l <= 0.5 ? rangec / sumc : rangec / (2.0 - sumc);
  const rc = (maxc - r) / rangec;
  const gc = (maxc - g) / rangec;
  const bc = (maxc - b) / rangec;
  let h;
  if (r === maxc) h = bc - gc;
  else if (g === maxc) h = 2.0 + rc - bc;
  else h = 4.0 + gc - rc;
  h = ((h / 6.0) % 1.0 + 1.0) % 1.0;
  return [h, l, s];
}

function hueToRgb(m1, m2, hue) {
  hue = ((hue % 1.0) + 1.0) % 1.0;
  if (hue < 1 / 6) return m1 + (m2 - m1) * hue * 6.0;
  if (hue < 0.5) return m2;
  if (hue < 2 / 3) return m1 + (m2 - m1) * (2 / 3 - hue) * 6.0;
  return m1;
}

function hlsToRgb(h, l, s) {
  if (s === 0.0) return [l, l, l];
  const m2 = l <= 0.5 ? l * (1.0 + s) : l + s - l * s;
  const m1 = 2.0 * l - m2;
  return [
    hueToRgb(m1, m2, h + 1 / 3),
    hueToRgb(m1, m2, h),
    hueToRgb(m1, m2, h - 1 / 3),
  ];
}

function rgbToHex([r, g, b]) {
  const f = (c) => Math.min(255, Math.max(0, Math.round(c * 255))).toString(16).padStart(2, '0');
  return `#${f(r)}${f(g)}${f(b)}`;
}

function hexToRgb(hex) {
  const h = String(hex).replace('#', '');
  return [
    parseInt(h.slice(0, 2), 16) / 255,
    parseInt(h.slice(2, 4), 16) / 255,
    parseInt(h.slice(4, 6), 16) / 255,
  ];
}

// VESTA-inspired overrides for notoriously washed-out or clashing Jmol elements
// (e.g. Mg vs lanthanides, pale yellow-greens, overly gray 3d metals).
const VIVID_OVERRIDES = {
  Mg: [0.94, 0.55, 0.18], // VESTA warm orange (distinct from green lanthanides & Ca)
  Ca: [0.35, 0.72, 0.48], // crisp emerald
  Sr: [0.22, 0.65, 0.42],
  Ba: [0.18, 0.56, 0.36],
  Al: [0.56, 0.66, 0.78], // cool steel blue-silver
  Si: [0.82, 0.63, 0.42], // warm ochre
  Ti: [0.52, 0.62, 0.74],
  V:  [0.64, 0.46, 0.74],
  Cr: [0.36, 0.54, 0.78],
  Mn: [0.62, 0.36, 0.74], // deep violet
  Fe: [0.84, 0.44, 0.22], // rust orange
  Co: [0.24, 0.46, 0.84], // VESTA cobalt blue
  Ni: [0.26, 0.70, 0.42],
  Cu: [0.80, 0.46, 0.28],
  Ru: [0.18, 0.58, 0.62], // deep teal
  Sn: [0.46, 0.54, 0.62], // slate
  Sb: [0.62, 0.42, 0.72],
  La: [0.30, 0.70, 0.86],
  Ce: [0.88, 0.76, 0.32],
  Pr: [0.42, 0.74, 0.56],
  Nd: [0.48, 0.42, 0.84], // vivid royal indigo-violet (unmistakable vs Mg)
  Sm: [0.32, 0.74, 0.64],
  Eu: [0.24, 0.68, 0.78],
  Gd: [0.26, 0.60, 0.82],
  Tb: [0.20, 0.72, 0.54],
  Dy: [0.18, 0.64, 0.68],
  Ho: [0.22, 0.76, 0.58],
  Er: [0.28, 0.64, 0.44],
  Tm: [0.24, 0.56, 0.48],
  Yb: [0.34, 0.58, 0.38],
  Lu: [0.24, 0.50, 0.58],
};

function styleBaseRgb(sym) {
  const clean = cleanSymbol(sym);
  if (VIVID_OVERRIDES[clean]) return VIVID_OVERRIDES[clean];
  const rgb = JMOL_COLORS.get(clean) ?? FALLBACK_RGB;
  let [h, l, s] = rgbToHls(rgb[0], rgb[1], rgb[2]);
  if (clean === 'H') return [0.91, 0.92, 0.95];
  if (clean === 'C') return [0.34, 0.36, 0.40];
  if (clean === 'O') return [0.88, 0.22, 0.22];
  if (clean === 'N') return [0.24, 0.42, 0.88];
  if (clean === 'S') return [0.90, 0.78, 0.22];
  // Keep crisp, distinguishable saturation & balanced lightness on both white/dark viewports
  if (s > 0.08) s = Math.min(Math.max(s, 0.42), 0.76);
  l = Math.min(Math.max(l, 0.44), 0.70);
  return hlsToRgb(h, l, s);
}

// Weighted sRGB perceptual distance (redmean metric, normalized ~0..1)
function colorDistance(rgb1, rgb2) {
  const rMean = 0.5 * (rgb1[0] + rgb2[0]);
  const dr = rgb1[0] - rgb2[0];
  const dg = rgb1[1] - rgb2[1];
  const db = rgb1[2] - rgb2[2];
  return Math.sqrt((2 + rMean) * dr * dr + 4 * dg * dg + (3 - rMean) * db * db) / 3.0;
}

// High-contrast crystallographic fallback palette for collision resolution
const DISTINCT_FALLBACK_HEX = [
  '#2e78d2', // cobalt blue
  '#ea7e24', // vivid orange
  '#279b6f', // emerald teal
  '#8452c7', // violet
  '#d9485b', // crimson rose
  '#c79c1c', // ochre gold
  '#1b98b8', // cyan
  '#b84d96', // plum
  '#5a9e2f', // leaf green
  '#5b6d82', // steel slate
  '#c46438', // terracotta
  '#4558b8', // indigo
];

const ANCHOR_ELEMENTS = new Set(['O', 'C', 'N', 'H', 'S', 'F', 'Cl']);

/**
 * Assign base colors to all elements present in a structure, preserving
 * standard chemical colors while automatically separating any two elements
 * whose colors would otherwise look too similar.
 */
export function resolveStructureElementColors(uniqueSymbols) {
  const ordered = [...new Set(uniqueSymbols.map(cleanSymbol))].sort((a, b) => {
    const aa = ANCHOR_ELEMENTS.has(a) ? 0 : 1;
    const ba = ANCHOR_ELEMENTS.has(b) ? 0 : 1;
    if (aa !== ba) return aa - ba;
    return a.localeCompare(b);
  });

  const assignedRgb = [];
  const colorMap = new Map();
  const MIN_DIST = 0.15;

  for (const sym of ordered) {
    let rgb = styleBaseRgb(sym);
    const tooClose = (cand) => assignedRgb.some((prev) => colorDistance(cand, prev) < MIN_DIST);

    if (tooClose(rgb)) {
      let bestRgb = rgb;
      let bestMinD = assignedRgb.reduce((m, prev) => Math.min(m, colorDistance(rgb, prev)), Infinity);
      for (const hex of DISTINCT_FALLBACK_HEX) {
        const cand = hexToRgb(hex);
        const minD = assignedRgb.reduce((m, prev) => Math.min(m, colorDistance(cand, prev)), Infinity);
        if (minD > bestMinD) {
          bestMinD = minD;
          bestRgb = cand;
        }
      }
      rgb = bestRgb;
    }

    assignedRgb.push(rgb);
    colorMap.set(sym, rgbToHex(rgb));
  }

  return colorMap;
}

export function elementColor(sym) {
  return rgbToHex(styleBaseRgb(sym));
}

export function elementVariantColorFromHex(baseHex, k = 0, n = 1) {
  if (n <= 1) return baseHex;
  const rgb = hexToRgb(baseHex);
  let [h, l, s] = rgbToHls(rgb[0], rgb[1], rgb[2]);
  const f = k / (n - 1) - 0.5;
  l = Math.min(Math.max(l + f * 0.16, 0.36), 0.78);
  s = Math.min(Math.max(s + f * 0.12, 0.22), 0.82);
  h = ((h + f * 0.03) % 1.0 + 1.0) % 1.0;
  return rgbToHex(hlsToRgb(h, l, s));
}

export function elementVariantColor(sym, k = 0, n = 1) {
  return elementVariantColorFromHex(elementColor(sym), k, n);
}

export function elementRadius(sym) {
  const r = COVALENT_RADII.get(cleanSymbol(sym));
  if (!r || r <= 0) return FALLBACK_RADIUS;
  return r * BALL_SCALE;
}

export function chemicalFormula(symbols) {
  const counts = new Map();
  for (const s of symbols) counts.set(s, (counts.get(s) || 0) + 1);
  const keys = [...counts.keys()];
  if (counts.has('C')) {
    keys.sort((a, b) => {
      if (a === 'C') return -1;
      if (b === 'C') return 1;
      if (a === 'H') return -1;
      if (b === 'H') return 1;
      return a.localeCompare(b);
    });
  } else {
    keys.sort((a, b) => a.localeCompare(b));
  }
  return keys.map((k) => `${k}${counts.get(k) > 1 ? counts.get(k) : ''}`).join('');
}
