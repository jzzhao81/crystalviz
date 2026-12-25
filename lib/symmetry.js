import { dataset } from './spglib.js';

/**
 * Crystallographic & magnetic symmetry engine:
 * - Nuclear space group detection, primitive cell reduction, Wyckoff refinement
 * - Magnetic space group (MSG) analysis with axial-vector transformation
 *   m' = theta * det(M) * M * m (theta in {+1, -1})
 * - MSG Type I/II/III/IV classification & BNS symbol/number identification
 * - Magnetic primitive cell vs chemical primitive cell reduction
 * - Magnetic Seitz notation, generators, magnetic orbits, magnetic site point group
 * - s/p/d crystal-field orbital splitting
 */

// ---- 3x3 linear algebra helpers -------------------------------------------

export function matMul3(A, B) {
  const C = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      C[i][j] = A[i][0] * B[0][j] + A[i][1] * B[1][j] + A[i][2] * B[2][j];
    }
  }
  return C;
}

export function matTranspose3(A) {
  return [
    [A[0][0], A[1][0], A[2][0]],
    [A[0][1], A[1][1], A[2][1]],
    [A[0][2], A[1][2], A[2][2]],
  ];
}

export function matVec3(A, v) {
  return [
    A[0][0] * v[0] + A[0][1] * v[1] + A[0][2] * v[2],
    A[1][0] * v[0] + A[1][1] * v[1] + A[1][2] * v[2],
    A[2][0] * v[0] + A[2][1] * v[1] + A[2][2] * v[2],
  ];
}

export function vecMat3(v, A) {
  return [
    v[0] * A[0][0] + v[1] * A[1][0] + v[2] * A[2][0],
    v[0] * A[0][1] + v[1] * A[1][1] + v[2] * A[2][1],
    v[0] * A[0][2] + v[1] * A[1][2] + v[2] * A[2][2],
  ];
}

export function matDet3(A) {
  return (
    A[0][0] * (A[1][1] * A[2][2] - A[1][2] * A[2][1]) -
    A[0][1] * (A[1][0] * A[2][2] - A[1][2] * A[2][0]) +
    A[0][2] * (A[1][0] * A[2][1] - A[1][1] * A[2][0])
  );
}

export function matInv3(A) {
  const det = matDet3(A);
  if (Math.abs(det) < 1e-14) throw new Error('Singular 3x3 lattice matrix');
  const id = 1.0 / det;
  return [
    [
      (A[1][1] * A[2][2] - A[1][2] * A[2][1]) * id,
      (A[0][2] * A[2][1] - A[0][1] * A[2][2]) * id,
      (A[0][1] * A[1][2] - A[0][2] * A[1][1]) * id,
    ],
    [
      (A[1][2] * A[2][0] - A[1][0] * A[2][2]) * id,
      (A[0][0] * A[2][2] - A[0][2] * A[2][0]) * id,
      (A[0][2] * A[1][0] - A[0][0] * A[1][2]) * id,
    ],
    [
      (A[1][0] * A[2][1] - A[1][1] * A[2][0]) * id,
      (A[0][1] * A[2][0] - A[0][0] * A[2][1]) * id,
      (A[0][0] * A[1][1] - A[0][1] * A[1][0]) * id,
    ],
  ];
}

export function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function cross3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export function norm3(a) {
  return Math.sqrt(dot3(a, a));
}

export function wrap01(x) {
  let y = x - Math.floor(x);
  if (y < 0) y += 1;
  if (y >= 1 - 1e-9 || Math.abs(y) < 1e-9) y = 0;
  return y;
}

function wrapHalf(x) {
  return x - Math.round(x);
}

function fracDistCart(f1, f2, lattice) {
  const df = [wrapHalf(f1[0] - f2[0]), wrapHalf(f1[1] - f2[1]), wrapHalf(f1[2] - f2[2])];
  const dr = vecMat3(df, lattice);
  return norm3(dr);
}

function isIdentity3(R) {
  return (
    R[0][0] === 1 && R[0][1] === 0 && R[0][2] === 0 &&
    R[1][0] === 0 && R[1][1] === 1 && R[1][2] === 0 &&
    R[2][0] === 0 && R[2][1] === 0 && R[2][2] === 1
  );
}

// ---- Magnetic moment helpers ----------------------------------------------

// Only tolerate roundoff from changing bases. An absolute cutoff could
// identify small opposite moments, or a small moment and zero, as equal.
export function sameMoment(a, b) {
  const error = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  return error <= 1e-12 * Math.max(Math.hypot(...a), Math.hypot(...b));
}

export function hasMagnetism(atoms) {
  if (!atoms || !Array.isArray(atoms.moments)) return false;
  return atoms.moments.some((m) => m && norm3(m) > 1e-4);
}

/**
 * Transform a Cartesian magnetic moment (axial vector) under Cartesian rotation M
 * and time-reversal theta (+1 unitary, -1 anti-unitary):
 *   m' = theta * det(M) * M * m
 */
export function transformAxialMoment(M, theta, m) {
  const det = Math.round(matDet3(M));
  const sign = theta * det;
  const Mm = matVec3(M, m);
  return [sign * Mm[0], sign * Mm[1], sign * Mm[2]];
}

/**
 * Convert crystal-axis moment components [ma, mb, mc] (in Bohr magnetons along
 * unit cell axis unit vectors e1 = a/|a|, e2 = b/|b|, e3 = c/|c|) to Cartesian.
 */
export function crystalAxisToCartMoment(mc, lattice) {
  const e = lattice.map((row) => {
    const n = norm3(row);
    return n > 1e-12 ? row.map((v) => v / n) : [0, 0, 0];
  });
  return [
    mc[0] * e[0][0] + mc[1] * e[1][0] + mc[2] * e[2][0],
    mc[0] * e[0][1] + mc[1] * e[1][1] + mc[2] * e[2][1],
    mc[0] * e[0][2] + mc[1] * e[1][2] + mc[2] * e[2][2],
  ];
}

/**
 * Convert Cartesian magnetic moment back to crystal-axis components [ma, mb, mc]
 * along unit vectors e1 = a/|a|, e2 = b/|b|, e3 = c/|c|.
 */
export function cartToCrystalAxisMoment(mCart, lattice) {
  const E = lattice.map((row) => {
    const n = norm3(row);
    return n > 1e-12 ? row.map((v) => v / n) : [0, 0, 0];
  });
  try {
    const EInv = matInv3(E);
    return vecMat3(mCart, EInv);
  } catch {
    return [...mCart];
  }
}

function opKey(R, t, tr = 1) {
  const tk = t.map((x) => {
    let y = wrap01(x);
    y = Math.round(y * 1000) / 1000;
    if (y >= 1) y = 0;
    return y.toFixed(3);
  });
  return `${R[0].join(',')};${R[1].join(',')};${R[2].join(',')}|${tk.join(',')}|${tr}`;
}

