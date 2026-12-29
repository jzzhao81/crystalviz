import assert from 'node:assert/strict';
import test from 'node:test';
import { createApi } from '../web/js/bridge.js';
import { formatKpath, pathInCell, pathSegments, suggestedPoints } from '../lib/export.js';
import { brillouinZone } from '../lib/brillouin.js';
import { parseCif, formatStructureMcif, formatVaspMagmom } from '../lib/crystal.js';
import { findMagneticSymmetryDataset, hasMagnetism, matDet3, matInv3, matTranspose3, standardizedMagneticAtoms, vecMat3 } from '../lib/symmetry.js';

const api = createApi();
const expected = {
  'Co3Sn2S2_FM.mcif': ['166.101', "R-3m'", 'III', 36],
  'Mn3Sn_NonCollinear.mcif': ['63.464', "Cm'cm'", 'III', 8],
  'MnO_AFM.mcif': ['167.108', 'R_I-3c', 'IV', 72],
  'RuO2_Altermagnet.mcif': ['136.499', "P4_2'/mnm'", 'III', 16],
};

async function check(result) {
  const response = await result;
  assert.ok(response.ok, response.error);
  return response.data;
}

for (const [name, text] of Object.entries(CRYSTALVIZ_SAMPLES)) {
  await check(api.load_sample(name));
  const view = await check(api.get_structure());
  const ops = await check(api.get_symmetry());
  const bz = await check(api.get_brillouin_zone());
  await check(api.inequivalent_atoms());
  await check(api.site_symmetry(0));
  console.log(name, view.natoms, view.spacegroup.symbol, ops.order, bz.folding_ratio);
  if (name === 'co3sn2s2.cif' || name === 'Co3Sn2S2_FM.mcif') {
    assert.deepEqual([view.natoms, view.spacegroup.symbol], [21, 'R-3m']);
  }
  if (name === 'KV3Sb5.cif') {
    assert.deepEqual([view.natoms, view.spacegroup.symbol], [9, 'P6/mmm']);
  }
  if (!expected[name]) continue;
  const atoms = parseCif(text);
  const [number, symbol, type, order] = expected[name];
  const msg = view.magnetic_spacegroup;
  assert.deepEqual([msg.bns_number, msg.bns_symbol, msg.type, ops.order], expected[name]);
  assert.equal(msg.unitary_order + msg.antiunitary_order, order);
  assert.equal(bz.folding_ratio, type === 'IV' ? 2 : 1);
  assert.equal(atoms.meta.magneticSpacegroup.bns_number, number);
  atoms.meta.magneticSpacegroup = { bns_symbol: 'P1', bns_number: '1.1' };
  const output = formatStructureMcif(atoms);
  assert.ok(output.includes('Calculated BNS: ' + symbol + ' (' + number + ')'));
  if (name.startsWith('RuO2')) assert.match(output, /number_BNS\s+'136\.499'/);
  const result = findMagneticSymmetryDataset(atoms);
  assert.equal(result.magneticSpacegroup.bns_symbol, symbol);
  const primitive = standardizedMagneticAtoms(atoms, 'magnetic_primitive');
  const roundtrip = parseCif(formatStructureMcif(primitive));
  assert.equal(findMagneticSymmetryDataset(roundtrip).magneticSpacegroup.bns_number, number);
}

test('materials loaded from the same file keep independent moments and BZ data', async () => {
  const left = createApi(), right = createApi();
  for (const material of [left, right]) await check(material.load_sample('MnO_AFM.mcif'));
  await check(left.set_moments({ mode: 'element', element: 'Mn', moment: [0, 0, 1] }));
  assert.equal((await check(left.get_brillouin_zone())).folding_ratio, 1);
  assert.equal((await check(right.get_brillouin_zone())).folding_ratio, 2);
  assert.equal((await check(right.get_structure())).magnetic_spacegroup.bns_number, '167.108');
});

