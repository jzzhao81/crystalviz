import {
  formatStructureCif,
  formatStructureMcif,
  formatStructureVasp,
  formatVaspMagmom,
  loadAtomsFromText,
  structurePayload,
} from '../../lib/crystal.js';
import {
  crystalAxisToCartMoment,
  findSymmetryDataset,
  hasMagnetism,
  inequivalentAtoms,
  norm3,
  sameMoment,
  siteSymmetry,
  standardizedMagneticAtoms,
  symmetrizedAtoms,
  symmetryOperations,
  vecMat3,
} from '../../lib/symmetry.js';
import { brillouinZone } from '../../lib/brillouin.js';
import { formatKpath, pathInCell } from '../../lib/export.js';

const state = {
  atoms: null,
  refine: false,
  symprec: 1e-2,
};

function baseCellAtoms(kind) {
  const symprec = state.refine ? state.symprec : 1e-2;
  if (kind === 'primitive' || kind === 'magnetic_primitive' || kind === 'chemical_primitive' || kind === 'conventional') {
    return standardizedMagneticAtoms(state.atoms, kind, symprec);
  }
  return state.atoms;
}

function cellAtoms(kind) {
  let atoms = baseCellAtoms(kind);
  if (state.refine) {
    atoms = symmetrizedAtoms(atoms, state.symprec);
  }
  return atoms;
}

// State is private to this document, including when two tabs open the same file.
const samples = CRYSTALVIZ_SAMPLES;
const tolerance = () => state.refine ? state.symprec : 1e-2;
let pendingFile = null;

function refineReport(kind) {
  const base = baseCellAtoms(kind);
  const refined = symmetrizedAtoms(base, state.symprec);
  const ds = findSymmetryDataset(refined, state.symprec);
  let nmoved = 0;
  let maxDisp = 0;
  for (let i = 0; i < base.fracs.length; i++) {
    const df = [0, 1, 2].map((k) => {
      const d = refined.fracs[i][k] - base.fracs[i][k];
      return d - Math.round(d);
    });
    const disp = norm3(vecMat3(df, base.lattice));
    if (disp > 1e-6) nmoved += 1;
    if (disp > maxDisp) maxDisp = disp;
  }
  return {
    ok: true,
    sg: ds.spacegroup,
    symprec: state.symprec,
    natoms: base.fracs.length,
    nmoved,
    max_disp: maxDisp,
  };
}

function editMoments(payload) {
  const {
    mode = 'atom',
    index = 0,
    element = '',
    moment = [0, 0, 0],
    frame = 'cart',
    preset = '',
    kind = 'conventional',
  } = payload;

  // The chemical primitive drops magnetic order, including the vectors
  // used as defaults by element-wide edits and presets.
  if (kind === 'chemical_primitive') {
    throw new Error('非磁原胞忽略磁矩，请切回常规胞或磁原胞编辑磁矩');
  }

  if (!state.atoms.moments || state.atoms.moments.length !== state.atoms.symbols.length) {
    state.atoms.moments = state.atoms.symbols.map(() => [0, 0, 0]);
  }

  const current = cellAtoms(kind);
  const rawM = Array.isArray(moment) && moment.length === 3
    ? moment.map((v) => (Number.isFinite(Number(v)) ? Number(v) : 0))
    : [0, 0, 0];
  const mCart = frame === 'crystal'
    ? crystalAxisToCartMoment(rawM, current.lattice)
    : rawM;

  if (mode === 'preset') {
    const mag = Math.hypot(...mCart) || 2.0;
    if (preset === 'zero') {
      state.atoms.moments = state.atoms.symbols.map(() => [0, 0, 0]);
    } else {
      const targetEl = element || (current.symbols[index] || state.atoms.symbols[0]);
      let toggle = 0;
      for (let i = 0; i < state.atoms.symbols.length; i++) {
        if (state.atoms.symbols[i] !== targetEl) continue;
        if (preset === 'fm_z') {
          state.atoms.moments[i] = [0, 0, mag];
        } else if (preset === 'afm_z') {
          const sign = toggle % 2 === 0 ? 1 : -1;
          state.atoms.moments[i] = [0, 0, sign * mag];
          toggle += 1;
        }
      }
    }
  } else if (mode === 'element') {
    const targetEl = element || current.symbols[index];
    for (let i = 0; i < state.atoms.symbols.length; i++) {
      if (state.atoms.symbols[i] === targetEl) {
        state.atoms.moments[i] = [...mCart];
      }
    }
  } else {
    // Only edit images merged into this site by primitive-cell reduction.
    if (!Number.isInteger(index) || index < 0 || index >= current.symbols.length) {
      throw new Error('请选择有效的原子');
    }
    const sources = current.sourceIndices?.[index] ?? [index];
    assertSiteMomentsConsistent(sources, '编辑该位点');
    if (sameMoment(state.atoms.moments[sources[0]], mCart)) return { ok: true, unchanged: true };
    for (const source of sources) {
      state.atoms.moments[source] = [...mCart];
    }
  }

  state.atoms.meta.momentsEdited = true;
  return { ok: true };
}

function assertSiteMomentsConsistent(sources, action) {
  const moments = state.atoms.moments;
  const first = moments[sources[0]];
  if (sources.some(i => !sameMoment(first, moments[i]))) {
    throw new Error(`原胞合并了磁矩不同的位点，请切回常规胞${action}`);
  }
}