export function findSymmetryDataset(atoms, symprec = 1e-2) {
  const data = dataset(atoms, symprec);
  const pureTranslations = data.translations.filter((_, i) => isIdentity3(data.rotations[i]));
  return { ...data, pureTranslations, centering: detectCentering(pureTranslations) };
}

// The BNS symbol encodes the standard setting, including prime placement.
// Project screws and glides onto their point operations. Anti-translations
// in a type IV group project to pure time reversal.
function magneticPointGroup(symbol, type) {
  let point = symbol.replace(/^[A-Z](_[A-Za-z])?/, '').replace(/_\d/g, '').replace(/[abcden]/g, 'm');
  // Normalize oriented trigonal placeholders (e.g. 31m' -> 3m', -31m1' -> -3m1', 3m'1 -> 3m')
  point = point.replace(/^(-?3)1([2m])/, '$1$2').replace(/^(-?3[2m]'?)1(?!')/, '$1');
  return type === 'IV' ? point + "1'" : point;
}

// Cartesian moment tolerance in μB for symmetry search.
export const MAGNETIC_TOL = 1e-4;

export function findMagneticSymmetryDataset(atoms, symprec = 1e-2, magprec = MAGNETIC_TOL) {
  const nuclear = findSymmetryDataset(atoms, symprec);
  const { lattice, fracs, moments } = atoms;
  const n = fracs.length;
  const data = dataset(atoms, symprec, magprec);
  const {
    rotations: magRotations, translations: magTranslations, timeReversals,
    equivalentAtoms, type: msgType,
  } = data;
  const unitaryPureTranslations = [];
  const antiTranslations = [];
  magRotations.forEach((rotation, i) => {
    if (!isIdentity3(rotation)) return;
    const list = timeReversals[i] === 1 ? unitaryPureTranslations : antiTranslations;
    list.push(magTranslations[i]);
  });
  const unitaryCount = timeReversals.filter(x => x === 1).length;
  const antiCount = timeReversals.length - unitaryCount;
  const LT = matTranspose3(lattice);
  const LTi = matInv3(LT);
  const magPG = magneticPointGroup(data.symbol, msgType);
  const magSiteSyms = [];
  for (let i = 0; i < n; i++) {
    const fi = fracs[i];
    const siteOps = [];
    for (let opIdx = 0; opIdx < magRotations.length; opIdx++) {
      const Rfi = matVec3(magRotations[opIdx], fi);
      const d = [
        wrapHalf(Rfi[0] + magTranslations[opIdx][0] - fi[0]),
        wrapHalf(Rfi[1] + magTranslations[opIdx][1] - fi[1]),
        wrapHalf(Rfi[2] + magTranslations[opIdx][2] - fi[2]),
      ];
      if (norm3(vecMat3(d, lattice)) <= Math.max(symprec, 1e-3)) {
        siteOps.push({
          M: matMul3(matMul3(LT, magRotations[opIdx]), LTi),
          tr: timeReversals[opIdx],
        });
      }
    }
    magSiteSyms.push(identifyMagneticPointGroup(siteOps));
  }

  // Total net moment & ordering classification
  const totalMoment = [0, 0, 0];
  const nonzeroMoments = [];
  for (const m of moments) {
    totalMoment[0] += m[0];
    totalMoment[1] += m[1];
    totalMoment[2] += m[2];
    if (norm3(m) > 1e-4) nonzeroMoments.push(m);
  }
  const totalMag = norm3(totalMoment);
  const ordering = classifyMagneticOrdering(nonzeroMoments, totalMag, msgType);

  const centering = detectCentering(unitaryPureTranslations);
  const typeLabels = {
    I: 'I 类（费多罗夫群 / 无时间反演）',
    II: 'II 类（灰群）',
    III: 'III 类（黑白群 / 磁胞=化学胞）',
    IV: 'IV 类（黑白群 / 含反平移超胞）',
  };

  return {
    hasMagnetism: hasMagnetism(atoms),
    primitive: data.primitive,
    nuclear,
    rotations: magRotations,
    translations: magTranslations,
    timeReversals,
    equivalentAtoms,
    unitaryPureTranslations,
    antiTranslations,
    centering,
    magneticSpacegroup: {
      type: msgType,
      type_label: typeLabels[msgType],
      bns_symbol: data.symbol,
      bns_number: data.number,
      uni_number: data.uni,
      ignored_weak_moments: data.ignoredWeakMoments,
      source_bns: atoms.meta?.momentsEdited ? null : atoms.meta?.magneticSpacegroup,
      magnetic_point_group: magPG,
      ordering,
      total_moment: totalMoment.map((v) => Math.round(v * 1e4) / 1e4),
      total_moment_mag: Math.round(totalMag * 1e4) / 1e4,
      unitary_order: unitaryCount,
      antiunitary_order: antiCount,
    },
    wyckoffs: nuclear.wyckoffs,
    siteSyms: nuclear.siteSyms,
    magSiteSyms,
  };
}

// Bound on |sin(angle)| between a moment and the reference axis.
export const COLLINEAR_TOL = 1e-5;

function classifyMagneticOrdering(nonzeroMoments, totalMag, msgType) {
  if (!nonzeroMoments.length) return '非磁';
  const units = nonzeroMoments.map((m) => {
    const n = norm3(m);
    return [m[0] / n, m[1] / n, m[2] / n];
  });

  // Check collinearity: all nonzero moments parallel or antiparallel to first
  const u0 = units[0];
  let collinear = true;
  let allSameDir = true;
  let bestCross = [0, 0, 0];
  let bestCrossN = 0;

  for (let i = 1; i < units.length; i++) {
    const c = cross3(u0, units[i]);
    const cn = norm3(c);
    if (cn > bestCrossN) {
      bestCrossN = cn;
      bestCross = c;
    }
    if (cn > COLLINEAR_TOL) {
      collinear = false;
      allSameDir = false;
    } else if (dot3(u0, units[i]) < 0) {
      allSameDir = false;
    }
  }

  if (collinear) {
    if (allSameDir) return '铁磁 (FM)';
    if (totalMag < 1e-2) {
      return msgType === 'IV' ? '共线反铁磁 (AFM · 超胞)' : '共线反铁磁 (AFM)';
    }
    return '亚铁磁 (FiM)';
  }

  // Non-collinear: test coplanarity against plane defined by u0 and most-orthogonal partner
  const planeNormal = bestCross.map((v) => v / bestCrossN);
  let coplanar = true;
  for (let i = 0; i < units.length; i++) {
    if (Math.abs(dot3(units[i], planeNormal)) > 2e-2) {
      coplanar = false;
      break;
    }
  }

  if (totalMag < 1e-2) {
    return coplanar
      ? '共面反铁磁 (Coplanar AFM)'
      : '非共线非共面反铁磁 (Non-coplanar AFM)';
  }
  return coplanar
    ? '共面倾斜磁序 (Coplanar Canted)'
    : '非共面倾斜磁序 (Non-coplanar Canted)';
}

