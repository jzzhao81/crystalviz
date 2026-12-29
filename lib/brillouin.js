/**
 * First Brillouin Zone (3D Wigner-Seitz cell of the reciprocal primitive lattice)
 * supporting both Magnetic Brillouin Zone (MBZ) and Chemical Brillouin Zone (CBZ)
 * in the exact same Cartesian reciprocal frame for band-folding overlay comparison.
 */

import {
  cross3,
  dot3,
  findMagneticSymmetryDataset,
  findSymmetryDataset,
  hasMagnetism,
  matDet3,
  matInv3,
  matMul3,
  matTranspose3,
  norm3,
  primitiveTransformMatrix,
  standardizedMagneticAtoms,
  vecMat3,
} from './symmetry.js';

// ---- Exact 3D Wigner-Seitz polyhedron via half-space clipping -------------

function clipPolygonByPlane(poly, normal, d, eps = 1e-9) {
  const out = [];
  const n = poly.length;
  if (n === 0) return out;

  for (let i = 0; i < n; i++) {
    const A = poly[i];
    const B = poly[(i + 1) % n];
    const dA = dot3(A, normal) - d;
    const dB = dot3(B, normal) - d;
    const inA = dA <= eps;
    const inB = dB <= eps;

    if (inA && inB) {
      out.push(B);
    } else if (inA && !inB) {
      const t = dA / (dA - dB);
      out.push([
        A[0] + t * (B[0] - A[0]),
        A[1] + t * (B[1] - A[1]),
        A[2] + t * (B[2] - A[2]),
      ]);
    } else if (!inA && inB) {
      const t = dA / (dA - dB);
      out.push([
        A[0] + t * (B[0] - A[0]),
        A[1] + t * (B[1] - A[1]),
        A[2] + t * (B[2] - A[2]),
      ]);
      out.push(B);
    }
  }
  const cleaned = [];
  for (const p of out) {
    const prev = cleaned[cleaned.length - 1];
    if (!prev || norm3([p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]]) > 1e-7) {
      cleaned.push(p);
    }
  }
  if (cleaned.length > 1) {
    const first = cleaned[0];
    const last = cleaned[cleaned.length - 1];
    if (norm3([first[0] - last[0], first[1] - last[1], first[2] - last[2]]) <= 1e-7) {
      cleaned.pop();
    }
  }
  return cleaned.length >= 3 ? cleaned : [];
}

function orderPolygonCCW(pts, normal) {
  const n = pts.length;
  const cx = pts.reduce((s, p) => s + p[0], 0) / n;
  const cy = pts.reduce((s, p) => s + p[1], 0) / n;
  const cz = pts.reduce((s, p) => s + p[2], 0) / n;
  const center = [cx, cy, cz];

  const nn = norm3(normal);
  const nz = normal.map((v) => v / nn);
  const ref = [pts[0][0] - cx, pts[0][1] - cy, pts[0][2] - cz];
  const rn = norm3(ref);
  const u = ref.map((v) => v / rn);
  const w = cross3(nz, u);

  const indexed = pts.map((p) => {
    const rel = [p[0] - center[0], p[1] - center[1], p[2] - center[2]];
    return { p, ang: Math.atan2(dot3(rel, w), dot3(rel, u)) };
  });
  indexed.sort((a, b) => a.ang - b.ang);
  return indexed.map((item) => item.p);
}

// Remove large integer shears first. These row operations preserve the
// reciprocal lattice and leave its Cartesian frame unchanged.
function shortenBasis(recip) {
  const basis = recip.map(v => [...v]);
  for (let pass = 0; pass < 100; pass++) {
    let changed = false;
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        if (i === j) continue;
        const a = basis[i], b = basis[j];
        const projection = dot3(a, b) / dot3(b, b);
        if (Math.abs(projection) <= 0.5 + 1e-12) continue;
        const n = Math.round(projection);
        basis[i] = a.map((x, k) => x - n * b[k]);
        changed = true;
      }
    }
    if (!changed) return basis;
  }
  throw new Error('倒格基矢约化未收敛，请检查晶胞');
}