function structureFile(kind, fmt) {
  const atoms = cellAtoms(kind);
  if (kind !== 'chemical_primitive' && atoms.sourceIndices && (fmt === 'mcif' || fmt === 'magmom')) {
    const action = fmt === 'mcif' ? '导出 mCIF' : '导出 POSCAR 和 MAGMOM';
    for (const sources of atoms.sourceIndices) assertSiteMomentsConsistent(sources, action);
  }
  let text;
  let filename;
  if (fmt === 'mcif') {
    text = formatStructureMcif(atoms, tolerance());
    filename = `structure_${kind}.mcif`;
  } else if (fmt === 'magmom') {
    text = formatVaspMagmom(atoms);
    filename = `MAGMOM_${kind}.txt`;
  } else if (fmt === 'cif') {
    text = formatStructureCif(atoms);
    filename = `structure_${kind}.cif`;
  } else {
    text = formatStructureVasp(atoms);
    filename = `POSCAR_${kind}`;
  }
  return { filename, text };
}

function triggerDownload(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function saveText(filename, text) {
  triggerDownload(filename, new Blob([text], { type: 'text/plain;charset=utf-8' }));
  return { ok: true, saved: filename, text };
}

function loadText(filename, content) {
  if (typeof content !== 'string') throw new Error('无法读取结构文件');
  const atoms = loadAtomsFromText(content, filename);
  // Validate before replacing the current structure.
  structurePayload(atoms, { showBonds: false, symprec: tolerance() });
  state.atoms = atoms;
  return { ok: true };
}

function query(fn) {
  return async (...args) => {
    try {
      return await fn(...args);
    } catch (error) {
      return { ok: false, error: error.message };
    }
  };
}

export const api = {
  open_file_dialog() {
    return new Promise((resolve) => {
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = '.mcif,.cif,.vasp,.poscar,.POSCAR,*/*';
      inp.style.display = 'none';
      document.body.appendChild(inp);

      let settled = false;
      const finish = (val) => {
        if (settled) return;
        settled = true;
        document.body.removeChild(inp);
        resolve(val);
      };

      inp.addEventListener('change', () => {
        const file = inp.files && inp.files[0];
        if (!file) return finish(null);
        const reader = new FileReader();
        reader.onload = () => {
          pendingFile = { name: file.name, content: String(reader.result || '') };
          finish(file.name);
        };
        reader.onerror = () => finish(null);
        reader.readAsText(file);
      });

      inp.addEventListener('cancel', () => finish(null));
      inp.click();
    });
  },

  list_samples: query(() => ({ ok: true, samples: Object.keys(samples) })),
  load_sample: query(name => loadText(name, samples[name])),
  load_structure: query(name => {
    if (pendingFile?.name !== name) throw new Error('请重新选择结构文件');
    const { content } = pendingFile;
    pendingFile = null;
    return loadText(name, content);
  }),
  load_from_text: query(loadText),
  set_refine: query((enabled, symprec) => {
    state.refine = Boolean(enabled);
    if (Number.isFinite(Number(symprec)) && Number(symprec) > 0) state.symprec = Number(symprec);
    return { ok: true, refine: state.refine, symprec: state.symprec };
  }),
  refine_report: query(refineReport),
  get_structure: query((kind = 'conventional', bondCutoff = null, showBonds = true, bondPairs = null) => {
    const data = structurePayload(cellAtoms(kind), { bondCutoff, showBonds, bondPairs, symprec: tolerance() });
    data.structure_has_magnetism = hasMagnetism(state.atoms);
    return { ok: true, data };
  }),
  get_symmetry: query(kind => ({ ok: true, data: symmetryOperations(cellAtoms(kind), tolerance()) })),
  inequivalent_atoms: query(kind => ({ ok: true, data: inequivalentAtoms(cellAtoms(kind), tolerance()) })),
  site_symmetry: query((index, kind) => ({ ok: true, data: siteSymmetry(cellAtoms(kind), index, tolerance()) })),
  get_brillouin_zone: query(() => ({ ok: true, data: brillouinZone(cellAtoms('conventional'), tolerance()) })),
  set_moments: query(payload => {
    const previous = state.atoms;
    state.atoms = { ...previous, moments: [...previous.moments], meta: { ...previous.meta } };
    try {
      const result = editMoments(payload);
      if (result.unchanged) {
        state.atoms = previous;
        return result;
      }
      structurePayload(cellAtoms(payload.kind), { showBonds: false, symprec: tolerance() });
      return result;
    } catch (error) {
      state.atoms = previous;
      throw error;
    }
  }),
  export_structure: query((kind = 'conventional', fmt = 'vasp') => {
    const { filename, text } = structureFile(kind, fmt);
    return saveText(filename, text);
  }),
  export_kpath: query((points, fmt = 'vasp', ndiv = 20, kind) => {
    // Calls without a target cell historically supply preconverted fractions.
    const target = kind ? pathInCell(points, cellAtoms(kind).lattice) : points;
    return saveText(fmt === 'vasp' ? 'KPOINTS' : 'kpath.in', formatKpath(target, fmt, ndiv));
  }),
  save_image: query(dataUrl => {
    const bytes = Uint8Array.from(atob(dataUrl.split(',')[1]), c => c.charCodeAt(0));
    triggerDownload('crystalviz.png', new Blob([bytes], { type: 'image/png' }));
    return { ok: true, saved: 'crystalviz.png' };
  }),
};