function identifyMagneticPointGroup(opsWithTr) {
  if (!opsWithTr.length) return '1';
  const allCart = [];
  const unitaryCart = [];
  const seenAll = new Set();
  const seenU = new Set();
  let hasPureTR = false;

  for (const { M, tr } of opsWithTr) {
    const mk = M.flat().map((v) => Math.round(v * 100)).join(',');
    const isI =
      Math.abs(M[0][0] - 1) < 1e-3 && Math.abs(M[1][1] - 1) < 1e-3 && Math.abs(M[2][2] - 1) < 1e-3 &&
      Math.abs(M[0][1]) < 1e-3 && Math.abs(M[0][2]) < 1e-3 && Math.abs(M[1][2]) < 1e-3;
    if (isI && tr === -1) hasPureTR = true;
    if (!seenAll.has(mk)) {
      seenAll.add(mk);
      allCart.push(M);
    }
    if (tr === 1 && !seenU.has(mk)) {
      seenU.add(mk);
      unitaryCart.push(M);
    }
  }

  const G = identifyPointGroup(allCart);
  if (hasPureTR) return `${G}1'`;
  const H = identifyPointGroup(unitaryCart);
  if (H === G) return G;

  // Standard Halving-subgroup Magnetic Point Group Lookup (G | H -> MPG)
  const mpgTable = {
    '-1|1': "-1'",
    '2|1': "2'",
    'm|1': "m'",
    '2/m|2': "2/m'",
    '2/m|m': "2'/m",
    '2/m|-1': "2'/m'",
    '222|2': "2'2'2",
    'mm2|2': "m'm'2",
    'mm2|m': "m'm2'",
    'mmm|222': "m'm'm'",
    'mmm|mm2': "mmm'",
    'mmm|2/m': "m'm'm",
    '4|2': "4'",
    '-4|2': "-4'",
    '4/m|4': "4/m'",
    '4/m|-4': "4'/m'",
    '4/m|2/m': "4'/m",
    '422|4': "42'2'",
    '422|222': "4'22'",
    '4mm|4': "4m'm'",
    '4mm|mm2': "4'mm'",
    '-42m|-4': "-42'm'",
    '-42m|222': "-4'2m'",
    '-42m|mm2': "-4'2'm",
    '4/mmm|4/m': "4/mm'm'",
    '4/mmm|422': "4/m'm'm'",
    '4/mmm|4mm': "4/m'mm",
    '4/mmm|-42m': "4'/m'm'm",
    '4/mmm|mmm': "4'/mmm'",
    '-3|3': "-3'",
    '32|3': "32'",
    '3m|3': "3m'",
    '-3m|-3': "-3m'",
    '-3m|32': "-3'm'",
    '-3m|3m': "-3'm",
    '6|3': "6'",
    '-6|3': "-6'",
    '6/m|6': "6/m'",
    '6/m|-6': "6'/m'",
    '6/m|-3': "6'/m",
    '622|6': "62'2'",
    '622|32': "6'22'",
    '6mm|6': "6m'm'",
    '6mm|3m': "6'mm'",
    '-6m2|-6': "-6m'2'",
    '-6m2|32': "-6'm'2",
    '-6m2|3m': "-6'm2'",
    '6/mmm|6/m': "6/mm'm'",
    '6/mmm|622': "6/m'm'm'",
    '6/mmm|6mm': "6/m'mm",
    '6/mmm|-6m2': "6'/m'm'm",
    '6/mmm|-3m': "6'/mmm'",
    'm-3|23': "m'-3'",
    '432|23': "4'32'",
    '-43m|23': "-4'3m'",
    'm-3m|432': "m'-3'm'",
    'm-3m|-43m': "m'-3'm",
    'm-3m|m-3': "m-3m'",
  };
  return mpgTable[`${G}|${H}`] || `${G} (${H})`;
}

// ---- Centering & General Sublattice Primitive Reduction -------------------

function hasTrans(pureTranslations, target, tol = 2e-2) {
  return pureTranslations.some(
    (t) =>
      Math.abs(wrapHalf(t[0] - target[0])) < tol &&
      Math.abs(wrapHalf(t[1] - target[1])) < tol &&
      Math.abs(wrapHalf(t[2] - target[2])) < tol
  );
}

function detectCentering(pureTranslations) {
  const m = pureTranslations.length;
  if (m === 1) return 'P';
  if (
    m === 4 &&
    hasTrans(pureTranslations, [0, 0.5, 0.5]) &&
    hasTrans(pureTranslations, [0.5, 0, 0.5]) &&
    hasTrans(pureTranslations, [0.5, 0.5, 0])
  ) {
    return 'F';
  }
  if (m === 2 && hasTrans(pureTranslations, [0.5, 0.5, 0.5])) return 'I';
  if (m === 2 && hasTrans(pureTranslations, [0.5, 0.5, 0])) return 'C';
  if (m === 2 && hasTrans(pureTranslations, [0, 0.5, 0.5])) return 'A';
  if (m === 2 && hasTrans(pureTranslations, [0.5, 0, 0.5])) return 'B';
  if (
    m === 3 &&
    ((hasTrans(pureTranslations, [2 / 3, 1 / 3, 1 / 3]) &&
      hasTrans(pureTranslations, [1 / 3, 2 / 3, 2 / 3])) ||
      (hasTrans(pureTranslations, [1 / 3, 2 / 3, 1 / 3]) &&
        hasTrans(pureTranslations, [2 / 3, 1 / 3, 2 / 3])))
  ) {
    return 'R';
  }
  return 'P';
}

export function primitiveTransformMatrix(centering, pureTranslations, lattice = null, primitive = null) {
  if (centering === 'F') {
    return [
      [0.0, 0.5, 0.5],
      [0.5, 0.0, 0.5],
      [0.5, 0.5, 0.0],
    ];
  }
  if (centering === 'I') {
    return [
      [-0.5, 0.5, 0.5],
      [0.5, -0.5, 0.5],
      [0.5, 0.5, -0.5],
    ];
  }
  if (centering === 'C') {
    return [
      [0.5, -0.5, 0.0],
      [0.5, 0.5, 0.0],
      [0.0, 0.0, 1.0],
    ];
  }
  if (centering === 'A') {
    return [
      [1.0, 0.0, 0.0],
      [0.0, 0.5, -0.5],
      [0.0, 0.5, 0.5],
    ];
  }
  if (centering === 'B') {
    return [
      [0.5, 0.0, 0.5],
      [0.0, 1.0, 0.0],
      [-0.5, 0.0, 0.5],
    ];
  }
  if (centering === 'R') {
    if (hasTrans(pureTranslations, [2 / 3, 1 / 3, 1 / 3])) {
      return [
        [2 / 3, 1 / 3, 1 / 3],
        [-1 / 3, 1 / 3, 1 / 3],
        [-1 / 3, -2 / 3, 1 / 3],
      ];
    }
    return [
      [1 / 3, 2 / 3, 1 / 3],
      [-2 / 3, -1 / 3, 1 / 3],
      [1 / 3, -1 / 3, 1 / 3],
    ];
  }

  // Nonstandard supercells require the translation lattice found by spglib.
  if (pureTranslations.length > 1 && primitive) return matMul3(primitive, matInv3(lattice));
  return null;
}