// In 3D, Selling reduction gives four vectors summing to zero whose
// pairwise dot products are non-positive. Their 14 nonempty proper
// subset sums contain every possible Wigner-Seitz face normal.
function bisectors(basis) {
  const v = [...basis, [0, 1, 2].map(k => -basis[0][k] - basis[1][k] - basis[2][k])];
  for (let step = 0; step < 1000; step++) {
    let pair = null, largest = 0;
    for (let i = 0; i < 4; i++) {
      for (let j = i + 1; j < 4; j++) {
        const d = dot3(v[i], v[j]);
        if (d > largest && d > 1e-12 * norm3(v[i]) * norm3(v[j])) {
          pair = [i, j];
          largest = d;
        }
      }
    }
    if (!pair) {
      // Four singletons and three pairs, plus their opposite vectors.
      const half = [...v, ...v.slice(1).map(b => b.map((x, k) => x + v[0][k]))];
      return half.flatMap(g => [g, g.map(x => -x)]).sort((a, b) => norm3(a) - norm3(b));
    }
    const [i, j] = pair;
    const a = v[i];
    for (let t = 0; t < 4; t++) {
      if (t !== i && t !== j) v[t] = v[t].map((x, k) => x + a[k]);
    }
    v[i] = a.map(x => -x);
  }
  throw new Error('无法确定布里渊区边界，请检查倒格基矢');
}

function wignerSeitz(basis, expectedVolume) {
  const vectors = bisectors(basis);
  // Rounding fractional coordinates gives a covering radius no greater
  // than half the sum of the three vector lengths.
  const R = basis.reduce((sum, v) => sum + norm3(v), 0);
  let facePolys = [
    { normal: [1, 0, 0], pts: [[R, -R, -R], [R, R, -R], [R, R, R], [R, -R, R]] },
    { normal: [-1, 0, 0], pts: [[-R, -R, -R], [-R, -R, R], [-R, R, R], [-R, R, -R]] },
    { normal: [0, 1, 0], pts: [[-R, R, -R], [-R, R, R], [R, R, R], [R, R, -R]] },
    { normal: [0, -1, 0], pts: [[-R, -R, -R], [R, -R, -R], [R, -R, R], [-R, -R, R]] },
    { normal: [0, 0, 1], pts: [[-R, -R, R], [R, -R, R], [R, R, R], [-R, R, R]] },
    { normal: [0, 0, -1], pts: [[-R, -R, -R], [-R, R, -R], [R, R, -R], [R, -R, -R]] },
  ];

  for (const G of vectors) {
    const len = norm3(G);
    const normal = [G[0] / len, G[1] / len, G[2] / len];
    const d = len * 0.5;
    if (!facePolys.some(f => f.pts.some(p => dot3(p, normal) > d + 1e-9))) continue;
    const nextFaces = [];
    const cutPts = [];

    for (const face of facePolys) {
      const clipped = clipPolygonByPlane(face.pts, normal, d);
      if (clipped.length >= 3) {
        nextFaces.push({ normal: face.normal, pts: clipped });
        for (const p of clipped) {
          if (Math.abs(dot3(p, normal) - d) < 1e-8) {
            if (!cutPts.some((q) => norm3([p[0] - q[0], p[1] - q[1], p[2] - q[2]]) < 1e-6)) {
              cutPts.push(p);
            }
          }
        }
      }
    }

    if (cutPts.length >= 3) {
      nextFaces.push({ normal, pts: orderPolygonCCW(cutPts, normal) });
    }
    facePolys = nextFaces;
  }

  const vertices = [];
  const faces = [];
  const findOrAddVert = (p) => {
    for (let i = 0; i < vertices.length; i++) {
      const v = vertices[i];
      if (
        Math.abs(p[0] - v[0]) < 1e-5 &&
        Math.abs(p[1] - v[1]) < 1e-5 &&
        Math.abs(p[2] - v[2]) < 1e-5
      ) {
        return i;
      }
    }
    vertices.push(p);
    return vertices.length - 1;
  };

  for (const face of facePolys) {
    const ordered = orderPolygonCCW(face.pts, face.normal);
    const idxs = [];
    for (const p of ordered) {
      const vi = findOrAddVert(p);
      if (idxs[idxs.length - 1] !== vi) idxs.push(vi);
    }
    if (idxs.length > 1 && idxs[0] === idxs[idxs.length - 1]) idxs.pop();
    if (idxs.length >= 3) faces.push(idxs);
  }

  // Check the actual rendered polyhedron independently of the basis volume.
  let volume = 0;
  for (const face of faces) {
    const a = vertices[face[0]];
    for (let i = 1; i + 1 < face.length; i++) {
      volume += Math.abs(dot3(a, cross3(vertices[face[i]], vertices[face[i + 1]]))) / 6;
    }
  }
  if (!Number.isFinite(volume) || Math.abs(volume / expectedVolume - 1) > 1e-5) {
    throw new Error('布里渊区体积与倒格原胞不一致，请检查晶胞');
  }
  return { vertices, faces, vectors };
}

