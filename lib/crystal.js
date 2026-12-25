/**
 * Structure parsing (VASP POSCAR, CIF, and IUCr mCIF), bond detection,
 * VASP/CIF/mCIF/MAGMOM exporters, and frontend JSON payload assembly.
 */

import {
  cleanSymbol,
  covalentRadius,
  elementRadius,
  elementVariantColorFromHex,
  resolveStructureElementColors,
  chemicalFormula,
} from './elements.js';
import {
  cross3,
  cartToCrystalAxisMoment,
  crystalAxisToCartMoment,
  findMagneticSymmetryDataset,
  findSymmetryDataset,
  hasMagnetism,
  matDet3,
  matInv3,
  matMul3,
  matTranspose3,
  matVec3,
  norm3,
  primitiveLatticeInFrame,
  sameMoment,
  transformAxialMoment,
  vecMat3,
  wrap01,
} from './symmetry.js';

// ---- Utility --------------------------------------------------------------

function parseCifFloat(token) {
  if (token == null) return NaN;
  const cleaned = String(token).replace(/\([^)]*\)/g, '').trim();
  return parseFloat(cleaned);
}

function latticeFromParams(a, b, c, alphaDeg, betaDeg, gammaDeg) {
  const rad = Math.PI / 180;
  const al = alphaDeg * rad;
  const be = betaDeg * rad;
  const ga = gammaDeg * rad;

  const cosAl = Math.cos(al);
  const cosBe = Math.cos(be);
  const cosGa = Math.cos(ga);
  const sinGa = Math.sin(ga);

  const ax = a;
  const bx = b * cosGa;
  const by = b * sinGa;
  const cx = c * cosBe;
  const cy = (c * (cosAl - cosBe * cosGa)) / sinGa;
  const cz = Math.sqrt(Math.max(0, c * c - cx * cx - cy * cy));

  const clean = (v) => (Math.abs(v) < 1e-12 ? 0 : v);
  return [
    [clean(ax), 0, 0],
    [clean(bx), clean(by), 0],
    [clean(cx), clean(cy), clean(cz)],
  ];
}

// ---- VASP POSCAR parser ---------------------------------------------------

export function parseVasp(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (lines.length < 8) throw new Error('Invalid VASP POSCAR: too few lines');

  const scaleRaw = parseFloat(lines[1].trim().split(/\s+/)[0]);
  if (!Number.isFinite(scaleRaw) || scaleRaw === 0) {
    throw new Error('Invalid VASP scale factor');
  }

  const rawLat = [2, 3, 4].map((idx) =>
    lines[idx].trim().split(/\s+/).slice(0, 3).map(Number)
  );
  if (rawLat.some((r) => r.length !== 3 || r.some((v) => !Number.isFinite(v)))) {
    throw new Error('Invalid VASP lattice vectors');
  }

  let scale = scaleRaw;
  if (scaleRaw < 0) {
    const vol = Math.abs(matDet3(rawLat));
    scale = Math.cbrt(-scaleRaw / vol);
  }
  const lattice = rawLat.map((r) => r.map((v) => v * scale));

  let lineIdx = 5;
  const tokens5 = lines[lineIdx].trim().split(/\s+/);
  let elemNames;
  let counts;

  if (tokens5.every((t) => /^\d+$/.test(t))) {
    counts = tokens5.map((t) => parseInt(t, 10));
    const commentToks = lines[0].trim().split(/\s+/);
    elemNames = counts.map((_, i) => cleanSymbol(commentToks[i] || 'X'));
    lineIdx += 1;
  } else {
    elemNames = tokens5.map(cleanSymbol);
    lineIdx += 1;
    counts = lines[lineIdx].trim().split(/\s+/).map((t) => parseInt(t, 10));
    lineIdx += 1;
  }

  if (elemNames.length !== counts.length || counts.some((c) => !Number.isFinite(c))) {
    throw new Error('Invalid VASP species/counts');
  }

  const symbols = [];
  for (let i = 0; i < elemNames.length; i++) {
    for (let k = 0; k < counts[i]; k++) symbols.push(elemNames[i]);
  }

  if (lines[lineIdx] && /^[sS]/.test(lines[lineIdx].trim())) lineIdx += 1;
  const coordLine = (lines[lineIdx] || '').trim();
  const isCartesian = /^[cCkK]/.test(coordLine);
  lineIdx += 1;

  const LInv = isCartesian ? matInv3(lattice) : null;
  const fracs = [];

  for (let i = 0; i < symbols.length; i++) {
    while (lineIdx < lines.length && !lines[lineIdx].trim()) lineIdx += 1;
    if (lineIdx >= lines.length) throw new Error('Unexpected EOF reading VASP coordinates');
    const parts = lines[lineIdx++].trim().split(/\s+/).slice(0, 3).map(Number);
    if (parts.length !== 3 || parts.some((v) => !Number.isFinite(v))) {
      throw new Error(`Invalid coordinate on line ${lineIdx}`);
    }
    if (isCartesian) {
      const scaled = parts.map((v) => v * (scaleRaw > 0 ? scaleRaw : 1));
      fracs.push(vecMat3(scaled, LInv).map(wrap01));
    } else {
      fracs.push(parts.map(wrap01));
    }
  }

  const moments = symbols.map(() => [0, 0, 0]);
  return { lattice, symbols, fracs, moments, meta: {} };
}