function cellTransform(atoms, ds) {
  const translations = ds.unitaryPureTranslations ?? ds.pureTranslations;
  return primitiveTransformMatrix(ds.centering, translations, atoms.lattice, ds.primitive);
}

function reduceAtomsByTransform(atoms, P, symprec, { keepMoments = true, centering = 'P' } = {}) {
  if (!P) {
    const out = cloneAtoms(atoms);
    if (!keepMoments) out.moments = out.symbols.map(() => [0, 0, 0]);
    return out;
  }

  const primLat = matMul3(P, atoms.lattice);
  const PInv = matInv3(P);
  const newSymbols = [];
  const newFracs = [];
  const newWyckoffs = [];
  const newMoments = [];
  const sourceIndices = [];

  for (let i = 0; i < atoms.symbols.length; i++) {
    const fp = vecMat3(atoms.fracs[i], PInv).map(wrap01);
    let dup = false;
    for (let j = 0; j < newFracs.length; j++) {
      if (
        newSymbols[j] === atoms.symbols[i] &&
        fracDistCart(fp, newFracs[j], primLat) <= symprec
      ) {
        sourceIndices[j].push(i);
        dup = true;
        break;
      }
    }
    if (!dup) {
      sourceIndices.push([i]);
      newSymbols.push(atoms.symbols[i]);
      newFracs.push(fp);
      newWyckoffs.push(atoms.wyckoffs ? atoms.wyckoffs[i] : '?');
      const m = atoms.moments && atoms.moments[i] ? [...atoms.moments[i]] : [0, 0, 0];
      newMoments.push(keepMoments ? m : [0, 0, 0]);
    }
  }

  return {
    lattice: primLat,
    symbols: newSymbols,
    fracs: newFracs,
    wyckoffs: newWyckoffs,
    moments: newMoments,
    sourceIndices,
    meta: {
      ...atoms.meta,
      centering,
      conventionalLattice: atoms.lattice,
    },
  };
}

export function standardizedAtoms(atoms, toPrimitive = false, symprec = 1e-2) {
  return standardizedMagneticAtoms(atoms, toPrimitive ? 'primitive' : 'conventional', symprec);
}

export function standardizedMagneticAtoms(atoms, mode = 'conventional', symprec = 1e-2) {
  if (mode === 'conventional' || mode === 'input') return cloneAtoms(atoms);
  // Only the explicit chemical view discards moments below the symmetry tolerance.
  const keepMoments = mode !== 'chemical_primitive';
  const ds = keepMoments && hasMagnetism(atoms)
    ? findMagneticSymmetryDataset(atoms, symprec)
    : findSymmetryDataset(atoms, symprec);
  return reduceAtomsByTransform(atoms, cellTransform(atoms, ds), symprec, { keepMoments, centering: ds.centering });
}

export function primitiveLatticeInFrame(atoms, symprec = 1e-2, ds = null) {
  ds ??= hasMagnetism(atoms) ? findMagneticSymmetryDataset(atoms, symprec) : findSymmetryDataset(atoms, symprec);
  const P = cellTransform(atoms, ds);
  return P ? matMul3(P, atoms.lattice) : atoms.lattice.map(row => [...row]);
}

export function cloneAtoms(atoms) {
  return {
    lattice: atoms.lattice.map((r) => [...r]),
    sourceIndices: atoms.sourceIndices,
    symbols: [...atoms.symbols],
    fracs: atoms.fracs.map((f) => [...f]),
    wyckoffs: atoms.wyckoffs ? [...atoms.wyckoffs] : undefined,
    moments: atoms.moments
      ? atoms.moments.map((m) => (m ? [...m] : [0, 0, 0]))
      : atoms.symbols.map(() => [0, 0, 0]),
    meta: atoms.meta ? { ...atoms.meta } : {},
  };
}

export function symmetrizedAtoms(atoms, symprec = 1e-2) {
  const ds = findSymmetryDataset(atoms, symprec);
  const { rotations, translations } = ds;
  if (!rotations || rotations.length <= 1) return cloneAtoms(atoms);

  const n = atoms.symbols.length;
  const accum = Array.from({ length: n }, () => [0, 0, 0]);
  const counts = new Array(n).fill(0);

  for (let opIdx = 0; opIdx < rotations.length; opIdx++) {
    const R = rotations[opIdx];
    const t = translations[opIdx];
    for (let i = 0; i < n; i++) {
      const Rfi = matVec3(R, atoms.fracs[i]);
      const q = [Rfi[0] + t[0], Rfi[1] + t[1], Rfi[2] + t[2]];
      let bestJ = i;
      let bestD = Infinity;
      for (let j = 0; j < n; j++) {
        if (atoms.symbols[j] !== atoms.symbols[i]) continue;
        const d = fracDistCart(q, atoms.fracs[j], atoms.lattice);
        if (d < bestD) {
          bestD = d;
          bestJ = j;
        }
      }
      const pj = atoms.fracs[bestJ];
      accum[bestJ][0] += q[0] - Math.round(q[0] - pj[0]);
      accum[bestJ][1] += q[1] - Math.round(q[1] - pj[1]);
      accum[bestJ][2] += q[2] - Math.round(q[2] - pj[2]);
      counts[bestJ] += 1;
    }
  }

  const out = cloneAtoms(atoms);
  out.fracs = accum.map((a, i) =>
    counts[i] > 0 ? a.map((v) => wrap01(v / counts[i])) : [...atoms.fracs[i]]
  );
  return out;
}

// ---- Exact 32 crystallographic point group identification ------------------

function classifyCartOp(M) {
  const det = Math.round(matDet3(M));
  const tr = M[0][0] + M[1][1] + M[2][2];
  const trInt = Math.round(tr);
  if (det === 1) {
    const orderMap = { 3: 1, 2: 6, 1: 4, 0: 3, '-1': 2 };
    const n = orderMap[String(trInt)] ?? 0;
    return { det: 1, tr, kind: `C${n}`, n, axis: n > 1 ? eigenAxis(M, 1) : null, M };
  }
  const impMap = {
    '-3': ['i', 2],
    '1': ['m', 2],
    '-1': ['-4', 4],
    '0': ['-3', 6],
    '-2': ['-6', 6],
  };
  const [kind, n] = impMap[String(trInt)] ?? ['?', 0];
  return { det: -1, tr, kind, n, axis: kind === 'i' ? null : eigenAxis(M, -1), M };
}