// ---- High-symmetry k-points & suggested k-paths ---------------------------

function approx(a, b, tol = 2e-2) {
  return Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
}

function latticeParams(lat) {
  const a = norm3(lat[0]);
  const b = norm3(lat[1]);
  const c = norm3(lat[2]);
  const deg = 180 / Math.PI;
  const alpha = Math.acos(Math.max(-1, Math.min(1, dot3(lat[1], lat[2]) / (b * c)))) * deg;
  const beta = Math.acos(Math.max(-1, Math.min(1, dot3(lat[0], lat[2]) / (a * c)))) * deg;
  const gamma = Math.acos(Math.max(-1, Math.min(1, dot3(lat[0], lat[1]) / (a * b)))) * deg;
  return { a, b, c, alpha, beta, gamma };
}

// FCC primitive vectors can be reversed independently (e.g. a chemical
// cell recovered from a magnetic supercell). Orient them to the 60° basis
// used by the FCC point table. Check all three pairs after reorientation.
function fccSigns(lat, p) {
  if (!approx(p.a, p.b, 5e-3) || !approx(p.b, p.c, 5e-3)) return null;
  const signs = lat.map(v => dot3(lat[0], v) < 0 ? -1 : 1);
  const oriented = latticeParams(lat.map((v, i) => v.map(x => x * signs[i])));
  return [oriented.alpha, oriented.beta, oriented.gamma].every(a => Math.abs(a - 60) < 0.08)
    ? signs : null;
}

// The input can be a magnetic supercell. Its centering and c/a then need
// not describe the chemical lattice. Both basal axes of a body-centered
// tetragonal lattice are Voronoi neighbours in real space. Recover c from
// the volume, then require the proposed primitive basis to generate exactly
// the original lattice (an integer change of basis with determinant ±1).
function bodyCenteredTetragonal(primLat, inputLat) {
  const candidates = bisectors(shortenBasis(primLat));
  const inv = matInv3(primLat);
  const volume = Math.abs(matDet3(primLat));
  const aligned = axis => [...candidates].sort((u, v) =>
    dot3(v, axis) / norm3(v) - dot3(u, axis) / norm3(u));
  const second = aligned(inputLat[1]);
  for (const x of aligned(inputLat[0])) {
    const a = norm3(x);
    for (const y of second) {
      if (Math.abs(norm3(y) / a - 1) > 1e-7 || Math.abs(dot3(x, y)) > 1e-7 * a * a) continue;
      const c = 2 * volume / (a * a);
      const ratio = c / a;
      // Cubic limits (BCC and FCC) have their own point tables.
      if (Math.abs(ratio - 1) < 1e-7 || Math.abs(ratio - Math.SQRT2) < 1e-7) continue;
      const z = cross3(x, y).map(t => t * c / (a * a));
      const standard = matMul3(primitiveTransformMatrix('I'), [x, y, z]);
      const transform = matMul3(standard, inv);
      const integer = transform.map(row => row.map(Math.round));
      if (Math.abs(matDet3(integer)) !== 1 ||
          transform.flat().some(v => Math.abs(v - Math.round(v)) > 1e-7)) continue;
      return { ratio, toOriginal: matTranspose3(matInv3(integer)) };
    }
  }
  return null;
}

