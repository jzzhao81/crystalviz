import * as THREE from 'three';
import { pathSegments, suggestedPoints } from '../../lib/export.js';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { basisArrows, AXIS_COLORS } from './arrows.js';

const FACE_COLOR = 0x4da3ff;
const EDGE_COLOR = 0x8fbdf0;
const CHEM_FACE_COLOR = 0xf59e0b;
const CHEM_EDGE_COLOR = 0xe59e36;
const MAG_POINT_COLOR = 0x2286f5;
const CHEM_POINT_COLOR = 0xf59e0b;
const PATH_COLOR = 0xff6b6b;

const _CYL = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true);
_CYL.userData.shared = true;
const _UP = new THREE.Vector3(0, 1, 0);

function _edgeCyl(a, b, radius, mat) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const m = new THREE.Mesh(_CYL, mat);
  m.scale.set(radius, dir.length(), radius);
  m.position.copy(a).addScaledVector(dir, 0.5);
  m.quaternion.setFromUnitVectors(_UP, dir.normalize());
  return m;
}

// Keep labels close to their projected point. If a name is obstructed,
// try the nearest free space on either side of the obstacle.
function labelOffset(item, obstacles) {
  const blocked = obstacles.filter(q => item.top < q.bottom + 2 && q.top < item.bottom + 2)
    .map(q => [q.left - item.right - 2, q.right - item.left + 2]);
  return [0, ...blocked.flat()].sort((a, b) => Math.abs(a) - Math.abs(b)).find(d =>
    Math.abs(d) <= 18 && blocked.every(([left, right]) => d <= left || d >= right));
}

export class BZView {
  constructor(viewer, data, onChange, initialMode = null) {
    this.viewer = viewer;
    this.data = data;
    this.onChange = onChange;
    this.group = new THREE.Group();
    this.group.userData.layoutLabels = camera => this._layoutLabels(camera);
    this.enabled = false;
    this._hover = null;
    this._vectorsVisible = true;
    this.mode = initialMode || (data.has_magnetism ? (data.folding_ratio > 1.01 ? 'overlay' : 'magnetic') : 'chemical');

    this._raycaster = new THREE.Raycaster();
    this._pointer = new THREE.Vector2();
    this._down = null;

    // Build both shells once in the same Cartesian frame. Mode switches
    // only change visibility and which reciprocal basis handles picks.
    this.chemical = this._renderZone(data.chemical_bz || data, {
      faceColor: CHEM_FACE_COLOR, faceOpacity: 0.055,
      edgeColor: CHEM_EDGE_COLOR, edgeOpacity: 0.72, edgeScale: 0.0042,
      pointColor: CHEM_POINT_COLOR, pointScale: 0.021,
      labelClass: 'kpoint-label chem', labelY: -0.55,
      referencePoints: data.magnetic_bz?.high_sym_points, renderOrder: 1,
    });
    this.magnetic = data.has_magnetism ? this._renderZone(data.magnetic_bz, {
      faceColor: FACE_COLOR, faceOpacity: 0.14,
      edgeColor: EDGE_COLOR, edgeOpacity: 1, edgeScale: 0.006,
      pointColor: MAG_POINT_COLOR, pointScale: 0.03,
      labelClass: 'kpoint-label mag', labelY: 1.55, renderOrder: 2,
    }) : null;
    this._showLayers();

    this._onMove = this._onMove.bind(this);
    this._onDown = this._onDown.bind(this);
    this._onUp = this._onUp.bind(this);
    const dom = this.viewer.renderer.domElement;
    dom.addEventListener('pointermove', this._onMove);
    dom.addEventListener('pointerdown', this._onDown);
    dom.addEventListener('pointerup', this._onUp);
  }

  get pickables() { return this.activeLayer.points; }
  get vecGroup() { return this.activeLayer.vectors; }
  get path() { return this.activeLayer.path; }

