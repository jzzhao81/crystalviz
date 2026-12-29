import { createApi } from './bridge.js';
import { pathInCell } from '../../lib/export.js';
import * as THREE from 'three';
import { Viewer } from './scene.js';
import { buildStructure, updateBonds, updateMoments } from './structure.js';
import { BZView } from './bz.js';
import * as measure from './measure.js';
import { createUI } from './ui.js';
import { mountMaterials } from './materials.js';

function createMaterial($, rename, openFile) {
  const api = createApi();
  const ui = createUI($);
  let disposed = false;
  let loadId = 0;

  $('btn-about').addEventListener('click', () => document.getElementById('about').showModal());

  const state = {
    view: 'structure',
    cellKind: 'conventional',
    cellLattice: null,
    hasMagnetism: false,
    structureGroup: null,
    atomMeshes: [],
    measureMeshes: [],
    selectedAtom: null,
    measureMode: null,        // null | 'distance' | 'angle'
    measurePicks: [],
    measureObjects: [],
    bzView: null,
    bzData: null,
    bzLoaded: false,
    bondPairs: [],            // [{a, b, cutoff, enabled}] per element pair
    elemColors: {},           // element -> legend override color (kept across bond edits)
    magShow: true,
    magScale: 0.75,
    magColorMode: 'uniform',
    magUniformColor: '#e11d48',
  };

  let viewer;

  function cellName(kind) {
    if (kind === 'magnetic_primitive') return '磁原胞';
    if (kind === 'chemical_primitive') return '非磁原胞';
    if (kind === 'primitive') return '原胞';
    return '常规胞';
  }

  function magOpts() {
    return {
      show: state.magShow,
      scale: state.magScale,
      colorMode: state.magColorMode,
      uniformColor: state.magUniformColor,
    };
  }

  // Dispose a discarded group's materials (geometries are shared module-level
  // constants in structure.js, so only materials are per-build and need freeing).
  function disposeGroupMaterials(group) {
    const seen = new Set();
    group.traverse((o) => {
      const m = o.material;
      if (!m) return;
      for (const x of (Array.isArray(m) ? m : [m])) {
        if (x && x.dispose && !seen.has(x)) {
          seen.add(x);
          x.dispose();
        }
      }
    });
  }

  // Args for api.get_structure: [bond_cutoff, show_bonds, bond_pairs].
  // Before the pair list is known (very first fetch of a structure) we send
  // bond_pairs=null so the backend falls back to its covalent-radii defaults;
  // afterwards we send the user's per-pair choices (only enabled pairs).
  function bondArgs() {
    const show = $('bond-show').checked;
    if (!state.bondPairs.length) return [null, show, null];
    const pairs = state.bondPairs
      .filter((p) => p.enabled)
      .map((p) => ({ a: p.a, b: p.b, cutoff: p.cutoff }));
    return [null, show, pairs];
  }

  // Initialise (or refresh) the per-pair list from a structure payload. Element
  // set is preserved across cell switches, so keep prior enabled/cutoff edits and
  // only reconcile the pair set when the elements actually change.
  function initBondPairs(avail) {
    const prev = new Map(state.bondPairs.map((p) => [`${p.a}-${p.b}`, p]));
    state.bondPairs = (avail || []).map((p) => {
      const old = prev.get(`${p.a}-${p.b}`);
      return old
        ? { a: p.a, b: p.b, cutoff: old.cutoff, enabled: old.enabled }
        : { a: p.a, b: p.b, cutoff: p.cutoff, enabled: true };
    });
    ui.renderBondPairs(state.bondPairs, applyBonds);
  }

  // -- loading -----------------------------------------------------------
  function buildAndShow(resp, forceStructureView, refit = true) {
    if (!resp || !resp.ok) {
      ui.setStatus('解析失败：' + (resp ? resp.error : '无响应'), true);
      return false;
    }
    ui.hideDropHint();
    state.hasMagnetism = Boolean(
      resp.data.structure_has_magnetism !== undefined
        ? resp.data.structure_has_magnetism
        : resp.data.has_magnetism
    );
    state.cellKind = ui.syncCellOptions(state.hasMagnetism, state.cellKind);
    state.cellLattice = resp.data.lattice;
    ui.renderStructInfo(resp.data);
    // Full rebuild (new file / cell switch). buildStructure allocates fresh
    // per-build materials, so dispose the outgoing group's to avoid a GPU leak.
    // (Shared geometries live in structure.js module scope and are left alone.)
    if (state.structureGroup) disposeGroupMaterials(state.structureGroup);
    state.structureGroup = buildStructure(resp.data, state.elemColors, magOpts());
    state.structureGroup.userData.vecGroup.visible = $('latvec-show').checked;
    state.atomMeshes = state.structureGroup.userData.atomMeshes || [];
    state.measureMeshes = state.atomMeshes.concat(state.structureGroup.userData.ghostMeshes || []);
    state.selectedAtom = null;
    state.measureMode = null;
    state.measurePicks = [];
    state.measureObjects = [];
    state._hlMat = null;
    ui.clearSiteSymmetry();
    ui.clearMeasureResults();
    ui.clearInequiv();
    ui.renderLegend(resp.data, state.elemColors, recolorElement);
    updateMeasureButtons();
    if (forceStructureView || state.view === 'structure') {
      if (state.bzView) state.bzView.setActive(false);
      viewer.setContent(state.structureGroup);
      if (refit) viewer.fit(state.structureGroup); // skip to preserve camera on bond-only updates
      if (forceStructureView) { state.view = 'structure'; ui.setActiveTab('structure'); }
    }
    return true;
  }

  function invalidateBZ() {
    state.bzView?.dispose();
    state.bzView = null;
    state.bzData = null;
    state.bzLoaded = false;
    ui.renderKPath([], null);
  }

  // A new structure was loaded: reset the BZ and show the chosen cell.
  async function freshLoad(name) {
    state.cellKind = 'conventional';
    invalidateBZ();
    state.bondPairs = [];     // new structure: drop old pairs so the first fetch uses defaults
    state.elemColors = {};    // new structure: reset custom element colors
    ui.clearBondPairs();      // hide the previous structure's rows during the load round-trip
    const resp = await api.get_structure(state.cellKind, ...bondArgs());
    if (buildAndShow(resp, true)) {
      rename(name, resp.data.formula);
      initBondPairs(resp.data.bond_pairs);
      const msgTag = resp.data.magnetic_spacegroup ? ` · ${resp.data.magnetic_spacegroup.bns_symbol}` : '';
      ui.setStatus(`已载入 ${resp.data.formula}（${resp.data.natoms} 原子，${cellName(state.cellKind)}${msgTag}）`);
      loadSymOps();
      loadInequiv();
    }
  }

  // Cell switch: geometry changes, so keep the camera's current perspective / viewport.
  async function applyCell() {
    if (!state.structureGroup) return;
    ui.setStatus('更新…');
    const resp = await api.get_structure(state.cellKind, ...bondArgs());
    if (buildAndShow(resp, false, false)) {
      initBondPairs(resp.data.bond_pairs);
      ui.setStatus(`${cellName(state.cellKind)}：${resp.data.formula}（${resp.data.natoms} 原子）`);
      loadSymOps();
      loadInequiv();
    }
  }

  // Wyckoff symmetry refinement toggle / tolerance change: push the setting to the
  // backend, then rebuild so the displayed coords, inequivalent atoms and any export
  // all reflect the snapped positions.
  async function applyRefine() {
    const enabled = $('refine-on').checked;
    const tol = parseFloat($('refine-tol').value) || 0.01;
    await api.set_refine(enabled, tol);
    invalidateBZ();
    if (!state.structureGroup) return;   // setting saved; applies once a structure loads
    await applyCell();
    if (!enabled) { ui.setStatus('对称精修已关闭'); return; }
    const rep = await api.refine_report(state.cellKind);
    if (!rep || !rep.ok) return;
    const disp = rep.max_disp.toExponential(1);
    if (rep.nmoved > 0)
      ui.setStatus(`对称精修：${rep.sg.symbol}（SG#${rep.sg.number}），`
        + `${rep.nmoved}/${rep.natoms} 个坐标吸附，最大位移 ${disp} Å`);
    else
      ui.setStatus(`对称精修：仅识别到 ${rep.sg.symbol}（SG#${rep.sg.number}），`
        + '无坐标可吸附——若期望更高对称性请调大容差', true);
  }

  // Bond-only update (show toggle, pair enable/cutoff): swap just the bond/ghost
  // meshes in place — keeps the camera, the selected atom and any measurements,
  // and avoids rebuilding the whole structure on every edit (smoother, no churn).
  async function applyBonds() {
    if (!state.structureGroup) return;
    const resp = await api.get_structure(state.cellKind, ...bondArgs());
    if (!resp || !resp.ok) { ui.setStatus('更新失败：' + (resp ? resp.error : ''), true); return; }
    updateBonds(state.structureGroup, resp.data, state.elemColors);
    state.measureMeshes = state.atomMeshes.concat(state.structureGroup.userData.ghostMeshes || []);
    ui.setStatus(`键：${resp.data.bonds.length} 条`);
  }

  async function loadSymOps() {
    const resp = await api.get_symmetry(state.cellKind);
    if (resp && resp.ok) ui.renderSymOps(resp.data);
  }

  async function loadInequiv() {
    const resp = await api.inequivalent_atoms(state.cellKind);
    if (resp && resp.ok) ui.renderInequiv(resp.data, setClassHighlight);
  }

  function setClassHighlight(members, color) {
    clearClassHighlight();
    clearAtomSelection();
    if (!members) return;
    // `members` are original cell-atom indices (spglib ordering). atomMeshes is in
    // the expanded-payload order — atoms on a cell face/edge/corner are duplicated
    // as periodic in-cell copies, so the array position is NOT the atom index. Match
    // on userData.index instead, and highlight every in-cell copy of each member.
    const want = new Set(members);
    const mat = new THREE.MeshStandardMaterial({ color: new THREE.Color(color), roughness: 0.25, metalness: 0.15 });
    state._hlMat = mat;
    for (const m of state.atomMeshes) {
      if (m.userData && want.has(m.userData.index)) {
        m.userData._hl = true; m.material = mat; m.scale.setScalar(m.userData.baseRadius * 1.35);
      }
    }
  }

  function recolorElement(el, color) {
    state.elemColors[el] = color; // remember so bond-only refreshes keep the color
    const meshes = state.structureGroup && state.structureGroup.userData.elemMeshes
      ? state.structureGroup.userData.elemMeshes[el] : null;
    if (!meshes) return;
    const c = new THREE.Color(color);
    const opaque = new THREE.MeshStandardMaterial({ color: c, roughness: 0.22, metalness: 0.18 });
    const ghost = new THREE.MeshStandardMaterial({ color: c, roughness: 0.22, metalness: 0.18, transparent: true, opacity: 0.4 });
    for (const m of meshes) {
      const mat = m.userData.ghost ? ghost : opaque;
      m.material = mat;
      if (m.userData.baseMaterial) m.userData.baseMaterial = mat; // keep edit through class-highlight
    }
  }

  function clearClassHighlight() {
    for (const m of state.atomMeshes) {
      if (m.userData && m.userData._hl) {
        m.material = m.userData.baseMaterial || m.material;
        m.scale.setScalar(m.userData.baseRadius);
        m.userData._hl = false;
      }
    }
    if (state._hlMat) { state._hlMat.dispose(); state._hlMat = null; }
  }

  function selectAtom(mesh) {
    clearClassHighlight();
    ui.clearInequivActive();
    if (state.selectedAtom && state.selectedAtom !== mesh) {
      state.selectedAtom.scale.setScalar(state.selectedAtom.userData.baseRadius);
    }
    state.selectedAtom = mesh;
    mesh.scale.setScalar(mesh.userData.baseRadius * 1.45);
    api.site_symmetry(mesh.userData.index, state.cellKind).then((resp) => {
      if (resp && resp.ok) {
        const edit = state.cellKind === 'chemical_primitive' ? null : handleMomentEdit;
        ui.renderSiteSymmetry(resp.data, edit);
      } else {
        ui.setStatus('位点对称失败：' + (resp ? resp.error : ''), true);
      }
    });
  }

  async function handleMomentEdit(payload) {
    const keepIdx = payload.index;
    const r = await api.set_moments({ ...payload, kind: state.cellKind });
    if (!r || !r.ok) {
      ui.setStatus('磁矩更新失败：' + (r ? r.error : ''), true);
      return;
    }
    if (r.unchanged) {
      ui.setStatus('磁矩未变');
      return;
    }
    invalidateBZ();

    const resp = await api.get_structure(state.cellKind, ...bondArgs());
    if (buildAndShow(resp, false, false)) {
      initBondPairs(resp.data.bond_pairs);
      loadSymOps();
      loadInequiv();
      const targetMesh = state.atomMeshes.find((m) => m.userData && m.userData.index === keepIdx);
      if (targetMesh) selectAtom(targetMesh);
      const msg = resp.data.magnetic_spacegroup;
      const status = payload.preset === 'zero' ? '已清除全部原子磁矩' : '磁矩已更新';
      ui.setStatus(msg ? `磁矩已更新 · 磁群 ${msg.bns_symbol} (${msg.ordering})` : status);
    }
  }

  function applyMomentStyle() {
    if (!state.structureGroup) return;
    updateMoments(state.structureGroup, null, magOpts());
  }

  function clearAtomSelection() {
    if (state.selectedAtom) {
      state.selectedAtom.scale.setScalar(state.selectedAtom.userData.baseRadius);
    }
    state.selectedAtom = null;
    ui.clearSiteSymmetry();
  }

  // -- measurement -------------------------------------------------------
  function updateMeasureButtons() {
    $('btn-measure-dist').classList.toggle('active', state.measureMode === 'distance');
    $('btn-measure-ang').classList.toggle('active', state.measureMode === 'angle');
  }

  function resetMeasurePicks() {
    for (const m of state.measurePicks) m.scale.setScalar(m.userData.baseRadius);
    state.measurePicks = [];
  }

  function setMeasureMode(mode) {
    state.measureMode = (state.measureMode === mode) ? null : mode;
    resetMeasurePicks();
    clearAtomSelection();
    clearClassHighlight();
    ui.clearInequivActive();
    updateMeasureButtons();
    if (state.measureMode === 'distance') ui.setStatus('点选 2 个原子测距');
    else if (state.measureMode === 'angle') ui.setStatus('点选 3 个原子测角（中间为顶点）');
  }

  function addMeasurePick(mesh) {
    mesh.scale.setScalar(mesh.userData.baseRadius * 1.45);
    state.measurePicks.push(mesh);
    const need = state.measureMode === 'distance' ? 2 : 3;
    if (state.measurePicks.length >= need) completeMeasurement();
  }

  function completeMeasurement() {
    const p = state.measurePicks;
    const el = (m) => m.userData.element;
    let res, text;
    if (state.measureMode === 'distance') {
      res = measure.makeDistance(p[0].position, p[1].position);
      text = `${el(p[0])}–${el(p[1])}: ${res.value.toFixed(3)} Å`;
    } else {
      res = measure.makeAngle(p[0].position, p[1].position, p[2].position);
      text = `${el(p[0])}–${el(p[1])}–${el(p[2])}: ${res.value.toFixed(2)}°`;
    }
    state.structureGroup.add(res.group);
    state.measureObjects.push(res.group);
    ui.addMeasureResult(text);
    resetMeasurePicks(); // restore highlights, ready for another measurement
  }

  function clearMeasurements() {
    for (const obj of state.measureObjects) {
      state.structureGroup.remove(obj);
      obj.traverse((x) => {
        if (x.isCSS2DObject && x.element && x.element.parentNode) {
          x.element.parentNode.removeChild(x.element);
        }
        if (x.geometry) {
          x.geometry.dispose();
        }
        if (x.material) {
          if (Array.isArray(x.material)) {
            x.material.forEach((m) => m.dispose && m.dispose());
          } else if (x.material.dispose) {
            x.material.dispose();
          }
        }
      });
    }
    state.measureObjects = [];
    resetMeasurePicks();
    state.measureMode = null;
    updateMeasureButtons();
    ui.clearMeasureResults();
  }

  // -- views -------------------------------------------------------------
  function setBZMode(mode) {
    if (!state.bzView || !state.bzData) return;
    state.bzView.setMode(mode);
    ui.renderBZMode(state.bzData, state.bzView.mode, setBZMode);
    const label = mode === 'overlay' ? '叠加对比 (磁 BZ + 非磁 BZ)' : (mode === 'chemical' ? '非磁 BZ' : '磁 BZ');
    ui.setStatus(`布里渊区视图：${label}`);
  }

  async function ensureBZ() {
    if (state.bzLoaded) return true;
    ui.setStatus('计算布里渊区…');
    const resp = await api.get_brillouin_zone();
    if (!resp || !resp.ok) {
      ui.setStatus('布里渊区计算失败：' + (resp ? resp.error : '无响应'), true);
      return false;
    }
    state.bzData = resp.data;
    state.bzView = new BZView(viewer, resp.data, onPathChange);
    state.bzView.setVectorsVisible($('bzvec-show').checked);
    ui.renderBZMode(resp.data, state.bzView.mode, setBZMode);
    state.bzLoaded = true;
    ui.setStatus(
      resp.data.has_magnetism && resp.data.folding_ratio > 1.01
        ? `磁布里渊区就绪（折叠比 ${resp.data.folding_ratio}×），可切换对比视图或选点`
        : '布里渊区就绪，点击高对称点加入 k 路径'
    );
    return true;
  }

  async function switchView(view, force = false) {
    if (view === state.view && !force) return;

    if (view === 'structure') {
      if (!state.structureGroup) return;
      if (state.bzView) state.bzView.setActive(false);
      viewer.setContent(state.structureGroup);
      viewer.fit(state.structureGroup, { preserveOrientation: true });
    } else {
      if (!state.structureGroup) { ui.setStatus('请先载入结构', true); return; }
      if (!(await ensureBZ())) return;
      viewer.setContent(state.bzView.group);
      viewer.fit(state.bzView.group, { preserveOrientation: true });
      state.bzView.setActive(true);
      onPathChange(state.bzView.path);
    }
    state.view = view;
    ui.setActiveTab(view);
  }

  // -- k-path ------------------------------------------------------------
  function onPathChange(path) {
    $('kpath-basis').textContent = `列表和导出使用${cellName(state.cellKind)}的倒格分数坐标，与当前 POSCAR 一致。`;
    ui.renderKPath(pathInCell(path, state.cellLattice), i => state.bzView.removeAt(i));
  }

  async function exportKpath() {
    if (!state.bzView) return;
    const path = state.bzView.path;
    if (path.length < 2) { ui.setStatus('至少选 2 个高对称点', true); return; }
    const fmt = $('kpath-fmt').value;
    const resp = await api.export_kpath(path, fmt, 20, state.cellKind);
    if (!resp || !resp.ok) { ui.setStatus('导出失败：' + (resp ? resp.error : ''), true); return; }
    ui.setStatus(resp.saved ? `已保存：${resp.saved}` : '已取消保存');
  }

  async function exportStructure() {
    if (!state.structureGroup) { ui.setStatus('请先载入结构', true); return; }
    const fmt = $('export-fmt').value;
    const resp = await api.export_structure(state.cellKind, fmt);
    if (resp && resp.ok && resp.saved) ui.setStatus(`已保存：${resp.saved}`);
    else if (resp && resp.ok) ui.setStatus('已取消保存');
    else ui.setStatus('导出失败：' + (resp ? resp.error : ''), true);
  }

  async function exportPNG() {
    if (!state.structureGroup) { ui.setStatus('请先载入结构', true); return; }
    const resp = await api.save_image(viewer.exportPNG());
    if (resp && resp.ok && resp.saved) ui.setStatus(`已保存：${resp.saved}`);
    else if (resp && resp.ok) ui.setStatus('已取消保存');
    else ui.setStatus('保存失败', true);
  }

  // -- boot --------------------------------------------------------------
  function boot() {
    viewer = new Viewer($('viewport'));
    $('btn-open').addEventListener('click', openFile);
    $('tab-structure').addEventListener('click', () => switchView('structure'));
    $('tab-bz').addEventListener('click', () => switchView('bz'));
    $('btn-png').addEventListener('click', exportPNG);
    $('btn-export-struct').addEventListener('click', exportStructure);
    $('btn-export').addEventListener('click', exportKpath);
    $('bg-select').addEventListener('change', (e) => {
      viewer.setBackground(e.target.value);
      $('viewport').classList.toggle('bg-light', e.target.value === 'light');
      document.body.classList.toggle('bg-light', e.target.value === 'light');
    });
    $('render-select').addEventListener('change', (e) => {
      viewer.setRenderStyle(e.target.value);
    });
    $('cell-select').addEventListener('change', (e) => { state.cellKind = e.target.value; applyCell(); });
    $('refine-on').addEventListener('change', applyRefine);
    $('refine-tol').addEventListener('change', () => { if ($('refine-on').checked) applyRefine(); });
    $('proj-select').addEventListener('change', (e) => viewer.setProjection(e.target.value));
    const step = $('turn-step');
    $('orientation').addEventListener('click', e => {
      const button = e.target.closest('button');
      if (!button) return;
      const { axis, turn } = button.dataset;
      if (axis) return viewer.viewAlong(axis);
      const angle = step.valueAsNumber;
      if (!Number.isFinite(angle) || angle <= 0) {
        ui.setStatus('旋转步长需大于 0°', true);
        step.focus();
        step.select();
        return;
      }
      viewer.rotateStep(turn, angle);
    });
    $('bond-show').addEventListener('change', applyBonds);
    $('mag-show').addEventListener('change', (e) => {
      state.magShow = e.target.checked;
      applyMomentStyle();
    });
    $('mag-scale').addEventListener('input', (e) => {
      state.magScale = parseFloat(e.target.value) || 0.75;
      applyMomentStyle();
    });
    $('mag-color-mode').addEventListener('change', (e) => {
      state.magColorMode = e.target.value;
      $('mag-color').disabled = state.magColorMode === 'orbit';
      applyMomentStyle();
    });
    $('mag-color').addEventListener('input', (e) => {
      state.magUniformColor = e.target.value;
      applyMomentStyle();
    });
    $('latvec-show').addEventListener('change', (e) => {
      if (state.structureGroup) state.structureGroup.userData.vecGroup.visible = e.target.checked;
    });
    $('bzvec-show').addEventListener('change', (e) => {
      if (state.bzView) state.bzView.setVectorsVisible(e.target.checked);
    });
    $('btn-measure-dist').addEventListener('click', () => setMeasureMode('distance'));
    $('btn-measure-ang').addEventListener('click', () => setMeasureMode('angle'));
    $('btn-measure-clear').addEventListener('click', clearMeasurements);
    $('btn-kpath-clear').addEventListener('click', () => state.bzView && state.bzView.clearPath());
    $('btn-kpath-suggest').addEventListener('click', () => state.bzView && state.bzView.loadSuggested());
    wireAtomPicking();
    wireSamples();
    ui.setStatus('就绪');
  }

  async function wireSamples() {
    const sel = $('sample-select');
    if (!sel) return;
    try {
      const resp = await api.list_samples();
      if (!resp || !resp.ok || !resp.samples.length) {
        sel.classList.add('hidden');
        return;
      }
      for (const name of resp.samples) {
        const opt = document.createElement('option');
        opt.value = name;
        opt.textContent = name;
        sel.appendChild(opt);
      }
      sel.addEventListener('change', async () => {
        const name = sel.value;
        if (!name) return;
        ++loadId;
        ui.setStatus('解析中…');
        const r = await api.load_sample(name);
        if (!r || !r.ok) { ui.setStatus('解析失败：' + (r ? r.error : ''), true); return; }
        await freshLoad(name);
      });
    } catch {
      sel.classList.add('hidden');
    }
  }

  // Click an atom in the structure view -> show its site symmetry.
  function wireAtomPicking() {
    const dom = viewer.renderer.domElement;
    let downXY = null;
    dom.addEventListener('pointerdown', (e) => {
      if (state.view === 'structure') downXY = [e.clientX, e.clientY];
    });
    dom.addEventListener('pointerup', (e) => {
      if (state.view !== 'structure' || !downXY) { downXY = null; return; }
      const dx = e.clientX - downXY[0], dy = e.clientY - downXY[1];
      downXY = null;
      if (dx * dx + dy * dy > 25) return; // orbit drag, not a click
      if (state.measureMode) {
        const hit = viewer.pick(e, state.measureMeshes);
        if (hit) addMeasurePick(hit);
      } else {
        const hit = viewer.pick(e, state.atomMeshes);
        if (hit) selectAtom(hit); else clearAtomSelection();
      }
    });
    dom.addEventListener('pointermove', (e) => {
      if (state.view !== 'structure' || e.buttons !== 0) return; // skip hover while dragging
      const meshes = state.measureMode ? state.measureMeshes : state.atomMeshes;
      dom.style.cursor = viewer.pick(e, meshes) ? 'pointer' : 'default';
    });
  }

  boot();
  return {
    viewer, state,
    setStatus: ui.setStatus,
    async loadFile(file) {
      const request = ++loadId;
      ui.setStatus('解析中…');
      let content;
      try {
        content = await file.text();
      } catch {
        if (!disposed && request === loadId) ui.setStatus('无法读取 ' + file.name, true);
        return;
      }
      if (disposed || request !== loadId) return;
      const resp = await api.load_from_text(file.name, content);
      if (!resp.ok) { ui.setStatus('解析失败：' + resp.error, true); return; }
      $('sample-select').value = '';
      await freshLoad(file.name);
    },
    dispose() {
      disposed = true;
      ui.dispose();
      state.bzView?.dispose();
      if (state.structureGroup) disposeGroupMaterials(state.structureGroup);
      viewer.dispose();
    },
  };
}

mountMaterials(createMaterial);
