import * as THREE from 'three';
import { basisArrows, AXIS_COLORS } from './arrows.js';

const SPHERE_GEO = new THREE.SphereGeometry(1, 24, 16);
const CYL_GEO = new THREE.CylinderGeometry(1, 1, 1, 12, 1, true); // unit, along +Y
const MAG_SHAFT_GEO = new THREE.CylinderGeometry(1, 1, 1, 16, 1, false);
const MAG_HEAD_GEO = new THREE.ConeGeometry(1, 1, 20, 1, false);
const MAG_CAP_GEO = new THREE.SphereGeometry(1, 14, 10);
SPHERE_GEO.userData.shared = true;
CYL_GEO.userData.shared = true;
MAG_SHAFT_GEO.userData.shared = true;
MAG_HEAD_GEO.userData.shared = true;
MAG_CAP_GEO.userData.shared = true;

const UP = new THREE.Vector3(0, 1, 0);
const BOND_R = 0.13;
const CELL_R = 0.03;

function ball(cart, color, radius, ghost, cache) {
  const key = color + (ghost ? 'g' : '');
  let mat = cache[key];
  if (!mat) {
    mat = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.22,
      metalness: 0.18,
      transparent: ghost,
      opacity: ghost ? 0.4 : 1,
    });
    cache[key] = mat;
  }
  const m = new THREE.Mesh(SPHERE_GEO, mat);
  m.position.fromArray(cart);
  m.scale.setScalar(radius);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function stickV(va, vb, radius, mat) {
  const dir = new THREE.Vector3().subVectors(vb, va);
  const len = dir.length();
  const m = new THREE.Mesh(CYL_GEO, mat);
  m.scale.set(radius, len, radius);
  m.position.copy(va).addScaledVector(dir, 0.5);
  m.quaternion.setFromUnitVectors(UP, dir.normalize());
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

// Color resolver: an element override (from legend recoloring) wins over the
// per-orbit data color. `colorOverride` may be undefined → always the data color.
function resolver(colorOverride) {
  return colorOverride
    ? (el, dataColor) => colorOverride[el] || dataColor
    : (el, dataColor) => dataColor;
}

// Build VESTA-style centered 3D magnetic moment arrows passing symmetrically
// through each magnetic atom's center. Length scales with |m| (μB) while
// guaranteeing visibility outside the atom sphere even for small moments.
function buildMomentArrows(data, magOpts = {}) {
  const group = new THREE.Group();
  group.userData = { momentGroup: true };
  const show = magOpts.show !== false;
  group.visible = show;
  if (!data || !data.atoms || !data.atoms.length) return group;

  const scale = Number.isFinite(Number(magOpts.scale)) ? Number(magOpts.scale) : 0.75;
  const colorMode = magOpts.colorMode || 'uniform'; // 'uniform' | 'orbit'
  const uniformColor = magOpts.uniformColor || '#e11d48';

  const matCache = {};
  const getMat = (hex) => {
    let m = matCache[hex];
    if (!m) {
      m = new THREE.MeshStandardMaterial({
        color: new THREE.Color(hex),
        roughness: 0.26,
        metalness: 0.22,
      });
      matCache[hex] = m;
    }
    return m;
  };

  let maxMag = 0;
  for (const a of data.atoms) {
    const mag = Number(a.moment_mag || 0);
    if (mag > maxMag) maxMag = mag;
  }
  if (maxMag <= 1e-4) return group;

  for (const a of data.atoms) {
    const mag = Number(a.moment_mag || 0);
    if (mag <= 1e-4 || !a.moment_cart) continue;
    const dir = new THREE.Vector3().fromArray(a.moment_cart);
    const dirLen = dir.length();
    if (dirLen <= 1e-6) continue;
    dir.divideScalar(dirLen);

    const relMag = mag / maxMag; // normalized in (0, 1] per material
    const atomR = Number(a.radius || 0.45);
    const protrusion = (0.24 + 1.65 * relMag) * scale;
    const totalLen = 2 * atomR + protrusion;
    const shaftR = Math.min(0.115, Math.max(0.068, atomR * 0.15));
    const headR = shaftR * 2.55;
    const headLen = Math.min(totalLen * 0.36, headR * 2.45);
    const shaftLen = Math.max(0.14, totalLen - headLen);

    const color = colorMode === 'orbit'
      ? (a.mag_orbit_color || uniformColor)
      : uniformColor;
    const mat = getMat(color);

    const arrow = new THREE.Group();
    arrow.position.fromArray(a.cart);
    arrow.quaternion.setFromUnitVectors(UP, dir);
    arrow.userData = { moment: true, atomIndex: a.index };

    // Centered through atom center: tail at -totalLen/2, tip at +totalLen/2
    const shaft = new THREE.Mesh(MAG_SHAFT_GEO, mat);
    shaft.scale.set(shaftR, shaftLen, shaftR);
    shaft.position.set(0, -totalLen * 0.5 + shaftLen * 0.5, 0);
    shaft.castShadow = true;
    shaft.receiveShadow = true;
    arrow.add(shaft);

    const head = new THREE.Mesh(MAG_HEAD_GEO, mat);
    head.scale.set(headR, headLen, headR);
    head.position.set(0, totalLen * 0.5 - headLen * 0.5, 0);
    head.castShadow = true;
    head.receiveShadow = true;
    arrow.add(head);

    const cap = new THREE.Mesh(MAG_CAP_GEO, mat);
    cap.scale.setScalar(shaftR);
    cap.position.set(0, -totalLen * 0.5, 0);
    cap.castShadow = true;
    cap.receiveShadow = true;
    arrow.add(cap);

    group.add(arrow);
  }
  return group;
}

// Build ghost-atom balls + two-tone bond sticks into `group`, registering each
// in `elemMeshes` for recoloring; returns the ghost meshes. Shared by the full
// build and the in-place bond refresh so the two stay identical.
function addBondsAndGhosts(group, data, matCache, elemMeshes, colorOf) {
  const reg = (el, mesh) => { (elemMeshes[el] = elemMeshes[el] || []).push(mesh); };
  const ghostMeshes = [];
  for (const g of data.ghost_atoms || []) {
    const m = ball(g.cart, colorOf(g.element, g.color), g.radius, true, matCache);
    m.userData = { ghost: true, element: g.element, baseRadius: g.radius };
    group.add(m);
    ghostMeshes.push(m);
    reg(g.element, m);
  }

  const bondMatCache = {};
  const bondMat = (color) => {
    let m = bondMatCache[color];
    if (!m) { m = new THREE.MeshStandardMaterial({ color, roughness: 0.3, metalness: 0.1 }); bondMatCache[color] = m; }
    return m;
  };
  const mid = new THREE.Vector3();
  for (const b of data.bonds) {
    const va = new THREE.Vector3().fromArray(b.a);
    const vb = new THREE.Vector3().fromArray(b.b);
    mid.copy(va).add(vb).multiplyScalar(0.5);
    const h1 = stickV(va, mid.clone(), BOND_R, bondMat(colorOf(b.el_a, b.color_a)));
    const h2 = stickV(mid.clone(), vb, BOND_R, bondMat(colorOf(b.el_b, b.color_b)));
    h1.userData = { bond: true }; h2.userData = { bond: true };
    group.add(h1); group.add(h2);
    reg(b.el_a, h1); reg(b.el_b, h2);
  }
  return ghostMeshes;
}

export function buildStructure(data, colorOverride, magOpts) {
  const group = new THREE.Group();
  const matCache = {};
  const colorOf = resolver(colorOverride);

  const atomMeshes = [];
  const elemMeshes = {}; // element -> meshes (atoms + ghosts + bond halves), for recoloring
  const reg = (el, mesh) => { (elemMeshes[el] = elemMeshes[el] || []).push(mesh); };

  data.atoms.forEach((a, i) => {
    const m = ball(a.cart, colorOf(a.element, a.color), a.radius, false, matCache);
    m.userData = {
      index: a.index !== undefined ? a.index : i,
      element: a.element,
      baseRadius: a.radius,
      baseMaterial: m.material
    };
    group.add(m);
    atomMeshes.push(m);
    reg(a.element, m);
  });

  const ghostMeshes = addBondsAndGhosts(group, data, matCache, elemMeshes, colorOf);

  group.userData.atomMeshes = atomMeshes; // real atoms (site symmetry)
  group.userData.ghostMeshes = ghostMeshes; // periodic images (measurement only)
  group.userData.elemMeshes = elemMeshes;
  group.userData.lastData = data;

  // VESTA-style centered magnetic moment arrows
  const momentGroup = buildMomentArrows(data, magOpts);
  group.add(momentGroup);
  group.userData.momentGroup = momentGroup;

  // Cell edges as thin cylinders (WebGL ignores LineBasicMaterial.linewidth).
  const cellMat = new THREE.MeshStandardMaterial({ color: 0x808996, roughness: 0.5, metalness: 0.1 });
  for (const e of data.cell_edges) {
    const cy = stickV(new THREE.Vector3().fromArray(e[0]),
                      new THREE.Vector3().fromArray(e[1]), CELL_R, cellMat);
    cy.castShadow = false;
    cy.receiveShadow = false;
    group.add(cy);
  }

  // Primitive-cell lattice vectors a1,a2,a3 (backend guarantees they are in the
  // displayed cell's Cartesian frame, so they overlay correctly even when the
  // conventional cell is shown). Toggled from main.js via userData.vecGroup.
  const vecGroup = basisArrows(
    data.primitive_lattice || data.lattice,
    ['a₁', 'a₂', 'a₃'], AXIS_COLORS,
    { shaftR: 0.06, headR: 0.18, headLen: 0.55 }
  );
  group.add(vecGroup);
  group.userData.vecGroup = vecGroup;

  return group;
}

// Replace only the magnetic moment arrows in an existing structure group,
// keeping camera, atoms, bonds, selection and measurements untouched.
export function updateMoments(group, data, magOpts) {
  if (!group) return group;
  const old = group.userData.momentGroup;
  if (old) {
    group.remove(old);
    const disposed = new Set();
    old.traverse((o) => {
      if (o.material && !disposed.has(o.material)) {
        disposed.add(o.material);
        o.material.dispose && o.material.dispose();
      }
    });
  }
  const src = data || group.userData.lastData;
  if (data) group.userData.lastData = data;
  const next = buildMomentArrows(src, magOpts);
  group.add(next);
  group.userData.momentGroup = next;
  return group;
}

// Replace only the bonds + ghost atoms in an existing structure group, leaving
// atoms (and any selection highlight), cell edges and measurement objects in
// place — so a bond-length edit doesn't tear down or refit the rest of the
// scene. Old bond/ghost materials are disposed to avoid leaking on rapid edits.
export function updateBonds(group, data, colorOverride) {
  const ud = group.userData;
  const elemMeshes = ud.elemMeshes || (ud.elemMeshes = {});
  const stale = group.children.filter((o) => o.userData && (o.userData.bond || o.userData.ghost));
  for (const o of stale) {
    group.remove(o);
    if (o.material && o.material.dispose) o.material.dispose();
  }
  for (const el of Object.keys(elemMeshes)) {
    elemMeshes[el] = elemMeshes[el].filter((m) => !(m.userData && (m.userData.bond || m.userData.ghost)));
  }
  ud.ghostMeshes = addBondsAndGhosts(group, data, {}, elemMeshes, resolver(colorOverride));
  ud.lastData = data;
  return group;
}