// ---- CIF & IUCr mCIF parser -----------------------------------------------

function tokenizeCif(text) {
  const tokens = [];
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith(';')) {
      const buf = [line.slice(1)];
      i += 1;
      while (i < lines.length && !lines[i].startsWith(';')) {
        buf.push(lines[i]);
        i += 1;
      }
      tokens.push(buf.join('\n'));
      i += 1;
      continue;
    }

    let j = 0;
    while (j < line.length) {
      while (j < line.length && /\s/.test(line[j])) j += 1;
      if (j >= line.length) break;
      if (line[j] === '#') break;
      if (line[j] === "'" || line[j] === '"') {
        const q = line[j++];
        const start = j;
        while (j < line.length) {
          if (line[j] === q && (j + 1 >= line.length || /\s/.test(line[j + 1]))) break;
          j += 1;
        }
        tokens.push(line.slice(start, j));
        j += 1;
      } else {
        const start = j;
        while (j < line.length && !/\s/.test(line[j])) j += 1;
        tokens.push(line.slice(start, j));
      }
    }
    i += 1;
  }
  return tokens;
}

function parseSymopExpr(expr) {
  const s = expr.replace(/\s+/g, '').toLowerCase();
  const row = [0, 0, 0];
  let trans = 0;
  const matches = s.match(/[+-]?[^+-]+/g) || [];
  for (const term of matches) {
    const mVar = term.match(/^([+-]?)(\d*(?:\.\d+)?)?\*?([xyz])$/);
    if (mVar) {
      const sign = mVar[1] === '-' ? -1 : 1;
      const coeff = mVar[2] ? parseFloat(mVar[2]) : 1;
      const axis = mVar[3] === 'x' ? 0 : mVar[3] === 'y' ? 1 : 2;
      row[axis] += sign * coeff;
      continue;
    }
    const mFrac = term.match(/^([+-]?\d+)\/(\d+)$/);
    if (mFrac) {
      trans += parseFloat(mFrac[1]) / parseFloat(mFrac[2]);
      continue;
    }
    const num = parseFloat(term);
    if (Number.isFinite(num)) trans += num;
  }
  return { row, trans };
}

function parseSymopXYZ(str) {
  const parts = String(str).split(',').map((p) => p.trim());
  if (parts.length < 3) return null;
  let tr = 1;
  if (parts.length >= 4) {
    const p3 = parts[3].replace(/\s+/g, '');
    if (p3 === '-1' || p3 === '-' || p3 === "'") tr = -1;
    else tr = 1;
  } else if (parts[2].endsWith("'")) {
    tr = -1;
    parts[2] = parts[2].slice(0, -1);
  }
  const parsed = parts.slice(0, 3).map(parseSymopExpr);
  return {
    R: parsed.map((p) => p.row),
    t: parsed.map((p) => p.trans),
    tr,
  };
}

function composeMagnOp(a, b) {
  const R = matMul3(a.R, b.R);
  const Rab = matVec3(a.R, b.t);
  const t = [wrap01(Rab[0] + a.t[0]), wrap01(Rab[1] + a.t[1]), wrap01(Rab[2] + a.t[2])];
  return { R, t, tr: a.tr * b.tr };
}