  _clearObjects() {
    if (this._hover) {
      this._hover = null;
    }
    const disposedGeo = new Set();
    const disposedMat = new Set();
    this.group.traverse((o) => {
      if (o.isCSS2DObject && o.element && o.element.parentNode) {
        o.element.parentNode.removeChild(o.element);
      }
      if (o.geometry && o.geometry !== _CYL && !o.geometry.userData?.shared && !disposedGeo.has(o.geometry)) {
        disposedGeo.add(o.geometry);
        o.geometry.dispose();
      }
      if (o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const mat of mats) {
          if (mat && mat.dispose && !disposedMat.has(mat)) {
            disposedMat.add(mat);
            mat.dispose();
          }
        }
      }
    });
    while (this.group.children.length) {
      this.group.remove(this.group.children[0]);
    }
    this.activeLayer = this.chemical = this.magnetic = null;
  }

  _renderZone(zone, opts) {
    const group = new THREE.Group();
    const points = [];
    this.group.add(group);
    const V = zone.vertices.map((v) => new THREE.Vector3().fromArray(v));
    let extent = 1;
    for (const v of V) extent = Math.max(extent, v.length());

    const faceMat = new THREE.MeshBasicMaterial({
      color: opts.faceColor,
      transparent: true,
      opacity: opts.faceOpacity,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const edgeMat = new THREE.MeshBasicMaterial({
      color: opts.edgeColor,
      transparent: opts.edgeOpacity < 1,
      opacity: opts.edgeOpacity,
    });
    const edgeR = extent * opts.edgeScale;
    const seen = new Set();

    for (const f of zone.faces) {
      const tri = [];
      for (let i = 1; i < f.length - 1; i++) tri.push(V[f[0]], V[f[i]], V[f[i + 1]]);
      const fg = new THREE.BufferGeometry().setFromPoints(tri);
      fg.computeVertexNormals();
      const fm = new THREE.Mesh(fg, faceMat);
      fm.renderOrder = opts.renderOrder;
      group.add(fm);

      for (let i = 0; i < f.length; i++) {
        const a = f[i], b = f[(i + 1) % f.length];
        const key = a < b ? `${a}_${b}` : `${b}_${a}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const cy = _edgeCyl(V[a], V[b], edgeR, edgeMat);
        cy.renderOrder = opts.renderOrder;
        group.add(cy);
      }
    }

    const r = extent * opts.pointScale;

    for (const p of zone.high_sym_points || []) {
      // At a shared position draw only the back of a larger amber sphere.
      // The opaque blue point in front then has an amber rim, without
      // displacing either point or changing the magnetic picking radius.
      const shared = opts.referencePoints?.some(q =>
        q.coord_cart.every((x, i) => Math.abs(x - p.coord_cart[i]) < 1e-6));
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(shared ? r * 1.8 : r, 16, 12),
        new THREE.MeshBasicMaterial({
          color: opts.pointColor,
          side: shared ? THREE.BackSide : THREE.FrontSide,
        })
      );
      mesh.position.fromArray(p.coord_cart);
      mesh.userData = p;
      group.add(mesh);
      points.push(mesh);

      const div = document.createElement('div');
      div.className = opts.labelClass;
      div.textContent = p.label;
      const label = new CSS2DObject(div);
      // Shared points such as Γ have the same 3D position. Put the two
      // labels on opposite sides in screen space, even after rotation.
      label.center.y = opts.labelY;
      mesh.add(label);
    }

    const vectors = basisArrows(
      zone.reciprocal_lattice,
      ['b₁', 'b₂', 'b₃'], AXIS_COLORS,
      { shaftR: extent * 0.009, headR: extent * 0.03, headLen: extent * 0.09 }
    );
    group.add(vectors);
    return { zone, group, points, vectors, path: [], line: null };
  }

  _showLayers() {
    this._lastProjection = null;
    this.activeLayer = this.mode === 'chemical' ? this.chemical : this.magnetic;
    for (const layer of [this.chemical, this.magnetic]) {
      if (!layer) continue;
      layer.group.visible = this.mode === 'overlay' || layer === this.activeLayer;
      layer.vectors.visible = this._vectorsVisible && layer === this.activeLayer;
      if (layer.line) layer.line.visible = layer === this.activeLayer;
    }
  }

  // CSS2DRenderer positions labels even for points behind one another.
  // Only hide the text. Keep all meshes, pick targets and path data intact.
  _layoutLabels(camera) {
    const { clientWidth: w, clientHeight: h } = this.viewer.container;
    const projection = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (this._lastProjection?.equals(projection) && w === this._width && h === this._height) return;
    this._lastProjection = projection;
    this._width = w;
    this._height = h;
    const labels = [], markers = [];
    for (const layer of [this.magnetic, this.chemical]) {
      if (!layer?.group.visible) continue;
      for (const mesh of layer.points) {
        const label = mesh.children[0];
        const el = label.element;
        const { width, height } = el.getBoundingClientRect();
        if (!width || !height) continue;
        const p = new THREE.Vector3().setFromMatrixPosition(mesh.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
        const depth = camera.isPerspectiveCamera ? -p.z : 1;
        p.applyMatrix4(camera.projectionMatrix);
        const x = p.x * w / 2, y = -p.y * h / 2;
        const r = mesh.geometry.parameters.radius * h * camera.projectionMatrix.elements[5] / (2 * depth);
        markers.push({ left: x - r, right: x + r, top: y - r, bottom: y + r });
        const left = x - label.center.x * width, top = y - label.center.y * height;
        labels.push({ el, x, y, z: p.z, left, right: left + width, top, bottom: top + height });
      }
    }
    const kept = [];
    for (const item of labels.sort((a, b) => a.z - b.z)) {
      // Different depths on one sightline: keep only the nearest. Genuine
      // shared sites use opposite label offsets to show both zone colours.
      const behind = kept.some(q => Math.abs(q.z - item.z) > 1e-9 &&
        Math.hypot(q.x - item.x, q.y - item.y) < 8);
      // A quarter turn can put a neighbour under a label. Place the name
      // beside its own point so a vertical series remains unambiguous.
      const obstacles = [...kept, ...markers];
      let dx = labelOffset(item, obstacles), dy = 0;
      if (!behind && dx !== 0 && labelOffset(item, markers) !== 0) {
        const shift = item.y - (item.top + item.bottom) / 2;
        const side = { ...item, top: item.top + shift, bottom: item.bottom + shift };
        const offset = labelOffset(side, obstacles);
        if (offset !== undefined) {
          dx = offset;
          dy = shift;
        }
      }
      dx ??= labelOffset(item, kept);
      const hidden = behind || dx === undefined;
      item.el.style.visibility = hidden ? 'hidden' : '';
      item.el.style.marginLeft = !hidden && dx ? dx + 'px' : '';
      item.el.style.marginTop = !hidden && dy ? dy + 'px' : '';
      if (!hidden) kept.push({ ...item, left: item.left + dx, right: item.right + dx,
        top: item.top + dy, bottom: item.bottom + dy });
    }
  }

  setMode(mode) {
    if (!this.magnetic || mode === this.mode) return;
    if (this._hover) {
      this._setHover(this._hover, false);
      this._hover = null;
    }
    this._down = null;
    this.mode = mode;
    this._showLayers();
    this._emit();
  }

  setVectorsVisible(on) {
    this._vectorsVisible = !!on;
    this._showLayers();
  }

  setActive(on) {
    this.enabled = on;
    if (!on && this._hover) { this._setHover(this._hover, false); this._hover = null; }
  }

  // -- picking ----------------------------------------------------------
  _ndc(e) {
    const r = this.viewer.renderer.domElement.getBoundingClientRect();
    this._pointer.x = ((e.clientX - r.left) / r.width) * 2 - 1;
    this._pointer.y = -((e.clientY - r.top) / r.height) * 2 + 1;
  }

  _pick() {
    this._raycaster.setFromCamera(this._pointer, this.viewer.camera);
    const hits = this._raycaster.intersectObjects(this.pickables, false);
    return hits.length ? hits[0].object : null;
  }

  _setHover(mesh, on) { mesh.scale.setScalar(on ? 1.7 : 1); }

  _onMove(e) {
    if (!this.enabled || e.buttons !== 0) return; // skip hover-picking while dragging
    this._ndc(e);
    const hit = this._pick();
    if (hit !== this._hover) {
      if (this._hover) this._setHover(this._hover, false);
      this._hover = hit;
      if (hit) this._setHover(hit, true);
      this.viewer.renderer.domElement.style.cursor = hit ? 'pointer' : 'default';
    }
  }

  _onDown(e) { if (this.enabled) this._down = [e.clientX, e.clientY]; }

  _onUp(e) {
    if (!this.enabled || !this._down) return;
    const dx = e.clientX - this._down[0], dy = e.clientY - this._down[1];
    this._down = null;
    if (dx * dx + dy * dy > 25) return; // it was an orbit drag, not a click
    this._ndc(e);
    const hit = this._pick();
    if (hit) this.addPoint(hit.userData);
  }

  // -- k-path -----------------------------------------------------------
  addPoint(p) { this.path.push(p); this._refreshLine(); this._emit(); }
  removeAt(i) {
    const [removed] = this.path.splice(i, 1);
    if (removed?.breakBefore && this.path[i]) {
      this.path[i] = { ...this.path[i], breakBefore: true };
    }
    this._refreshLine();
    this._emit();
  }
  clearPath() { this.path.length = 0; this._refreshLine(); this._emit(); }

  loadSuggested() {
    this.activeLayer.path = suggestedPoints(this.activeLayer.zone);
    this._refreshLine();
    this._emit();
  }

  _refreshLine() {
    const layer = this.activeLayer;
    if (layer.line) {
      layer.group.remove(layer.line);
      layer.line.geometry.dispose();
      layer.line.material.dispose();
      layer.line = null;
    }
    const pairs = pathSegments(this.path);
    if (!pairs.length) return;
    const pts = pairs.flat().map(p => new THREE.Vector3().fromArray(p.coord_cart));
    const g = new THREE.BufferGeometry().setFromPoints(pts);
    layer.line = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: PATH_COLOR }));
    layer.line.renderOrder = 3;
    layer.group.add(layer.line);
  }

  _emit() { if (this.onChange) this.onChange(this.path); }

  dispose() {
    const dom = this.viewer.renderer.domElement;
    dom.removeEventListener('pointermove', this._onMove);
    dom.removeEventListener('pointerdown', this._onDown);
    dom.removeEventListener('pointerup', this._onUp);
    this._clearObjects();
  }
}