// Setyawan & Curtarolo, Tables 6–7 and Figs. 5–6 (arXiv:1004.2974).
function tetragonalPath({ ratio, toOriginal }) {
  const points = { 'Γ': [0, 0, 0], X: [0, 0, 0.5], N: [0, 0.5, 0], P: [0.25, 0.25, 0.25] };
  let chain;
  if (ratio < 1) {
    const eta = (1 + ratio ** 2) / 4;
    points.M = [-0.5, 0.5, 0.5];
    points.Z = [eta, eta, -eta];
    points.Z1 = [-eta, 1 - eta, eta];
    chain = ['Γ', 'X', 'M', 'Γ', 'Z', 'P', 'N', 'Z1', 'M'];
  } else {
    const eta = (1 + 1 / ratio ** 2) / 4;
    const zeta = 0.5 / ratio ** 2;
    points.Σ = [-eta, eta, eta];
    points.Σ1 = [eta, 1 - eta, -eta];
    points.Y = [-zeta, zeta, 0.5];
    points.Y1 = [0.5, 0.5, -zeta];
    points.Z = [0.5, 0.5, -0.5];
    chain = ['Γ', 'X', 'Y', 'Σ', 'Γ', 'Z', 'Σ1', 'N', 'P', 'Y1', 'Z'];
  }
  for (const key of Object.keys(points)) points[key] = vecMat3(points[key], toOriginal);
  const path = chain.slice(1).map((end, i) => [chain[i], end]);
  path.push(['X', 'P']);
  return { points, path };
}