export function parseCif(text) {
  const tokens = tokenizeCif(text);
  const tags = new Map();
  const loops = [];

  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i];
    const low = tok.toLowerCase();
    if (low === 'loop_') {
      i += 1;
      const headers = [];
      while (i < tokens.length && tokens[i].startsWith('_')) {
        headers.push(tokens[i].toLowerCase());
        i += 1;
      }
      const rows = [];
      const ncols = headers.length;
      while (
        i < tokens.length &&
        !tokens[i].startsWith('_') &&
        tokens[i].toLowerCase() !== 'loop_' &&
        !tokens[i].toLowerCase().startsWith('data_')
      ) {
        if (ncols === 0) {
          i += 1;
          continue;
        }
        const row = tokens.slice(i, i + ncols);
        if (row.length === ncols) rows.push(row);
        i += ncols;
      }
      loops.push({ headers, rows });
    } else if (tok.startsWith('_')) {
      const val = i + 1 < tokens.length ? tokens[i + 1] : '';
      tags.set(low, val);
      i += 2;
    } else {
      i += 1;
    }
  }

  const a = parseCifFloat(tags.get('_cell_length_a'));
  const b = parseCifFloat(tags.get('_cell_length_b'));
  const c = parseCifFloat(tags.get('_cell_length_c'));
  const alpha = parseCifFloat(tags.get('_cell_angle_alpha') ?? '90');
  const beta = parseCifFloat(tags.get('_cell_angle_beta') ?? '90');
  const gamma = parseCifFloat(tags.get('_cell_angle_gamma') ?? '90');

  if (![a, b, c, alpha, beta, gamma].every(Number.isFinite)) {
    throw new Error('CIF/mCIF missing cell parameters (_cell_length_*/_cell_angle_*)');
  }

  const lattice = latticeFromParams(a, b, c, alpha, beta, gamma);
  const LT = matTranspose3(lattice);
  const LTi = matInv3(LT);

  // 1. Parse magnetic symmetry operations & magnetic centerings (IUCr mCIF)
  const magnOps = [];
  const magnCenterings = [];
  const stdOps = [];

  for (const loop of loops) {
    const magOpCol = loop.headers.findIndex(
      (h) => h === '_space_group_symop_magn_operation.xyz' || h === '_space_group_symop_magn_operation_xyz'
    );
    if (magOpCol >= 0) {
      for (const row of loop.rows) {
        const op = parseSymopXYZ(row[magOpCol]);
        if (op) magnOps.push(op);
      }
    }

    const magCentCol = loop.headers.findIndex(
      (h) => h === '_space_group_symop_magn_centering.xyz' || h === '_space_group_symop_magn_centering_xyz'
    );
    if (magCentCol >= 0) {
      for (const row of loop.rows) {
        const op = parseSymopXYZ(row[magCentCol]);
        if (op) magnCenterings.push(op);
      }
    }

    const xyzCol = loop.headers.findIndex(
      (h) => h === '_space_group_symop_operation_xyz' || h === '_symmetry_equiv_pos_as_xyz'
    );
    if (xyzCol >= 0) {
      for (const row of loop.rows) {
        const op = parseSymopXYZ(row[xyzCol]);
        if (op) stdOps.push(op);
      }
    }
  }

  // Combine magnetic operations x magnetic centerings (or fall back to standard ops)
  let symops = [];
  if (magnOps.length) {
    const cents = magnCenterings.length
      ? magnCenterings
      : [{ R: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0, 0, 0], tr: 1 }];
    for (const cent of cents) {
      for (const op of magnOps) {
        symops.push(composeMagnOp(cent, op));
      }
    }
  } else if (stdOps.length) {
    symops = stdOps;
  } else {
    symops = [{ R: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0, 0, 0], tr: 1 }];
  }

  // 2. Parse separate _atom_site_moment loop (indexed by label)
  const momentByLabel = new Map();
  function recordMoment(label, moment) {
    if (momentByLabel.has(label) && !sameMoment(momentByLabel.get(label), moment)) {
      throw new Error('同一原子标签存在冲突的磁矩，请检查 ' + label);
    }
    momentByLabel.set(label, moment);
  }
  for (const loop of loops) {
    const lblCol = loop.headers.findIndex(
      (h) => h === '_atom_site_moment.label' || h === '_atom_site_moment_label'
    );
    const mxCol = loop.headers.findIndex(
      (h) => h === '_atom_site_moment.crystalaxis_x' || h === '_atom_site_moment_crystalaxis_x'
    );
    const myCol = loop.headers.findIndex(
      (h) => h === '_atom_site_moment.crystalaxis_y' || h === '_atom_site_moment_crystalaxis_y'
    );
    const mzCol = loop.headers.findIndex(
      (h) => h === '_atom_site_moment.crystalaxis_z' || h === '_atom_site_moment_crystalaxis_z'
    );
    const cxCol = loop.headers.findIndex((h) => h === '_atom_site_moment.cartn_x');
    const cyCol = loop.headers.findIndex((h) => h === '_atom_site_moment.cartn_y');
    const czCol = loop.headers.findIndex((h) => h === '_atom_site_moment.cartn_z');

    if (lblCol >= 0 && mxCol >= 0 && myCol >= 0 && mzCol >= 0) {
      for (const row of loop.rows) {
        const mc = [parseCifFloat(row[mxCol]), parseCifFloat(row[myCol]), parseCifFloat(row[mzCol])];
        if (mc.every(Number.isFinite)) {
          recordMoment(row[lblCol], crystalAxisToCartMoment(mc, lattice));
        }
      }
    } else if (lblCol >= 0 && cxCol >= 0 && cyCol >= 0 && czCol >= 0) {
      for (const row of loop.rows) {
        const mc = [parseCifFloat(row[cxCol]), parseCifFloat(row[cyCol]), parseCifFloat(row[czCol])];
        if (mc.every(Number.isFinite)) {
          recordMoment(row[lblCol], mc);
        }
      }
    }
  }

  // 3. Parse _atom_site loop (supports inline _atom_site_moment columns too)
  const atomLoop = loops.find((l) => l.headers.includes('_atom_site_fract_x'));
  if (!atomLoop) throw new Error('CIF/mCIF missing _atom_site_fract_x loop');

  const col = (name) => atomLoop.headers.indexOf(name);
  const cX = col('_atom_site_fract_x');
  const cY = col('_atom_site_fract_y');
  const cZ = col('_atom_site_fract_z');
  const cSym = col('_atom_site_type_symbol');
  const cLbl = col('_atom_site_label');
  const cWyk = col('_atom_site_wyckoff_symbol');
  const cMx = col('_atom_site_moment.crystalaxis_x');
  const cMy = col('_atom_site_moment.crystalaxis_y');
  const cMz = col('_atom_site_moment.crystalaxis_z');

  const symbols = [];
  const fracs = [];
  const wyckoffs = [];
  const moments = [];

  for (const row of atomLoop.rows) {
    const label = cLbl >= 0 ? row[cLbl] : '';
    const rawEl = cSym >= 0 ? row[cSym] : label || 'X';
    const sym = cleanSymbol(rawEl);
    const fx = parseCifFloat(row[cX]);
    const fy = parseCifFloat(row[cY]);
    const fz = parseCifFloat(row[cZ]);
    if (![fx, fy, fz].every(Number.isFinite)) continue;
    const wyk = cWyk >= 0 ? row[cWyk] : '?';

    let baseMoment = [0, 0, 0];
    if (label && momentByLabel.has(label)) {
      baseMoment = momentByLabel.get(label);
    } else if (cMx >= 0 && cMy >= 0 && cMz >= 0) {
      const mc = [parseCifFloat(row[cMx]), parseCifFloat(row[cMy]), parseCifFloat(row[cMz])];
      if (mc.every(Number.isFinite)) baseMoment = crystalAxisToCartMoment(mc, lattice);
    }

    for (const op of symops) {
      const Rf = matVec3(op.R, [fx, fy, fz]);
      const cand = [wrap01(Rf[0] + op.t[0]), wrap01(Rf[1] + op.t[1]), wrap01(Rf[2] + op.t[2])];
      const M = matMul3(matMul3(LT, op.R), LTi);
      const mCart = transformAxialMoment(M, op.tr, baseMoment);
      let dup = false;
      for (let k = 0; k < fracs.length; k++) {
        const df = [
          cand[0] - fracs[k][0] - Math.round(cand[0] - fracs[k][0]),
          cand[1] - fracs[k][1] - Math.round(cand[1] - fracs[k][1]),
          cand[2] - fracs[k][2] - Math.round(cand[2] - fracs[k][2]),
        ];
        if (norm3(vecMat3(df, lattice)) < 1e-2) {
          // File consistency is independent of the symmetry search tolerance.
          if ((magnOps.length || momentByLabel.size || cMx >= 0) && !sameMoment(mCart, moments[k])) {
            throw new Error('磁对称操作为同一位置生成了冲突的磁矩，请检查 ' + label);
          }
          dup = true;
          break;
        }
      }
      if (!dup) {
        symbols.push(sym);
        fracs.push(cand);
        wyckoffs.push(wyk);
        moments.push(mCart);
      }
    }
  }

  if (!symbols.length) throw new Error('CIF/mCIF contained no atoms');

  const sgNum = parseInt(
    tags.get('_space_group_it_number') ?? tags.get('_symmetry_int_tables_number') ?? '0',
    10
  );
  const sgSym =
    tags.get('_space_group_name_h-m_alt') ??
    tags.get('_symmetry_space_group_name_h-m') ??
    tags.get('_parent_space_group.name_h-m_alt') ??
    '';

  const bnsSym = tags.get('_space_group_magn.name_bns') ?? '';
  const bnsNum = tags.get('_space_group_magn.number_bns') ?? tags.get('_space_group_magn.number') ?? '';

  return {
    lattice,
    symbols,
    fracs,
    wyckoffs,
    moments,
    meta: {
      spacegroup: sgNum > 0 ? { number: sgNum, symbol: sgSym } : null,
      magneticSpacegroup: bnsSym || bnsNum ? { bns_symbol: bnsSym, bns_number: bnsNum } : null,
    },
  };
}