function eigenAxis(M, target) {
  const A = [
    [M[0][0] - target, M[0][1], M[0][2]],
    [M[1][0], M[1][1] - target, M[1][2]],
    [M[2][0], M[2][1], M[2][2] - target],
  ];
  let best = null;
  let bestN = 0;
  for (const [i, j] of [[0, 1], [0, 2], [1, 2]]) {
    const c = cross3(A[i], A[j]);
    const cn = norm3(c);
    if (cn > bestN) {
      bestN = cn;
      best = c;
    }
  }
  if (!best || bestN < 1e-7) return null;
  let a = best.map((x) => x / bestN);
  for (const c of a) {
    if (Math.abs(c) > 1e-6) {
      if (c < 0) a = a.map((x) => -x);
      break;
    }
  }
  return a;
}

export function identifyPointGroup(opsCart) {
  const infos = opsCart.map(classifyCartOp);
  const order = infos.length;
  const hasInv = infos.some((c) => c.kind === 'i');
  const nC2 = infos.filter((c) => c.kind === 'C2').length;
  const nC3 = infos.filter((c) => c.kind === 'C3').length;
  const nC4 = infos.filter((c) => c.kind === 'C4').length;
  const nC6 = infos.filter((c) => c.kind === 'C6').length;
  const nM = infos.filter((c) => c.kind === 'm').length;
  const nS4 = infos.filter((c) => c.kind === '-4').length;
  const nS6 = infos.filter((c) => c.kind === '-6').length;

  if (nC3 >= 8) {
    if (order === 48) return 'm-3m';
    if (order === 24 && hasInv) return 'm-3';
    if (order === 24 && nC4 === 6) return '432';
    if (order === 24 && nS4 === 6) return '-43m';
    if (order === 12) return '23';
  }
  if (nC6 >= 2) {
    if (order === 24 && hasInv) return '6/mmm';
    if (order === 12 && hasInv) return '6/m';
    if (order === 12 && nM === 6) return '6mm';
    if (order === 12 && nC2 === 7) return '622';
    if (order === 6) return '6';
  }
  if (nS6 >= 2) {
    if (order === 12) return '-6m2';
    if (order === 6) return '-6';
  }
  if (nC4 >= 2) {
    if (order === 16 && hasInv) return '4/mmm';
    if (order === 8 && hasInv) return '4/m';
    if (order === 8 && nM === 4) return '4mm';
    if (order === 8 && nC2 === 5) return '422';
    if (order === 4) return '4';
  }
  if (nS4 >= 2) {
    if (order === 8) return '-42m';
    if (order === 4) return '-4';
  }
  if (nC3 >= 2) {
    if (order === 12 && hasInv) return '-3m';
    if (order === 6 && hasInv) return '-3';
    if (order === 6 && nM === 3) return '3m';
    if (order === 6 && nC2 === 3) return '32';
    if (order === 3) return '3';
  }
  if (order === 8 && hasInv && nC2 === 3) return 'mmm';
  if (order === 4 && nC2 === 3) return '222';
  if (order === 4 && nC2 === 1 && nM === 2) return 'mm2';
  if (order === 4 && hasInv && nC2 === 1 && nM === 1) return '2/m';
  if (order === 2 && nC2 === 1) return '2';
  if (order === 2 && nM === 1) return 'm';
  if (order === 2 && hasInv) return '-1';
  return '1';
}

// ---- Seitz notation (including magnetic time-reversal ') & generators -----

const PROPER_SYM = { 3: '1', 2: '6', 1: '4', 0: '3', '-1': '2' };
const IMPROPER_SYM = { '-3': '-1', '-2': '-6', '-1': '-4', 0: '-3', 1: 'm' };

function gcd(a, b) {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b !== 0) {
    const tmp = b;
    b = a % b;
    a = tmp;
  }
  return a || 1;
}

function fmtFrac(x) {
  const y = wrap01(x);
  if (Math.abs(y) < 1e-4 || Math.abs(y - 1) < 1e-4) return '0';
  for (const d of [2, 3, 4, 6, 8, 12]) {
    const n = Math.round(y * d);
    if (Math.abs(y - n / d) < 1e-4) {
      const g = gcd(n, d);
      return `${n / g}/${d / g}`;
    }
  }
  return y.toFixed(3);
}

function integerAxis(R, target) {
  const a = eigenAxis(R, target);
  if (!a) return null;
  const nz = a.map(Math.abs).filter((v) => v > 1e-5);
  if (!nz.length) return null;
  const minVal = Math.min(...nz);
  let vi = a.map((v) => Math.round(v / minVal));
  const g = gcd(gcd(vi[0], vi[1]), vi[2]);
  vi = vi.map((v) => Math.round(v / g));
  for (const c of vi) {
    if (c !== 0) {
      if (c < 0) vi = vi.map((x) => -x);
      break;
    }
  }
  return vi;
}

function fmtAxis(ax) {
  if (ax.every((c) => c >= 0 && c <= 1)) return `[${ax.join('')}]`;
  return `[${ax.join(' ')}]`;
}

export function rotationSymbol(R, tr = 1) {
  const det = Math.round(matDet3(R));
  const trace = Math.round(R[0][0] + R[1][1] + R[2][2]);
  const typ = det === 1 ? (PROPER_SYM[String(trace)] || '?') : (IMPROPER_SYM[String(trace)] || '?');
  const prime = tr === -1 ? "'" : '';
  if (typ === '1' || typ === '-1') return `${typ}${prime}`;
  const ax = integerAxis(R, det === 1 ? 1 : -1);
  return ax ? `${typ}${prime} ${fmtAxis(ax)}` : `${typ}${prime}`;
}

export function seitzSymbol(R, t, tr = 1) {
  let sym = rotationSymbol(R, tr);
  const parts = t.map(fmtFrac);
  if (parts.some((p) => p !== '0')) sym += ` +(${parts.join(',')})`;
  return sym;
}

function composeOp(a, b) {
  const R = matMul3(a.R, b.R);
  const Rab = matVec3(a.R, b.t);
  const t = [wrap01(Rab[0] + a.t[0]), wrap01(Rab[1] + a.t[1]), wrap01(Rab[2] + a.t[2])];
  return { R, t, tr: a.tr * b.tr };
}

function groupClosure(gens) {
  const id = { R: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0, 0, 0], tr: 1 };
  const elements = new Map();
  const queue = [id];
  elements.set(opKey(id.R, id.t, 1), id);

  for (const g of gens) {
    const k = opKey(g.R, g.t, g.tr);
    if (!elements.has(k)) {
      elements.set(k, g);
      queue.push(g);
    }
  }
  let head = 0;
  while (head < queue.length && elements.size < 512) {
    const x = queue[head++];
    for (const g of gens) {
      const p = composeOp(x, g);
      const k = opKey(p.R, p.t, p.tr);
      if (!elements.has(k)) {
        elements.set(k, p);
        queue.push(p);
      }
    }
  }
  return new Set(elements.keys());
}