function highSymForBravais(primLat, convLat, centering, recip) {
  const p = latticeParams(primLat);
  const c = latticeParams(convLat);

  const bct = bodyCenteredTetragonal(primLat, convLat);
  if (bct) return tetragonalPath(bct);

  // 1. FCC (cF)
  const signs = fccSigns(primLat, p);
  const cubicF = centering === 'F' && approx(c.a, c.b) && approx(c.b, c.c) &&
    approx(c.alpha, 90) && approx(c.beta, 90) && approx(c.gamma, 90);
  if (centering !== 'R' && (cubicF || signs)) {
    // A diagonal sign change is its own inverse transpose. Return k in
    // the original reciprocal basis shared by rendering and export.
    const k = (x, y, z) => signs ? [x, y * signs[1], z * signs[2]] : [x, y, z];
    return {
      points: {
        'Γ': [0, 0, 0],
        X: k(0.5, 0, 0.5),
        W: k(0.5, 0.25, 0.75),
        K: k(0.375, 0.375, 0.75),
        L: k(0.5, 0.5, 0.5),
        U: k(0.625, 0.25, 0.625),
      },
      path: [
        ['Γ', 'X'], ['X', 'W'], ['W', 'K'], ['K', 'Γ'],
        ['Γ', 'L'], ['L', 'U'], ['U', 'W'], ['W', 'L'], ['L', 'K'],
      ],
    };
  }

  // 2. BCC (cI)
  if (
    (centering === 'I' && approx(c.a, c.b) && approx(c.b, c.c) && approx(c.alpha, 90)) ||
    (approx(p.a, p.b) && approx(p.b, p.c) && approx(p.alpha, 109.47, 0.05) && approx(p.beta, 109.47, 0.05) && approx(p.gamma, 109.47, 0.05))
  ) {
    return {
      points: {
        'Γ': [0, 0, 0],
        H: [0.5, -0.5, 0.5],
        N: [0, 0, 0.5],
        P: [0.25, 0.25, 0.25],
      },
      path: [['Γ', 'H'], ['H', 'N'], ['N', 'Γ'], ['Γ', 'P'], ['P', 'H'], ['P', 'N']],
    };
  }

  // 3. Rhombohedral (hR)
  if (
    centering === 'R' ||
    (approx(p.a, p.b) && approx(p.b, p.c) && approx(p.alpha, p.beta) && approx(p.beta, p.gamma) && !approx(p.alpha, 90))
  ) {
    const cosAl = Math.cos((p.alpha * Math.PI) / 180);
    if (p.alpha < 90) {
      const eta = (1 + 4 * cosAl) / (2 + 4 * cosAl);
      const nu = 0.75 - eta / 2;
      return {
        points: {
          'Γ': [0, 0, 0],
          Z: [0.5, 0.5, 0.5],
          L: [0.5, 0, 0],
          F: [0.5, 0.5, 0],
          B: [eta, 0.5, 1 - eta],
          P: [eta, nu, nu],
          P1: [1 - nu, 1 - nu, 1 - eta],
          Q: [1 - nu, nu, 0],
          X: [nu, 0, -nu],
        },
        path: [
          ['Γ', 'L'], ['L', 'B'], ['B', 'Z'], ['Z', 'Γ'],
          ['Γ', 'X'], ['Q', 'F'], ['F', 'P1'], ['P1', 'Z'], ['L', 'P'],
        ],
      };
    }
    const eta = 1 / (2 * Math.tan((p.alpha * Math.PI) / 360) ** 2);
    const nu = 0.75 - eta / 2;
    return {
      points: {
        'Γ': [0, 0, 0],
        Z: [0.5, -0.5, 0.5],
        L: [0.5, 0, 0],
        F: [0.5, -0.5, 0],
        P: [1 - nu, -nu, 1 - nu],
        Q: [eta, eta, eta],
      },
      path: [['Γ', 'P'], ['P', 'Z'], ['Z', 'Q'], ['Q', 'Γ'], ['Γ', 'F'], ['F', 'L']],
    };
  }

  // 4. Hexagonal (hP)
  if (
    approx(p.a, p.b) &&
    approx(p.alpha, 90) &&
    approx(p.beta, 90) &&
    (approx(p.gamma, 120) || approx(p.gamma, 60))
  ) {
    const sign = dot3(recip[0], recip[1]) >= 0 ? 1 : -1;
    return {
      points: {
        'Γ': [0, 0, 0],
        M: [0.5, 0, 0],
        K: [1 / 3, (sign * 1) / 3, 0],
        A: [0, 0, 0.5],
        L: [0.5, 0, 0.5],
        H: [1 / 3, (sign * 1) / 3, 0.5],
      },
      path: [
        ['Γ', 'M'], ['M', 'K'], ['K', 'Γ'],
        ['Γ', 'A'], ['A', 'L'], ['L', 'H'], ['H', 'A'],
      ],
    };
  }

  // 5. Simple Cubic (cP)
  if (approx(p.a, p.b) && approx(p.b, p.c) && approx(p.alpha, 90) && approx(p.beta, 90) && approx(p.gamma, 90)) {
    return {
      points: { 'Γ': [0, 0, 0], X: [0, 0.5, 0], M: [0.5, 0.5, 0], R: [0.5, 0.5, 0.5] },
      path: [['Γ', 'X'], ['X', 'M'], ['M', 'Γ'], ['Γ', 'R'], ['R', 'X']],
    };
  }

  // 6. Simple Tetragonal (tP)
  if (approx(p.a, p.b) && approx(p.alpha, 90) && approx(p.beta, 90) && approx(p.gamma, 90)) {
    return {
      points: {
        'Γ': [0, 0, 0], X: [0, 0.5, 0], M: [0.5, 0.5, 0],
        Z: [0, 0, 0.5], R: [0, 0.5, 0.5], A: [0.5, 0.5, 0.5],
      },
      path: [['Γ', 'X'], ['X', 'M'], ['M', 'Γ'], ['Γ', 'Z'], ['Z', 'R'], ['R', 'A'], ['A', 'Z']],
    };
  }

  // 7. Orthorhombic / general fallback
  return {
    points: {
      'Γ': [0, 0, 0], X: [0.5, 0, 0], Y: [0, 0.5, 0], Z: [0, 0, 0.5],
      S: [0.5, 0.5, 0], T: [0, 0.5, 0.5], U: [0.5, 0, 0.5], R: [0.5, 0.5, 0.5],
    },
    path: [['Γ', 'X'], ['X', 'S'], ['S', 'Y'], ['Y', 'Γ'], ['Γ', 'Z'], ['Z', 'U'], ['U', 'R'], ['R', 'T'], ['T', 'Z']],
  };
}