export function loadAtomsFromText(content, filename = 'structure.cif') {
  const name = String(filename || '').toLowerCase();
  const isVasp =
    name.endsWith('.vasp') ||
    name.includes('poscar') ||
    name.includes('contcar');
  const isCif = name.endsWith('.cif') || name.endsWith('.mcif');

  if (isVasp) return parseVasp(content);
  if (isCif) return parseCif(content);

  if (
    content.includes('_cell_length_a') ||
    content.includes('_atom_site_fract_x') ||
    content.includes('_atom_site_moment')
  ) {
    return parseCif(content);
  }
  return parseVasp(content);
}

// ---- Exporters (VASP POSCAR, CIF, mCIF, VASP MAGMOM) ----------------------

function sortedIndicesByElement(symbols) {
  const idx = symbols.map((_, i) => i);
  idx.sort((a, b) => symbols[a].localeCompare(symbols[b]));
  return idx;
}

export function formatStructureVasp(atoms) {
  const idx = sortedIndicesByElement(atoms.symbols);
  const species = [];
  const counts = [];
  for (const i of idx) {
    const s = atoms.symbols[i];
    if (!species.length || species[species.length - 1] !== s) {
      species.push(s);
      counts.push(1);
    } else {
      counts[counts.length - 1] += 1;
    }
  }

  const lines = [
    `${chemicalFormula(atoms.symbols)} generated by CrystalViz`,
    '1.0',
    ...atoms.lattice.map((r) => r.map((v) => v.toFixed(10).padStart(16)).join(' ')),
    `  ${species.join('  ')}`,
    `  ${counts.join('  ')}`,
    'Direct',
    ...idx.map((i) =>
      atoms.fracs[i].map((v) => wrap01(v).toFixed(10).padStart(16)).join(' ')
    ),
  ];
  return `${lines.join('\n')}\n`;
}