test('MnO chemical FCC points lie on the correct features of the drawn BZ', () => {
  const atoms = parseCif(CRYSTALVIZ_SAMPLES['MnO_AFM.mcif']);
  const { chemical_bz: zone, magnetic_bz: mag, folding_ratio } = brillouinZone(atoms);
  assert.equal(folding_ratio, 2);
  assert.ok(mag.high_sym_points.some(p => p.label === 'P1'));
  const { vertices, faces, high_sym_points: points } = zone;
  assert.deepEqual(points.map(p => p.label), ['Γ', 'X', 'W', 'K', 'L', 'U']);
  const mean = ids => [0, 1, 2].map(i =>
    ids.reduce((sum, j) => sum + vertices[j][i], 0) / ids.length);
  const edges = faces.flatMap(f => f.map((v, i) => [v, f[(i + 1) % f.length]]));
  const onSquare = edge => faces.some(f => f.length === 4 && edge.every(v => f.includes(v)));
  const features = {
    'Γ': [[0, 0, 0]], W: vertices,
    K: edges.filter(e => !onSquare(e)).map(mean),
    U: edges.filter(onSquare).map(mean),
    X: faces.filter(f => f.length === 4).map(mean),
    L: faces.filter(f => f.length === 6).map(mean),
  };
  for (const p of points) {
    const cart = vecMat3(p.coord_frac, zone.reciprocal_lattice);
    assert.deepEqual(p.coord_cart, cart);
    // The sample's rounded lattice constants differ slightly from ideal FCC.
    assert.ok(features[p.label].some(q => Math.hypot(...q.map((x, i) => x - cart[i])) < 1e-6), p.label);
  }
});

await check(api.load_sample('RuO2_Altermagnet.mcif'));
await check(api.set_moments({ mode: 'element', element: 'Ru', moment: [0, 0, 1] }));
const edited = (await check(api.get_structure())).magnetic_spacegroup;
assert.notEqual(edited.bns_number, '136.499');
assert.equal(edited.source_bns, null);
assert.equal(edited.total_moment_mag, 2);
const tilted = formatVaspMagmom({ symbols: ['Fe', 'Fe'], moments: [[0,0,2], [0.2,0,-2]] });
assert.match(tilted, /LNONCOLLINEAR/);
assert.match(tilted, /0\.2000/);
assert.doesNotMatch(tilted, /LSORBIT/);

const invalid = CRYSTALVIZ_SAMPLES['RuO2_Altermagnet.mcif'].replace('y,x,-z,-1', 'y,x,-z,+1');
assert.throws(() => parseCif(invalid), /冲突/);
const input = parseCif(CRYSTALVIZ_SAMPLES['MnO_AFM.mcif']);
input.moments = input.symbols.map(() => [0, 0, 0]);
const gray = findMagneticSymmetryDataset(input);
assert.equal(gray.magneticSpacegroup.type, 'II');
assert.equal(gray.magneticSpacegroup.unitary_order, gray.magneticSpacegroup.antiunitary_order);
assert.ok(gray.timeReversals.includes(-1));

test('weak canting survives magnetic classification and VASP export', () => {
  const fe = {
    symbols: ['Fe', 'Fe'],
    lattice: [[4, 0, 0], [0, 4, 0], [0, 0, 4]],
    fracs: [[0, 0, 0], [0.5, 0.5, 0.5]],
    moments: [[0, 0, 2], [0.001, 0, -2]],
  };
  const output = formatVaspMagmom(fe);
  assert.match(output, /LNONCOLLINEAR/);
  const values = output.match(/^MAGMOM = (.+)$/m)[1].trim().split(/\s+/).map(Number);
  assert.deepEqual(values, fe.moments.flat());
  assert.match(findMagneticSymmetryDataset(fe).magneticSpacegroup.ordering, /Coplanar AFM/);
  fe.moments[1][0] = 0;
  assert.match(formatVaspMagmom(fe), /ISPIN = 2/);
});

test('mCIF preserves inequivalent moment magnitudes within the symmetry fit tolerance', () => {
  const ru = parseCif(CRYSTALVIZ_SAMPLES['RuO2_Altermagnet.mcif']);
  ru.moments[1][2] = -1.20005;
  const output = formatStructureMcif(ru);
  assert.match(output, /number_BNS\s+'1\.1'/);
  const restored = parseCif(output);
  assert.ok(Math.abs(restored.moments[1][2] + 1.20005) < 1e-7);
});

test('mCIF retains small nonzero moments at explicit sites', () => {
  const ru = parseCif(CRYSTALVIZ_SAMPLES['RuO2_Altermagnet.mcif']);
  ru.moments[2][2] = 5e-7;
  const restored = parseCif(formatStructureMcif(ru));
  assert.ok(Math.abs(restored.moments[2][2] - 5e-7) < 1e-7);
});