// General point tables may refer to an oblique or sheared basis. Choose a
// first-zone representative by whole reciprocal translations only. Each
// strictly violated bisector gives a shorter representative. Leave ties
// alone to preserve the selected edge/face and the associated path.
function inFirstZone(frac, recip, vectors) {
  let cart = vecMat3(frac, recip);
  for (;;) {
    // Match the face intersection tolerance, including rounded lattice data.
    const g = vectors.find(v => dot3(cart, v) > 0.5 * dot3(v, v) + 1e-6 * norm3(v));
    if (!g) return { coord_frac: frac, coord_cart: cart };
    const count = Math.round(dot3(cart, g) / dot3(g, g));
    const shift = vecMat3(g, matInv3(recip)).map(Math.round);
    frac = frac.map((x, i) => x - count * shift[i]);
    const next = vecMat3(frac, recip);
    if (norm3(next) >= norm3(cart)) throw new Error('高对称点无法折回第一布里渊区');
    cart = next;
  }
}

function buildSingleBZ(primLat, convLat, centering) {
  const LInvT = matTranspose3(matInv3(primLat));
  const recip = LInvT.map((row) => row.map((v) => v * 2 * Math.PI));
  const reduced = shortenBasis(recip);
  const volume = Math.abs(matDet3(recip));
  const { vertices, faces, vectors } = wignerSeitz(reduced, volume);
  // Recover orthogonal cells presented in sheared coordinates. Keep the
  // original reciprocal basis for the arrows and fractional coordinates.
  const orthogonal = reduced.every((v, i) => reduced.slice(i + 1).every(w =>
    Math.abs(dot3(v, w)) < 1e-10 * norm3(v) * norm3(w)));
  const useReduced = orthogonal && reduced.some((v, i) => v.some((x, j) => x !== recip[i][j]));
  const direct = useReduced ? matTranspose3(matInv3(reduced)).map(v => v.map(x => x * 2 * Math.PI)) : primLat;
  const { points, path } = highSymForBravais(direct, convLat, centering, useReduced ? reduced : recip);
  if (useReduced) {
    const inv = matInv3(recip);
    for (const key of Object.keys(points)) points[key] = vecMat3(vecMat3(points[key], reduced), inv);
  }

  const highSymPoints = Object.entries(points).map(([label, frac]) => ({
    label,
    ...inFirstZone(frac, recip, vectors),
  }));

  return {
    vertices,
    faces,
    reciprocal_lattice: recip,
    high_sym_points: highSymPoints,
    suggested_path: path,
    volume,
  };
}

export function brillouinZone(atoms, symprec = 1e-2) {
  const magnetic = hasMagnetism(atoms);

  if (!magnetic) {
    const ds = findSymmetryDataset(atoms, symprec);
    const prim = standardizedMagneticAtoms(atoms, 'chemical_primitive', symprec);
    const cbz = buildSingleBZ(prim.lattice, atoms.lattice, ds.centering);
    return {
      ...cbz,
      has_magnetism: false,
      folding_ratio: 1,
      chemical_bz: cbz,
      magnetic_bz: null,
    };
  }

  const magDs = findMagneticSymmetryDataset(atoms, symprec);
  const nucDs = magDs.nuclear;

  const primMag = standardizedMagneticAtoms(atoms, 'magnetic_primitive', symprec);
  const primChem = standardizedMagneticAtoms(atoms, 'chemical_primitive', symprec);

  const mbz = buildSingleBZ(primMag.lattice, atoms.lattice, magDs.centering);
  const cbz = buildSingleBZ(primChem.lattice, atoms.lattice, nucDs.centering);

  const foldingRatio = Math.max(1, Math.round((cbz.volume / Math.max(mbz.volume, 1e-9)) * 100) / 100);

  return {
    ...mbz,
    has_magnetism: true,
    folding_ratio: foldingRatio,
    magnetic_bz: mbz,
    chemical_bz: cbz,
  };
}