export function formatStructureCif(atoms) {
  const [a1, a2, a3] = atoms.lattice;
  const a = norm3(a1);
  const b = norm3(a2);
  const c = norm3(a3);
  const deg = 180 / Math.PI;
  const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const alpha = Math.acos(Math.max(-1, Math.min(1, dot(a2, a3) / (b * c)))) * deg;
  const beta = Math.acos(Math.max(-1, Math.min(1, dot(a1, a3) / (a * c)))) * deg;
  const gamma = Math.acos(Math.max(-1, Math.min(1, dot(a1, a2) / (a * b)))) * deg;

  const lines = [
    'data_crystalviz',
    `_cell_length_a    ${a.toFixed(6)}`,
    `_cell_length_b    ${b.toFixed(6)}`,
    `_cell_length_c    ${c.toFixed(6)}`,
    `_cell_angle_alpha ${alpha.toFixed(6)}`,
    `_cell_angle_beta  ${beta.toFixed(6)}`,
    `_cell_angle_gamma ${gamma.toFixed(6)}`,
    "_space_group_name_H-M_alt 'P 1'",
    '_space_group_IT_number 1',
    'loop_',
    '  _atom_site_label',
    '  _atom_site_type_symbol',
    '  _atom_site_fract_x',
    '  _atom_site_fract_y',
    '  _atom_site_fract_z',
  ];

  const counts = new Map();
  atoms.symbols.forEach((sym, i) => {
    const n = (counts.get(sym) || 0) + 1;
    counts.set(sym, n);
    const f = atoms.fracs[i].map(wrap01);
    lines.push(
      `  ${sym}${n}  ${sym}  ${f[0].toFixed(6)}  ${f[1].toFixed(6)}  ${f[2].toFixed(6)}`
    );
  });
  return `${lines.join('\n')}\n`;
}

function formatOperation(rotation, translation, theta) {
  const parts = rotation.map((row, i) => {
    let expr = '';
    row.forEach((v, j) => {
      if (!v) return;
      if (v < 0) expr += '-';
      else if (expr) expr += '+';
      if (Math.abs(v) !== 1) expr += Math.abs(v);
      expr += 'xyz'[j];
    });
    const t = wrap01(translation[i]);
    if (Math.min(t, 1 - t) < 1e-9) return expr;
    for (let d = 2; d <= 48; d++) {
      const num = Math.round(t * d);
      if (Math.abs(t * d - num) < 1e-8) return expr + '+' + num + '/' + d;
    }
    return expr + '+' + t.toFixed(12);
  });
  return parts.join(',') + (theta === -1 ? ',-1' : ',+1');
}

// A tolerance-based symmetry fit can move sites or change small canting.
// Keep the explicit P1 cell whenever orbit expansion would lose input data.
function canExpandExactly(atoms, mag) {
  const positionTol = 1e-7; // Å
  const lt = matTranspose3(atoms.lattice);
  const inv = matInv3(lt);
  const seen = new Set();
  for (let i = 0; i < mag.rotations.length; i++) {
    const r = mag.rotations[i];
    const cart = matMul3(matMul3(lt, r), inv);
    for (let j = 0; j < atoms.fracs.length; j++) {
      if (mag.equivalentAtoms[j] !== j) continue;
      const pos = matVec3(r, atoms.fracs[j]).map((v, k) => v + mag.translations[i][k]);
      const moment = transformAxialMoment(cart, mag.timeReversals[i], atoms.moments[j]);
      const match = atoms.fracs.findIndex((f, k) => {
        if (mag.equivalentAtoms[k] !== j) return false;
        const delta = f.map((v, a) => v - pos[a] - Math.round(v - pos[a]));
        return norm3(vecMat3(delta, atoms.lattice)) < positionTol &&
          sameMoment(moment, atoms.moments[k]);
      });
      if (match < 0) return false;
      seen.add(match);
    }
  }
  return seen.size === atoms.fracs.length;
}