test('mCIF rejects opposite weak moments on one site', () => {
  const weak = CRYSTALVIZ_SAMPLES['RuO2_Altermagnet.mcif'].replace('1.20000', '0.00300');
  assert.doesNotThrow(() => parseCif(weak));
  assert.throws(() => parseCif(weak.replace('y,x,-z,-1', 'y,x,-z,+1')), /冲突/);
});

test('mCIF keeps small displacements even when the fitted group relates the sites', () => {
  const ru = parseCif(CRYSTALVIZ_SAMPLES['RuO2_Altermagnet.mcif']);
  ru.fracs[1][0] += 1e-5;
  const restored = parseCif(formatStructureMcif(ru));
  const error = Math.abs(restored.fracs[1][0] - ru.fracs[1][0]) * ru.lattice[0][0];
  assert.ok(error < 1e-7);
});

test('collinear MAGMOM keeps eight decimals in POSCAR order', () => {
  const out = formatVaspMagmom({
    symbols: ['Ru', 'Ru', 'O'],
    moments: [[0, 0, 0.003], [0, 0, -0.003], [0, 0, 0]],
  });
  assert.match(out, /ISPIN = 2/);
  assert.match(out, /^MAGMOM = 0\.00000000 0\.00300000 -0\.00300000$/m);
});

test('MAGMOM exports weak AFM moments below the magnetic symmetry tolerance', () => {
  const ru = parseCif(CRYSTALVIZ_SAMPLES['RuO2_Altermagnet.mcif'].replace('1.20000', '0.00005'));
  assert.equal(hasMagnetism(ru), false);
  for (const kind of ['conventional', 'primitive']) {
    const cell = standardizedMagneticAtoms(ru, kind);
    const output = formatVaspMagmom(cell);
    assert.match(output, /ISPIN = 2/);
    assert.match(output, / 0\.00005000 -0\.00005000$/m);
  }
  const chemical = standardizedMagneticAtoms(ru, 'chemical_primitive');
  assert.match(formatVaspMagmom(chemical), /ISPIN = 1/);
});

test('a weak perpendicular site triggers three-component MAGMOM export', () => {
  const fe = {
    symbols: ['Fe', 'Fe'],
    lattice: [[4, 0, 0], [0, 4, 0], [0, 0, 4]],
    fracs: [[0, 0, 0], [0.5, 0.5, 0.5]],
    moments: [[0, 0, 2], [0.00005012, 0, 0]],
  };
  const result = findMagneticSymmetryDataset(fe);
  assert.equal(result.magneticSpacegroup.ignored_weak_moments, true);
  const out = formatVaspMagmom(fe);
  assert.match(out, /LNONCOLLINEAR = .TRUE./);
  assert.match(out, /^MAGMOM = 0\.00000000 0\.00000000 2\.00000000\s+0\.00005012 0\.00000000 0\.00000000$/m);
});

test('MAGMOM uses its own zero threshold and retains values below a fixed decimal step', () => {
  const output = z => formatVaspMagmom({ symbols: ['Fe'], moments: [[0, 0, z]] });
  assert.match(output(0), /ISPIN = 1/);
  assert.match(output(1e-9), /ISPIN = 1/);
  assert.match(output(2e-9), /MAGMOM = 2\.00000000e-9/);
  assert.match(output(-1e-8), /MAGMOM = -0\.00000001/);
  assert.match(output(1e-4), /MAGMOM = 0\.00010000/);
  const diagonal = formatVaspMagmom({
    symbols: ['Fe', 'Fe'],
    moments: [[0, 0, 2], [8e-10, -8e-10, 0]],
  });
  assert.match(diagonal, /8\.00000000e-10 -8\.00000000e-10/);
});

test('a reduced cell cannot represent opposite weak moments on one merged site', async () => {
  const weak = CRYSTALVIZ_SAMPLES['MnO_AFM.mcif'].replace('4.50000', '0.00005');
  await check(api.load_from_text('weak.mcif', weak));
  for (const fmt of ['magmom', 'mcif']) {
    const result = await api.export_structure('primitive', fmt);
    assert.equal(result.ok, false);
    assert.match(result.error, /常规胞/);
  }
});

test('MAGMOM suppresses floating-point zero dust from non-orthogonal crystal axes', () => {
  const mn3sn = parseCif(CRYSTALVIZ_SAMPLES['Mn3Sn_NonCollinear.mcif']);
  const out = formatVaspMagmom(mn3sn);
  assert.doesNotMatch(out, /e-1[56789]/i);
  assert.match(out, /^MAGMOM = 0\.00000000 2\.99999860 0\.00000000/m);
});