function findGenerators(rotations, translations, timeReversals) {
  const ops = rotations.map((R, i) => ({
    R,
    t: translations[i],
    tr: timeReversals ? timeReversals[i] : 1,
  }));
  const allKeys = new Set(ops.map((o) => opKey(o.R, o.t, o.tr)));
  const gens = [];
  let generated = groupClosure([]);

  for (let i = 0; i < ops.length; i++) {
    if (generated.has(opKey(ops[i].R, ops[i].t, ops[i].tr))) continue;
    gens.push(i);
    generated = groupClosure(gens.map((j) => ops[j]));
    if (generated.size >= allKeys.size) break;
  }
  return gens;
}

export function symmetryOperations(atoms, symprec = 1e-2) {
  if (hasMagnetism(atoms)) {
    const mag = findMagneticSymmetryDataset(atoms, symprec);
    const gens = findGenerators(mag.rotations, mag.translations, mag.timeReversals);
    return {
      is_magnetic: true,
      magnetic_spacegroup: mag.magneticSpacegroup,
      order: mag.rotations.length,
      unitary_order: mag.magneticSpacegroup.unitary_order,
      antiunitary_order: mag.magneticSpacegroup.antiunitary_order,
      operations: mag.rotations.map((R, i) => seitzSymbol(R, mag.translations[i], mag.timeReversals[i])),
      generators: gens.map((i) => seitzSymbol(mag.rotations[i], mag.translations[i], mag.timeReversals[i])),
    };
  }
  const ds = findSymmetryDataset(atoms, symprec);
  const gens = findGenerators(ds.rotations, ds.translations);
  return {
    is_magnetic: false,
    order: ds.rotations.length,
    operations: ds.rotations.map((R, i) => seitzSymbol(R, ds.translations[i], 1)),
    generators: gens.map((i) => seitzSymbol(ds.rotations[i], ds.translations[i], 1)),
  };
}

export function inequivalentAtoms(atoms, symprec = 1e-2) {
  const magnetic = hasMagnetism(atoms);
  const ds = magnetic ? findMagneticSymmetryDataset(atoms, symprec) : findSymmetryDataset(atoms, symprec);
  const order = [];
  const classes = new Map();

  for (let i = 0; i < atoms.symbols.length; i++) {
    const rep = ds.equivalentAtoms[i];
    if (!classes.has(rep)) {
      const m = atoms.moments && atoms.moments[rep] ? atoms.moments[rep] : [0, 0, 0];
      classes.set(rep, {
        rep_index: rep,
        element: atoms.symbols[rep],
        wyckoff: ds.wyckoffs[rep] || '?',
        site_symmetry: magnetic ? (ds.magSiteSyms[rep] || '?') : (ds.siteSyms[rep] || '?'),
        frac: atoms.fracs[rep].map((x) => Math.round(x * 1e4) / 1e4),
        moment_mag: Math.round(norm3(m) * 1000) / 1000,
        members: [],
      });
      order.push(rep);
    }
    classes.get(rep).members.push(i);
  }

  const result = order.map((rep) => {
    const c = classes.get(rep);
    c.count = c.members.length;
    return c;
  });

  return {
    is_magnetic: magnetic,
    count: order.length,
    natoms: atoms.symbols.length,
    classes: result,
  };
}

// ---- Crystal-field orbital splitting (s/p/d) ------------------------------

const SCHOENFLIES = {
  '1': 'C1', '-1': 'Ci', '2': 'C2', m: 'Cs', '2/m': 'C2h', '222': 'D2',
  mm2: 'C2v', mmm: 'D2h', '4': 'C4', '-4': 'S4', '4/m': 'C4h', '422': 'D4',
  '4mm': 'C4v', '-42m': 'D2d', '4/mmm': 'D4h', '3': 'C3', '-3': 'S6', '32': 'D3',
  '3m': 'C3v', '-3m': 'D3d', '6': 'C6', '-6': 'C3h', '6/m': 'C6h', '622': 'D6',
  '6mm': 'C6v', '-6m2': 'D3h', '6/mmm': 'D6h', '23': 'T', 'm-3': 'Th',
  '432': 'O', '-43m': 'Td', 'm-3m': 'Oh',
};