export function formatStructureMcif(atoms, symprec = 1e-2) {
  const [a1, a2, a3] = atoms.lattice;
  const a = norm3(a1);
  const b = norm3(a2);
  const c = norm3(a3);
  const deg = 180 / Math.PI;
  const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const alpha = Math.acos(Math.max(-1, Math.min(1, dot(a2, a3) / (b * c)))) * deg;
  const beta = Math.acos(Math.max(-1, Math.min(1, dot(a1, a3) / (a * c)))) * deg;
  const gamma = Math.acos(Math.max(-1, Math.min(1, dot(a1, a2) / (a * b)))) * deg;

  const mag = findMagneticSymmetryDataset(atoms, symprec);
  const msg = mag.magneticSpacegroup;
  const compact = canExpandExactly(atoms, mag);
  const operations = compact
    ? mag.rotations.map((rotation, i) => formatOperation(rotation, mag.translations[i], mag.timeReversals[i]))
    : ['x,y,z,+1'];

  const lines = [
    '# Magnetic CIF exported by CrystalViz',
    'data_crystalviz_magnetic',
    `_chemical_formula_sum             '${chemicalFormula(atoms.symbols)}'`,
    `_cell_length_a                    ${a.toFixed(9)}`,
    `_cell_length_b                    ${b.toFixed(9)}`,
    `_cell_length_c                    ${c.toFixed(9)}`,
    `_cell_angle_alpha                 ${alpha.toFixed(9)}`,
    `_cell_angle_beta                  ${beta.toFixed(9)}`,
    `_cell_angle_gamma                 ${gamma.toFixed(9)}`,
    `# Calculated BNS: ${msg.bns_symbol} (${msg.bns_number})`,
    ...(msg.ignored_weak_moments ? ['# BNS fit excludes moments within magnetic tolerance'] : []),
    `_space_group_magn.name_BNS        "${compact ? msg.bns_symbol : 'P1'}"`,
    `_space_group_magn.number_BNS      '${compact ? msg.bns_number : '1.1'}'`,
    '',
    'loop_',
    '  _space_group_symop_magn_operation.id',
    '  _space_group_symop_magn_operation.xyz',
    ...operations.map((op, i) => '  ' + (i + 1) + '  ' + op),
    '',
    'loop_',
    '  _space_group_symop_magn_centering.id',
    '  _space_group_symop_magn_centering.xyz',
    '  1  x,y,z,+1',
    '',
    'loop_',
    '  _atom_site_label',
    '  _atom_site_type_symbol',
    '  _atom_site_fract_x',
    '  _atom_site_fract_y',
    '  _atom_site_fract_z',
  ];

  const labels = [];
  const counts = new Map();
  atoms.symbols.forEach((sym, i) => {
    if (compact && mag.equivalentAtoms[i] !== i) return;
    const n = (counts.get(sym) || 0) + 1;
    counts.set(sym, n);
    const lbl = `${sym}${n}`;
    labels[i] = lbl;
    const f = atoms.fracs[i].map(wrap01);
    lines.push(
      `  ${lbl.padEnd(6)} ${sym.padEnd(4)} ${f[0].toFixed(9)}  ${f[1].toFixed(9)}  ${f[2].toFixed(9)}`
    );
  });

  const magRows = [];
  atoms.symbols.forEach((_sym, i) => {
    if (!labels[i]) return;
    const mCart = atoms.moments && atoms.moments[i] ? atoms.moments[i] : [0, 0, 0];
    if (norm3(mCart) > 0) {
      const mc = cartToCrystalAxisMoment(mCart, atoms.lattice);
      // Use round-trippable decimals, including exponents for very small moments.
      magRows.push(`  ${labels[i].padEnd(6)} ${mc.join('  ')}`);
    }
  });

  if (magRows.length) {
    lines.push(
      '',
      'loop_',
      '  _atom_site_moment.label',
      '  _atom_site_moment.crystalaxis_x',
      '  _atom_site_moment.crystalaxis_y',
      '  _atom_site_moment.crystalaxis_z',
      ...magRows
    );
  }

  return `${lines.join('\n')}\n`;
}

// Export precision is independent of the spglib symmetry fit (μB).
export const MAGMOM_ZERO_TOL = 1e-9;

// Only discard transverse components at the same numerical noise floor
// used for printing. Magnetic ordering classification has a looser tolerance.
const magmomNoise = magnitude => Math.max(1e-15, 1e-12 * magnitude);

function formatMagmomComponent(value, vecNorm = 0) {
  // Suppress IEEE-754 floating-point zero noise from coordinate transforms
  // (e.g. ~6.66e-16 in hexagonal cells) while preserving real tiny moments.
  if (Math.abs(value) <= magmomNoise(vecNorm)) return '0.00000000';
  // Avoid rounding a nonzero moment to zero at eight decimal places.
  return Math.abs(value) < 5e-9 ? value.toExponential(8) : value.toFixed(8);
}