test('a single-site edit cannot overwrite different moments merged in a primitive cell', async () => {
  const text = CRYSTALVIZ_SAMPLES['MnO_AFM.mcif'].replace('4.50000', '0.00005');
  await check(api.load_from_text('weak.mcif', text));
  const before = await check(api.get_structure());
  const site = await check(api.site_symmetry(0, 'primitive'));
  for (const moment of [site.moment_cart, [0, 0, 1]]) {
    const result = await api.set_moments({ kind: 'primitive', index: 0, moment });
    assert.equal(result.ok, false);
    assert.match(result.error, /常规胞/);
  }
  const after = await check(api.get_structure());
  assert.deepEqual(after.atoms.map(a => a.moment_cart), before.atoms.map(a => a.moment_cart));
  await check(api.set_moments({ kind: 'conventional', index: 0, moment: [0, 0, 0.00006] }));
  assert.ok((await check(api.site_symmetry(1))).moment_cart[2] < 0);
});

test('mCIF round trips both signs of weak Mn moments at their original sites', () => {
  for (const value of ['0.00000004', '0.00000002', '0.000000002', '0.00000000025']) {
    const input = parseCif(CRYSTALVIZ_SAMPLES['MnO_AFM.mcif'].replace('4.50000', value));
    const output = formatStructureMcif(input);
    const restored = parseCif(output);
    assert.equal(restored.symbols.length, input.symbols.length);
    for (const [i, symbol] of input.symbols.entries()) {
      if (symbol !== 'Mn') continue;
      const j = restored.fracs.findIndex(f => f.every((v, k) => Math.abs(v - input.fracs[i][k]) < 1e-8));
      assert.ok(j >= 0);
      assert.ok(Math.abs(restored.moments[j][2] - input.moments[i][2]) < Number(value) * 1e-10);
    }
  }
});

test('FM and AFM presets use the supplied magnitude or default to 2 for zero', async () => {
  await check(api.load_sample('RuO2_Altermagnet.mcif'));
  for (const preset of ['fm_z', 'afm_z']) {
    for (const value of [0.03, 0.003, 0.00005, 1.4e-8, 0]) {
      const moment = [0, -value, 0];
      await check(api.set_moments({ mode: 'preset', preset, element: 'Ru', moment }));
      const magnitude = value || 2;
      assert.deepEqual((await check(api.site_symmetry(0))).moment_cart, [0, 0, magnitude]);
      const sign = preset === 'fm_z' ? 1 : -1;
      assert.deepEqual((await check(api.site_symmetry(1))).moment_cart, [0, 0, sign * magnitude]);
    }
  }
});

test('an unchanged crystal-axis edit keeps the raw vector and imported BNS metadata', async () => {
  await check(api.load_sample('Mn3Sn_NonCollinear.mcif'));
  const site = await check(api.site_symmetry(2));
  const result = await api.set_moments({ index: 2, frame: 'crystal', moment: site.moment_crystal });
  assert.equal(result.unchanged, true);
  assert.deepEqual((await check(api.site_symmetry(2))).moment_cart, site.moment_cart);
  assert.equal((await check(api.get_structure())).magnetic_spacegroup.source_bns.bns_number, '63.464');
});

test('editing a consistent primitive site updates its translation copies', async () => {
  await check(api.load_sample('MnO_AFM.mcif'));
  await check(api.set_moments({ kind: 'magnetic_primitive', index: 0, moment: [0, 0, 4.2] }));
  const cell = await check(api.get_structure());
  const mn = new Map(cell.atoms.filter(a => a.element === 'Mn').map(a => [a.index, a.moment_cart[2]]));
  assert.equal([...mn.values()].filter(z => z === 4.2).length, 3);
  assert.equal([...mn.values()].filter(z => z < 0).length, 3);
});

for (const edit of [
  { mode: 'atom' },
  { mode: 'element' },
  { mode: 'preset', preset: 'fm_z' },
  { mode: 'preset', preset: 'afm_z' },
  { mode: 'preset', preset: 'zero' },
]) {
  test('chemical primitive rejects moment edit: ' + (edit.preset || edit.mode), async () => {
    await check(api.load_sample('RuO2_Altermagnet.mcif'));
    const before = await check(api.get_structure('conventional'));
    const res = await api.set_moments({
      ...edit, kind: 'chemical_primitive', index: 0, element: 'Ru', moment: [0, 0, 0],
    });
    assert.equal(res.ok, false);
    assert.match(res.error, /非磁原胞/);
    const after = await check(api.get_structure('conventional'));
    assert.deepEqual(after.atoms.map(a => a.moment_cart), before.atoms.map(a => a.moment_cart));
    assert.deepEqual(after.magnetic_spacegroup, before.magnetic_spacegroup);
  });
}