const ORBITAL_TABLE = {
  '1': { s: [['A', ['s']]], p: [['A', ['px']], ['A', ['py']], ['A', ['pz']]], d: [['A', ['dz²']], ['A', ['dx²-y²']], ['A', ['dxy']], ['A', ['dxz']], ['A', ['dyz']]] },
  '-1': { s: [['Ag', ['s']]], p: [['Au', ['px']], ['Au', ['py']], ['Au', ['pz']]], d: [['Ag', ['dz²']], ['Ag', ['dx²-y²']], ['Ag', ['dxy']], ['Ag', ['dxz']], ['Ag', ['dyz']]] },
  '2': { s: [['A', ['s']]], p: [['A', ['pz']], ['B', ['px']], ['B', ['py']]], d: [['A', ['dz²']], ['A', ['dx²-y²']], ['A', ['dxy']], ['B', ['dxz']], ['B', ['dyz']]] },
  m: { s: [['A′', ['s']]], p: [['A′', ['px']], ['A′', ['py']], ['A″', ['pz']]], d: [['A′', ['dz²']], ['A′', ['dx²-y²']], ['A′', ['dxy']], ['A″', ['dxz']], ['A″', ['dyz']]] },
  '2/m': { s: [['Ag', ['s']]], p: [['Au', ['pz']], ['Bu', ['px']], ['Bu', ['py']]], d: [['Ag', ['dz²']], ['Ag', ['dx²-y²']], ['Ag', ['dxy']], ['Bg', ['dxz']], ['Bg', ['dyz']]] },
  '222': { s: [['A', ['s']]], p: [['B1', ['pz']], ['B2', ['py']], ['B3', ['px']]], d: [['A', ['dz²']], ['A', ['dx²-y²']], ['B1', ['dxy']], ['B2', ['dxz']], ['B3', ['dyz']]] },
  mm2: { s: [['A1', ['s']]], p: [['A1', ['pz']], ['B1', ['px']], ['B2', ['py']]], d: [['A1', ['dz²']], ['A1', ['dx²-y²']], ['A2', ['dxy']], ['B1', ['dxz']], ['B2', ['dyz']]] },
  mmm: { s: [['Ag', ['s']]], p: [['B1u', ['pz']], ['B2u', ['py']], ['B3u', ['px']]], d: [['Ag', ['dz²']], ['Ag', ['dx²-y²']], ['B1g', ['dxy']], ['B2g', ['dxz']], ['B3g', ['dyz']]] },
  '4': { s: [['A', ['s']]], p: [['A', ['pz']], ['E', ['px', 'py']]], d: [['A', ['dz²']], ['B', ['dx²-y²']], ['B', ['dxy']], ['E', ['dxz', 'dyz']]] },
  '-4': { s: [['A', ['s']]], p: [['B', ['pz']], ['E', ['px', 'py']]], d: [['A', ['dz²']], ['B', ['dx²-y²']], ['B', ['dxy']], ['E', ['dxz', 'dyz']]] },
  '4/m': { s: [['Ag', ['s']]], p: [['Au', ['pz']], ['Eu', ['px', 'py']]], d: [['Ag', ['dz²']], ['Bg', ['dx²-y²']], ['Bg', ['dxy']], ['Eg', ['dxz', 'dyz']]] },
  '422': { s: [['A1', ['s']]], p: [['A2', ['pz']], ['E', ['px', 'py']]], d: [['A1', ['dz²']], ['B1', ['dx²-y²']], ['B2', ['dxy']], ['E', ['dxz', 'dyz']]] },
  '4mm': { s: [['A1', ['s']]], p: [['A1', ['pz']], ['E', ['px', 'py']]], d: [['A1', ['dz²']], ['B1', ['dx²-y²']], ['B2', ['dxy']], ['E', ['dxz', 'dyz']]] },
  '-42m': { s: [['A1', ['s']]], p: [['B2', ['pz']], ['E', ['px', 'py']]], d: [['A1', ['dz²']], ['B1', ['dx²-y²']], ['B2', ['dxy']], ['E', ['dxz', 'dyz']]] },
  '4/mmm': { s: [['A1g', ['s']]], p: [['A2u', ['pz']], ['Eu', ['px', 'py']]], d: [['A1g', ['dz²']], ['B1g', ['dx²-y²']], ['B2g', ['dxy']], ['Eg', ['dxz', 'dyz']]] },
  '3': { s: [['A', ['s']]], p: [['A', ['pz']], ['E', ['px', 'py']]], d: [['A', ['dz²']], ['E', ['dx²-y²', 'dxy']], ['E', ['dxz', 'dyz']]] },
  '-3': { s: [['Ag', ['s']]], p: [['Au', ['pz']], ['Eu', ['px', 'py']]], d: [['Ag', ['dz²']], ['Eg', ['dx²-y²', 'dxy']], ['Eg', ['dxz', 'dyz']]] },
  '32': { s: [['A1', ['s']]], p: [['A2', ['pz']], ['E', ['px', 'py']]], d: [['A1', ['dz²']], ['E', ['dx²-y²', 'dxy']], ['E', ['dxz', 'dyz']]] },
  '3m': { s: [['A1', ['s']]], p: [['A1', ['pz']], ['E', ['px', 'py']]], d: [['A1', ['dz²']], ['E', ['dx²-y²', 'dxy']], ['E', ['dxz', 'dyz']]] },
  '-3m': { s: [['A1g', ['s']]], p: [['A2u', ['pz']], ['Eu', ['px', 'py']]], d: [['A1g', ['dz²']], ['Eg', ['dx²-y²', 'dxy']], ['Eg', ['dxz', 'dyz']]] },
  '6': { s: [['A', ['s']]], p: [['A', ['pz']], ['E1', ['px', 'py']]], d: [['A', ['dz²']], ['E1', ['dxz', 'dyz']], ['E2', ['dx²-y²', 'dxy']]] },
  '-6': { s: [['A′', ['s']]], p: [['A″', ['pz']], ['E′', ['px', 'py']]], d: [['A′', ['dz²']], ['E″', ['dxz', 'dyz']], ['E′', ['dx²-y²', 'dxy']]] },
  '6/m': { s: [['Ag', ['s']]], p: [['Au', ['pz']], ['E1u', ['px', 'py']]], d: [['Ag', ['dz²']], ['E1g', ['dxz', 'dyz']], ['E2g', ['dx²-y²', 'dxy']]] },
  '622': { s: [['A1', ['s']]], p: [['A2', ['pz']], ['E1', ['px', 'py']]], d: [['A1', ['dz²']], ['E1', ['dxz', 'dyz']], ['E2', ['dx²-y²', 'dxy']]] },
  '6mm': { s: [['A1', ['s']]], p: [['A1', ['pz']], ['E1', ['px', 'py']]], d: [['A1', ['dz²']], ['E1', ['dxz', 'dyz']], ['E2', ['dx²-y²', 'dxy']]] },
  '-6m2': { s: [['A1′', ['s']]], p: [['A2″', ['pz']], ['E′', ['px', 'py']]], d: [['A1′', ['dz²']], ['E″', ['dxz', 'dyz']], ['E′', ['dx²-y²', 'dxy']]] },
  '6/mmm': { s: [['A1g', ['s']]], p: [['A2u', ['pz']], ['E1u', ['px', 'py']]], d: [['A1g', ['dz²']], ['E1g', ['dxz', 'dyz']], ['E2g', ['dx²-y²', 'dxy']]] },
  '23': { s: [['A', ['s']]], p: [['T', ['px', 'py', 'pz']]], d: [['E', ['dz²', 'dx²-y²']], ['T', ['dxy', 'dxz', 'dyz']]] },
  'm-3': { s: [['Ag', ['s']]], p: [['Tu', ['px', 'py', 'pz']]], d: [['Eg', ['dz²', 'dx²-y²']], ['Tg', ['dxy', 'dxz', 'dyz']]] },
  '432': { s: [['A1', ['s']]], p: [['T1', ['px', 'py', 'pz']]], d: [['E', ['dz²', 'dx²-y²']], ['T2', ['dxy', 'dxz', 'dyz']]] },
  '-43m': { s: [['A1', ['s']]], p: [['T2', ['px', 'py', 'pz']]], d: [['E', ['dz²', 'dx²-y²']], ['T2', ['dxy', 'dxz', 'dyz']]] },
  'm-3m': { s: [['A1g', ['s']]], p: [['T1u', ['px', 'py', 'pz']]], d: [['Eg', ['dz²', 'dx²-y²']], ['T2g', ['dxy', 'dxz', 'dyz']]] },
};

function unit3(v) {
  const n = norm3(v);
  return n > 1e-9 ? v.map((x) => x / n) : [...v];
}