export function formatVaspMagmom(atoms) {
  // Use the exact same element-sorted atom order as formatStructureVasp()
  const idx = sortedIndicesByElement(atoms.symbols);
  // Apply the cutoff to the vector norm, never to each Cartesian component.
  const moments = idx.map(i => {
    const moment = atoms.moments?.[i];
    return moment && norm3(moment) > MAGMOM_ZERO_TOL ? moment : [0, 0, 0];
  });
  const nonzero = moments.filter(m => norm3(m) > 0);

  if (!nonzero.length) {
    return `# No magnetic moments assigned (${chemicalFormula(atoms.symbols)})\nISPIN = 1\n`;
  }

  // Check if collinear along a single axis
  const ref = nonzero[0];
  const refN = norm3(ref);
  const refHat = ref.map((v) => v / refN);
  const isCollinear = nonzero.every(m => norm3(cross3(m, refHat)) <= magmomNoise(norm3(m)));

  const speciesOrder = [];
  for (const i of idx) {
    const s = atoms.symbols[i];
    if (!speciesOrder.length || speciesOrder[speciesOrder.length - 1].sym !== s) {
      speciesOrder.push({ sym: s, count: 1 });
    } else {
      speciesOrder[speciesOrder.length - 1].count += 1;
    }
  }
  const orderComment = speciesOrder.map((x) => `${x.sym}:${x.count}`).join('  ');

  const lines = [
    `# VASP MAGMOM generated by CrystalViz (${chemicalFormula(atoms.symbols)})`,
    `# POSCAR atom order: ${orderComment}`,
  ];

  if (isCollinear) {
    // Sign relative to principal axis (prefer +z if aligned with z)
    const axis = refHat[2] < 0 ? refHat.map(v => -v) : refHat;
    const scalars = moments.map((m) => {
      const proj = m[0] * axis[0] + m[1] * axis[1] + m[2] * axis[2];
      return formatMagmomComponent(proj, norm3(m));
    });
    lines.push('ISPIN = 2');
    lines.push(`MAGMOM = ${scalars.join(' ')}`);
  } else {
    const vecs = moments.map((m) => {
      const mNorm = norm3(m);
      return m.map((v) => formatMagmomComponent(v, mNorm)).join(' ');
    });
    lines.push('LNONCOLLINEAR = .TRUE.');
    lines.push(`MAGMOM = ${vecs.join('  ')}`);
  }
  return `${lines.join('\n')}\n`;
}

// ---- Bond detection & structure payload -----------------------------------

const MAX_CUTOFF = 20.0;

export function elementPairs(atoms, scale = 1.2) {
  const syms = [...new Set(atoms.symbols)].sort();
  const pairs = [];
  for (let ia = 0; ia < syms.length; ia++) {
    for (let ib = ia; ib < syms.length; ib++) {
      const a = syms[ia];
      const b = syms[ib];
      const r = covalentRadius(a) + covalentRadius(b);
      pairs.push({ a, b, cutoff: Math.round(r * scale * 100) / 100 });
    }
  }
  return pairs;
}

function pairCutoffMap(pairCutoffs) {
  const map = new Map();
  for (const p of pairCutoffs) {
    const a = Array.isArray(p) ? p[0] : p?.a;
    const b = Array.isArray(p) ? p[1] : p?.b;
    const raw = Array.isArray(p) ? p[2] : p?.cutoff;
    const c = parseFloat(raw);
    if (a && b && Number.isFinite(c) && c > 0) {
      const val = Math.min(c, MAX_CUTOFF);
      map.set(`${a}|${b}`, val);
      map.set(`${b}|${a}`, val);
    }
  }
  return map;
}

function findBonds(
  atoms,
  atomColors,
  magOrbitColors,
  { scale = 1.2, cutoff = null, pairCutoffs = null, showBonds = true } = {}
) {
  const { lattice, symbols, fracs } = atoms;
  const moments = atoms.moments || symbols.map(() => [0, 0, 0]);
  const TOL = 1e-4;

  const fracsWrapped = fracs.map((f) =>
    f.map((v) => {
      let y = (((v + 1e-5) % 1) + 1) % 1 - 1e-5;
      if (y < 0) y += 1;
      if (y >= 1) y -= 1;
      return y;
    })
  );

  const expandedAtoms = [];

  for (let i = 0; i < symbols.length; i++) {
    const f = fracsWrapped[i];
    const sym = symbols[i];
    const color = atomColors[i];
    const magColor = magOrbitColors[i];
    const rad = elementRadius(sym);
    const mCart = moments[i] || [0, 0, 0];
    const mMag = norm3(mCart);
    const mCrystal = mMag > 1e-5 ? cartToCrystalAxisMoment(mCart, lattice) : [0, 0, 0];

    for (const tx of [0, 1]) {
      if (tx === 1 && f[0] >= TOL) continue;
      for (const ty of [0, 1]) {
        if (ty === 1 && f[1] >= TOL) continue;
        for (const tz of [0, 1]) {
          if (tz === 1 && f[2] >= TOL) continue;
          const fracShifted = [f[0] + tx, f[1] + ty, f[2] + tz];
          const cartShifted = vecMat3(fracShifted, lattice);
          expandedAtoms.push({
            element: sym,
            frac: fracShifted,
            cart: cartShifted,
            color,
            radius: rad,
            index: i,
            moment_cart: mCart,
            moment_crystal: mCrystal,
            moment_mag: Math.round(mMag * 1e4) / 1e4,
            mag_orbit_color: magColor,
          });
        }
      }
    }
  }

  const bonds = [];
  if (showBonds && expandedAtoms.length > 0) {
    let pMap = null;
    if (pairCutoffs !== null && pairCutoffs !== undefined) {
      pMap = pairCutoffMap(pairCutoffs);
    }
    const hasCustomPairs = pMap !== null;

    if (!hasCustomPairs || pMap.size > 0) {
      for (let a = 0; a < expandedAtoms.length; a++) {
        const ea = expandedAtoms[a];
        for (let b = a + 1; b < expandedAtoms.length; b++) {
          const eb = expandedAtoms[b];
          let maxD;
          if (hasCustomPairs) {
            maxD = pMap.get(`${ea.element}|${eb.element}`);
            if (!maxD) continue;
          } else if (cutoff !== null && cutoff > 0) {
            maxD = Math.min(Number(cutoff), MAX_CUTOFF);
          } else {
            maxD = (covalentRadius(ea.element) + covalentRadius(eb.element)) * scale;
          }
          const dx = ea.cart[0] - eb.cart[0];
          const dy = ea.cart[1] - eb.cart[1];
          const dz = ea.cart[2] - eb.cart[2];
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 > 1e-6 && d2 <= maxD * maxD) {
            bonds.push({
              a: ea.cart,
              b: eb.cart,
              color_a: ea.color,
              color_b: eb.color,
              el_a: ea.element,
              el_b: eb.element,
            });
          }
        }
      }
    }
  }

  return { expandedAtoms, bonds, ghosts: [] };
}