test('mCIF rejects contradictory moments regardless of scale or operation order', () => {
  for (const value of ['0.00003', '2e-9', '2e-12']) {
    const valid = CRYSTALVIZ_SAMPLES['RuO2_Altermagnet.mcif'].replace('1.20000', value);
    assert.doesNotThrow(() => parseCif(valid));
    const bad = valid.replace('y,x,-z,-1', 'y,x,-z,+1');
    const reversed = bad.replace(/1  x,y,z,\+1\n2  -x,-y,z,\+1\n3  y,x,-z,\+1/, rows =>
      rows.split('\n').reverse().join('\n'));
    assert.notEqual(reversed, bad);
    for (const text of [bad, reversed, valid + '\nRu1 0 0 -' + value + '\n']) {
      assert.throws(() => parseCif(text), /冲突/);
    }
  }
});

test('vector MAGMOM retains transverse components below the ordering angle tolerance', () => {
  const output = x => formatVaspMagmom({ symbols: ['Fe', 'Fe'], moments: [[0, 0, 2], [x, 0, -2]] });
  for (const x of [1e-5, -1e-6, 1e-8, 2e-9]) {
    const text = output(x);
    assert.match(text, /LNONCOLLINEAR/);
    assert.deepEqual(text.match(/^MAGMOM = (.+)$/m)[1].split(/\s+/).map(Number), [0, 0, 2, x, 0, -2]);
  }
  assert.match(output(1e-16), /ISPIN = 2/);
});

// Check the actual rendered faces, independently of lattice classification.
function checkZonePoints(zone, onBoundary = false) {
  for (const p of zone.high_sym_points) {
    assert.deepEqual(p.coord_cart, vecMat3(p.coord_frac, zone.reciprocal_lattice));
    let nearest = Infinity;
    for (const face of zone.faces) {
      const [a, b, c] = face.map(i => zone.vertices[i]);
      const normal = matInv3([a, b, c]);
      const coefficients = vecMat3(p.coord_cart, normal);
      const slack = 1 - coefficients.reduce((x, y) => x + y);
      assert.ok(slack >= -1e-7, p.label + ' outside first zone');
      nearest = Math.min(nearest, Math.abs(slack));
    }
    if (onBoundary && p.label !== 'Γ') assert.ok(nearest < 1e-7, p.label);
  }
}

test('helical magnetic supercell recovers the BCT2 chemical path in the input frame', () => {
  const layers = Array.from({ length: 8 }, (_, i) => i);
  const atoms = {
    lattice: [[3, 0, 0], [0, 3, 0], [0, 0, 32]],
    fracs: layers.map(i => [i % 2 / 2, i % 2 / 2, i / 8]),
    symbols: layers.map(() => 'Fe'),
    moments: layers.map(i => [Math.cos(i * Math.PI / 4), Math.sin(i * Math.PI / 4), 0]),
  };
  const { chemical_bz: zone, magnetic_bz: mag, folding_ratio } = brillouinZone(atoms);
  assert.equal(folding_ratio, 8);
  checkZonePoints(zone, true);
  checkZonePoints(mag, true);
  const path = suggestedPoints(zone);
  assert.deepEqual(path.map(p => p.label), ['Γ','X','Y','Σ','Γ','Z','Σ1','N','P','Y1','Z','X','P']);
  assert.deepEqual(pathSegments(path).map(pair => pair.map(p => p.label)), zone.suggested_path);
  const points = Object.fromEntries(pathInCell(path, atoms.lattice).map(p => [p.label, p.coord_frac]));
  assert.ok(Math.abs(points.Σ[0] - (1 + (3 / 8) ** 2) / 2) < 1e-9);
  assert.ok(Math.abs(points.Z[2] - 4) < 1e-9);
  assert.match(formatKpath(pathInCell(path, atoms.lattice)), /4\.00000000\s+! Z/);
});