function anyPerp(z) {
  const v = Math.abs(z[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const d = dot3(v, z);
  return unit3([v[0] - d * z[0], v[1] - d * z[1], v[2] - d * z[2]]);
}

function localSymmetryFrame(opsCart) {
  const infos = opsCart.map(classifyCartOp);
  const rot = infos.filter((c) => c.det === 1 && c.n > 1 && c.axis);
  const Z = [0, 0, 1];
  const X = [1, 0, 0];
  const align = (cands, ref) => {
    if (!cands.length) return null;
    let best = cands[0];
    let bestDot = -1;
    for (const a of cands) {
      const d = Math.abs(dot3(unit3(a), ref));
      if (d > bestDot) {
        bestDot = d;
        best = a;
      }
    }
    return best;
  };
  const distinct = (axes) => {
    const out = [];
    for (const a of axes) {
      if (!out.some((o) => Math.abs(Math.abs(dot3(a, o)) - 1) < 1e-3)) out.push(a);
    }
    return out;
  };

  const cubic = distinct(rot.filter((c) => c.n >= 3).map((c) => c.axis)).length > 1;
  let z;
  let x;
  if (cubic) {
    const pool = rot.filter((c) => c.n === 4).map((c) => c.axis);
    const poolUse = pool.length ? pool : rot.filter((c) => c.n === 2).map((c) => c.axis);
    z = align(poolUse, Z) || Z;
    const perp = poolUse.filter((a) => Math.abs(dot3(a, z)) < 1e-3);
    x = perp.length ? align(perp, X) : anyPerp(z);
  } else {
    const axial = infos.filter((c) => c.axis && ((c.det === 1 && c.n > 1) || ['-4', '-3', '-6'].includes(c.kind)));
    const maxN = axial.reduce((m, c) => Math.max(m, c.n), 1);
    if (maxN > 1) {
      z = align(axial.filter((c) => c.n === maxN).map((c) => c.axis), Z);
      const c2p = rot.filter((c) => c.n === 2 && Math.abs(dot3(c.axis, z)) < 1e-3).map((c) => c.axis);
      if (c2p.length) x = align(c2p, X);
      else {
        const sv = infos.filter((c) => c.kind === 'm' && c.axis && Math.abs(dot3(c.axis, z)) < 1e-3).map((c) => cross3(z, c.axis));
        x = sv.length ? align(sv, X) : anyPerp(z);
      }
    } else {
      const m = infos.find((c) => c.kind === 'm' && c.axis);
      if (m) {
        z = unit3(m.axis);
        x = anyPerp(z);
      } else {
        z = [...Z];
        x = [...X];
      }
    }
  }
  z = unit3(z);
  const d = dot3(x, z);
  x = [x[0] - d * z[0], x[1] - d * z[1], x[2] - d * z[2]];
  x = norm3(x) > 1e-6 ? unit3(x) : anyPerp(z);
  return { x, z };
}

export function siteSymmetry(atoms, index, symprec = 1e-2) {
  const magnetic = hasMagnetism(atoms);
  const nuc = findSymmetryDataset(atoms, symprec);
  const mag = magnetic ? findMagneticSymmetryDataset(atoms, symprec) : null;

  const LT = matTranspose3(atoms.lattice);
  const LTi = matInv3(LT);
  const xi = atoms.fracs[index];

  const fixes = (R, t, x) => {
    const Rx = matVec3(R, x);
    const d = [wrapHalf(Rx[0] + t[0] - x[0]), wrapHalf(Rx[1] + t[1] - x[1]), wrapHalf(Rx[2] + t[2] - x[2])];
    return norm3(vecMat3(d, atoms.lattice)) <= Math.max(symprec, 1e-3);
  };

  const ops = [];
  for (let i = 0; i < nuc.rotations.length; i++) {
    if (fixes(nuc.rotations[i], nuc.translations[i], xi)) ops.push(rotationSymbol(nuc.rotations[i], 1));
  }

  let magOps = null;
  let magPG = null;
  if (magnetic && mag) {
    magOps = [];
    for (let i = 0; i < mag.rotations.length; i++) {
      if (fixes(mag.rotations[i], mag.translations[i], xi)) {
        magOps.push(rotationSymbol(mag.rotations[i], mag.timeReversals[i]));
      }
    }
    magPG = mag.magSiteSyms[index] || '1';
  }

  const rep = nuc.equivalentAtoms[index] ?? index;
  const xr = atoms.fracs[rep];
  const repCart = [];
  for (let i = 0; i < nuc.rotations.length; i++) {
    if (fixes(nuc.rotations[i], nuc.translations[i], xr)) {
      repCart.push(matMul3(matMul3(LT, nuc.rotations[i]), LTi));
    }
  }
  const rawPg = (nuc.siteSyms[index] || '1').replace(/\./g, '');
  const pg = ORBITAL_TABLE[rawPg] ? rawPg : identifyPointGroup(repCart);

  let { x: localX, z: localZ } = localSymmetryFrame(repCart);
  if (index !== rep) {
    for (let k = 0; k < nuc.rotations.length; k++) {
      const Rxr = matVec3(nuc.rotations[k], xr);
      const d = [
        wrapHalf(Rxr[0] + nuc.translations[k][0] - xi[0]),
        wrapHalf(Rxr[1] + nuc.translations[k][1] - xi[1]),
        wrapHalf(Rxr[2] + nuc.translations[k][2] - xi[2]),
      ];
      if (norm3(vecMat3(d, atoms.lattice)) <= Math.max(symprec, 1e-3)) {
        const Mg = matMul3(matMul3(LT, nuc.rotations[k]), LTi);
        localX = unit3(matVec3(Mg, localX));
        localZ = unit3(matVec3(Mg, localZ));
        break;
      }
    }
  }

  const tbl = ORBITAL_TABLE[pg];
  const shells = tbl
    ? ['s', 'p', 'd'].map((sh) => ({
        shell: sh,
        levels: tbl[sh].map(([irrep, orbitals]) => ({ irrep, orbitals, degeneracy: orbitals.length })),
      }))
    : [];

  const mCart = atoms.moments && atoms.moments[index] ? atoms.moments[index] : [0, 0, 0];
  const mCrystal = cartToCrystalAxisMoment(mCart, atoms.lattice);

  return {
    index: Number(index),
    element: atoms.symbols[index],
    frac: xi.map((v) => Math.round(v * 1e4) / 1e4),
    wyckoff: (magnetic && mag ? mag.wyckoffs[index] : nuc.wyckoffs[index]) || '?',
    point_group: pg,
    order: ops.length,
    operations: ops,
    is_magnetic: magnetic,
    magnetic_point_group: magPG,
    magnetic_order: magOps ? magOps.length : 0,
    magnetic_operations: magOps || [],
    moment_cart: [...mCart],
    moment_crystal: mCrystal,
    moment_mag: Math.round(norm3(mCart) * 1e4) / 1e4,
    orbitals: {
      point_group: pg,
      schoenflies: SCHOENFLIES[pg] || '',
      found: shells.length > 0,
      shells,
      local_x: localX.map((v) => Math.round(v * 1e4) / 1e4),
      local_z: localZ.map((v) => Math.round(v * 1e4) / 1e4),
    },
  };
}