function cellEdges(lattice) {
  const [a, b, c] = lattice;
  const corner = (i, j, k) => [
    i * a[0] + j * b[0] + k * c[0],
    i * a[1] + j * b[1] + k * c[1],
    i * a[2] + j * b[2] + k * c[2],
  ];
  const edges = [];
  for (const i of [0, 1]) {
    for (const j of [0, 1]) {
      for (const k of [0, 1]) {
        const p = corner(i, j, k);
        if (i === 0) edges.push([p, corner(1, j, k)]);
        if (j === 0) edges.push([p, corner(i, 1, k)]);
        if (k === 0) edges.push([p, corner(i, j, 1)]);
      }
    }
  }
  return edges;
}

function orbitColors(atoms, equiv) {
  const repsByEl = new Map();
  for (let i = 0; i < atoms.symbols.length; i++) {
    const el = atoms.symbols[i];
    const rep = equiv[i];
    if (!repsByEl.has(el)) repsByEl.set(el, []);
    const arr = repsByEl.get(el);
    if (!arr.includes(rep)) arr.push(rep);
  }
  const baseMap = resolveStructureElementColors(atoms.symbols);
  return atoms.symbols.map((el, i) => {
    const reps = repsByEl.get(el);
    const baseHex = baseMap.get(cleanSymbol(el)) || '#7a8ea8';
    return elementVariantColorFromHex(baseHex, reps.indexOf(equiv[i]), reps.length);
  });
}

// High-contrast scientific palette for per-magnetic-orbit arrow coloring
const MAG_ORBIT_PALETTE = [
  '#e0483e', // crimson
  '#2b7de9', // cobalt
  '#d98218', // amber
  '#1f9d73', // emerald
  '#8c4bd6', // violet
  '#c93f7e', // magenta
];

function magneticArrowOrbitColors(atoms, equiv) {
  const moments = atoms.moments || atoms.symbols.map(() => [0, 0, 0]);
  const reps = [];
  for (let i = 0; i < atoms.symbols.length; i++) {
    if (norm3(moments[i] || [0, 0, 0]) <= 1e-4) continue;
    const r = equiv[i];
    if (!reps.includes(r)) reps.push(r);
  }
  return atoms.symbols.map((_, i) => {
    const idx = reps.indexOf(equiv[i]);
    return idx >= 0 ? MAG_ORBIT_PALETTE[idx % MAG_ORBIT_PALETTE.length] : '#e0483e';
  });
}

export function structurePayload(
  atoms,
  { bondScale = 1.2, bondCutoff = null, showBonds = true, bondPairs = null, symprec = 1e-2 } = {}
) {
  const magnetic = hasMagnetism(atoms);
  const magDs = magnetic ? findMagneticSymmetryDataset(atoms, symprec) : null;
  const nucDs = magDs ? magDs.nuclear : findSymmetryDataset(atoms, symprec);
  const activeEquiv = magDs ? magDs.equivalentAtoms : nucDs.equivalentAtoms;

  const atomColors = orbitColors(atoms, activeEquiv);
  const magOrbitColors = magneticArrowOrbitColors(atoms, activeEquiv);
  const { expandedAtoms, bonds, ghosts } = findBonds(atoms, atomColors, magOrbitColors, {
    scale: bondScale,
    cutoff: bondCutoff,
    pairCutoffs: bondPairs,
    showBonds,
  });

  return {
    formula: chemicalFormula(atoms.symbols),
    lattice: atoms.lattice,
    primitive_lattice: primitiveLatticeInFrame(atoms, symprec, magDs ?? nucDs),
    atoms: expandedAtoms,
    ghost_atoms: ghosts,
    bonds,
    bond_pairs: elementPairs(atoms, bondScale),
    cell_edges: cellEdges(atoms.lattice),
    spacegroup: nucDs.spacegroup,
    has_magnetism: magnetic,
    magnetic_spacegroup: magDs ? magDs.magneticSpacegroup : null,
    natoms: atoms.symbols.length,
  };
}