test('BCT1 and BCT2 survive rotated and sheared primitive presentations', () => {
  for (const c of [2, 7]) {
    const zone = brillouinZone({
      lattice: [[0, 3, 0], [-3, 12, 0], [-1.5, 1.5, c / 2]],
      fracs: [[0, 0, 0]], symbols: ['Fe'], moments: [[0, 0, 0]],
    });
    checkZonePoints(zone, true);
    assert.ok(zone.high_sym_points.some(p => p.label === (c < 3 ? 'Z1' : 'Σ1')));
  }
});

test('changing the primitive basis preserves the rendered BZ and its volume', () => {
  const zone = lattice => brillouinZone({
    lattice, fracs: [[0, 0, 0]], symbols: ['Si'], moments: [[0, 0, 0]],
  });
  for (const basis of [
    [[4, 0, 0], [0, 4, 0], [0, 0, 4]],
    [[3, 0, 0], [0.7, 4, 0], [-1.3, 1, 7]],
  ]) {
    const standard = zone(basis);
    for (const shear of [3, 4, -9]) {
      const changed = zone([basis[0], basis[1].map((v, i) => v + shear * basis[0][i]), basis[2]]);
      checkZonePoints(changed);
      const { vertices, faces } = changed;
      assert.equal(vertices.length, standard.vertices.length);
      for (const p of vertices) {
        assert.ok(standard.vertices.some(q => Math.hypot(...q.map((x, i) => x - p[i])) < 1e-7));
      }
      let volume = 0;
      for (const f of faces) {
        for (let i = 1; i + 1 < f.length; i++) {
          volume += Math.abs(matDet3([vertices[f[0]], vertices[f[i]], vertices[f[i+1]]])) / 6;
        }
      }
      assert.ok(Math.abs(volume / standard.volume - 1) < 1e-8);
      if (basis[1][0] === 0) {
        assert.deepEqual(changed.high_sym_points.map(p => p.label), ['Γ', 'X', 'M', 'R']);
        for (const p of changed.high_sym_points) {
          assert.ok(p.coord_cart.every(x => Math.abs(x) <= Math.PI / 4 + 1e-8));
        }
      }
    }
  }
});

test('suggested paths preserve all breaks in both export formats', () => {
  for (const name of ['MnO_AFM.mcif', 'Co3Sn2S2_FM.mcif']) {
    const zone = brillouinZone(parseCif(CRYSTALVIZ_SAMPLES[name])).magnetic_bz;
    const path = suggestedPoints(zone);
    assert.deepEqual(pathSegments(path).map(([a,b]) => [a.label, b.label]), zone.suggested_path);
    assert.equal(pathSegments(path).length, 9);
    assert.deepEqual(path.filter(p => p.breakBefore).map(p => p.label), ['Q', 'L']);
    assert.equal(zone.high_sym_points.some(p => p.breakBefore), false);
    const vasp = formatKpath(path).split('\n').filter(l => l.includes('!'));
    assert.deepEqual(vasp.map(l => l.split('! ')[1]), zone.suggested_path.flat());
    const qe = formatKpath(path, 'qe').trim().split('\n').slice(2);
    assert.deepEqual(qe.filter(l => / 0  !/.test(l)).map(l => l.split('! ')[1]), ['X', 'Z']);
    assert.throws(() => formatKpath([path[0], { ...path[1], breakBefore: true }]), /孤立点/);
  }
});

test('MnO k-paths preserve Cartesian wavevectors in all three POSCAR settings', () => {
  const atoms = parseCif(CRYSTALVIZ_SAMPLES['MnO_AFM.mcif']);
  const bz = brillouinZone(atoms);
  for (const kind of ['conventional', 'magnetic_primitive', 'chemical_primitive']) {
    const { lattice } = standardizedMagneticAtoms(atoms, kind);
    const reciprocal = matTranspose3(matInv3(lattice)).map(v => v.map(x => x * 2 * Math.PI));
    for (const zone of [bz.magnetic_bz, bz.chemical_bz]) {
      const path = pathInCell(suggestedPoints(zone), lattice);
      for (const fmt of ['vasp', 'qe']) {
        const lines = formatKpath(path, fmt).split('\n').filter(l => l.includes('!'));
        const expected = fmt === 'vasp' ? pathSegments(path).flat() : path;
        assert.equal(lines.length, expected.length);
        lines.forEach((l, i) => {
          const frac = l.trim().split(/\s+/).slice(0, 3).map(Number);
          const cart = vecMat3(frac, reciprocal);
          assert.ok(cart.every((x, k) => Math.abs(x - expected[i].coord_cart[k]) < 5e-8));
        });
      }
    }
  }
});
