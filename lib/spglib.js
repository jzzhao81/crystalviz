import binary from './vendor/spglib.wasm';
import labels from './vendor/bns.json';

// This WASI reactor only needs an empty environment. No file or socket imports.
let lib;
const wasi = {
  environ_sizes_get(count, size) {
    const view = new DataView(lib.memory.buffer);
    view.setUint32(count, 0, true);
    view.setUint32(size, 0, true);
    return 0;
  },
  environ_get() { return 0; },
  proc_exit(code) { throw new Error('spglib exited with code ' + code); },
};
const { instance } = await WebAssembly.instantiate(binary, {
  wasi_snapshot_preview1: wasi,
});
lib = instance.exports;
lib._initialize();

const rows = (n, read) => Array.from({ length: n }, (_, i) => read(i));
const transpose = matrix => rows(3, i => matrix.map(row => row[i]));

// The C API places lattice vectors in columns. Positions are fractional,
// magnetic moments are Cartesian axial vectors in Bohr magnetons.
export function dataset(atoms, symprec, magprec = null) {
  const n = atoms.symbols.length;
  const magnetic = magprec !== null;
  if (magnetic && (!Array.isArray(atoms.moments) || atoms.moments.length !== n)) {
    throw new Error('缺少原子磁矩数据');
  }
  const species = [...new Set(atoms.symbols)];
  const allocations = [];
  function put(Type, values) {
    const ptr = lib.malloc(Type.BYTES_PER_ELEMENT * values.length);
    if (!ptr) throw new Error('spglib 内存不足');
    allocations.push(ptr);
    new Type(lib.memory.buffer, ptr, values.length).set(values);
    return ptr;
  }
  try {
    const lattice = put(Float64Array, transpose(atoms.lattice).flat());
    const positions = put(Float64Array, atoms.fracs.flat());
    const types = put(Int32Array, atoms.symbols.map(symbol => species.indexOf(symbol) + 1));
    const tensors = magnetic ? put(Float64Array, atoms.moments.flat()) : 0;
    const analyze = () => lib.analyze(lattice, positions, types, tensors, n, symprec, magprec ?? 0);
    let ptr = analyze();
    let ignoredWeakMoments = false;
    if (!ptr && magnetic) {
      // Near the tolerance boundary, approximate operations can fail to form
      // a group. Retry on the WASM copy only, preserving the input for export.
      const copy = new Float64Array(lib.memory.buffer, tensors, 3 * n);
      atoms.moments.forEach((moment, i) => {
        const magnitude = Math.hypot(...moment);
        if (magnitude > 0 && magnitude <= magprec) {
          copy.fill(0, 3 * i, 3 * i + 3);
          ignoredWeakMoments = true;
        }
      });
      if (ignoredWeakMoments) ptr = analyze();
    }
    if (!ptr) throw new Error('spglib 无法识别' + (magnetic ? '磁群' : '空间群') + '，请检查结构、磁矩和容差');
    const buffer = lib.memory.buffer;
    const fields = new Uint32Array(buffer, ptr, 10);
    const ints = (field, length) => Array.from(new Int32Array(buffer, fields[field], length));
    const scalar = field => ints(field, 1)[0];
    const string = (field, offset = 0) => {
      const data = new Uint8Array(buffer, fields[field] + offset);
      const end = data.indexOf(0);
      return new TextDecoder().decode(end === -1 ? data : data.subarray(0, end)).trim();
    };
    const vectors = (field, count, Type = Float64Array) => {
      const values = new Type(buffer, fields[field], count * 3);
      return rows(count, i => Array.from(values.subarray(3 * i, 3 * i + 3)));
    };
    const count = scalar(0);
    const rotations = vectors(1, count * 3, Int32Array);
    const common = {
      rotations: rows(count, i => rotations.slice(3 * i, 3 * i + 3)),
      translations: vectors(2, count),
      equivalentAtoms: ints(3, n),
      primitive: transpose(vectors(4, 3)),
    };
    if (magnetic) {
      const number = string(6);
      if (!labels[number]) throw new Error('未知 BNS 编号 ' + number);
      return {
        ...common, uni: scalar(5), number, symbol: labels[number], ignoredWeakMoments,
        type: ['','I','II','III','IV'][scalar(7)],
        timeReversals: ints(8, count).map(reversed => reversed ? -1 : 1),
      };
    }
    return {
      ...common,
      spacegroup: { number: scalar(5), symbol: string(6) },
      pointGroup: string(7),
      wyckoffs: ints(8, n).map(index => 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'[index] ?? '?'),
      siteSyms: rows(n, i => string(9, 7 * i)),
    };
  } finally {
    lib.release();
    for (const ptr of allocations) lib.free(ptr);
  }
}
