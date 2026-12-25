# Third-party software and scientific data

Apache-2.0 applies to the original CrystalViz work. The components below
retain their own terms. Their full license texts accompany the source and
are included in the offline HTML under the CrystalViz button.

## Three.js r184 | MIT

The renderer, core, controls and CSS2DRenderer in web/js/vendor/three
come from https://github.com/mrdoob/three.js/tree/r184 and are bundled
and minified for offline use. See web/js/vendor/three/LICENSE.

## spglib 2.8.0 | BSD-3-Clause

lib/vendor/spglib.wasm combines spglib with the CrystalViz interface in
build/spglib.c. Debug sections are omitted. See lib/vendor/spglib.LICENSE
and https://github.com/spglib/spglib/tree/v2.8.0 for the upstream code.
For scientific use, see https://doi.org/10.1080/27660400.2024.2384822.

## WebAssembly runtime

Zig 0.14.1 (https://github.com/ziglang/zig/tree/0.14.1) supplies runtime
code and the wasm32-wasi C library. Notices under lib/vendor/runtime cover
Zig (MIT), wasi-libc (MIT option), musl (MIT and included notices),
cloudlibc (BSD-2-Clause) and Emscripten emmalloc (MIT option).
See https://github.com/WebAssembly/wasi-libc and https://musl.libc.org/.

## pymatgen and tables | MIT

See lib/vendor/pymatgen.LICENSE. lib/vendor/bns.json contains BNS numbers
and labels from the space_groups table of symm_data_magnetic.sqlite in
pymatgen-core 2026.12.15 (https://github.com/materialsproject/pymatgen-core).
The underlying magnetic group tables are credited to ISO-MAG, ISOTROPY
Software Suite, based on D. B. Litvin, Magnetic Group Tables, and C. J.
Bradley and A. P. Cracknell, The Mathematical Theory of Symmetry in Solids.

Element data in lib/elements.js use the Jmol palette and covalent radii
from https://github.com/materialsproject/pymatgen/tree/v2024.10.29
(ElementColorSchemes.yaml and CovalentRadius). RGB values are normalized.
Radii follow Cordero et al., https://doi.org/10.1039/B801115J, with the
single-bond C and low-spin Mn, Fe and Co values. These choices also match
the ASE radii for those elements. Values beyond Cm and missing colors
are visualization defaults. No ASE or Jmol program is bundled.

## Examples

The bundled structures are demonstrations, not experimental refinements.
The two Co3Sn2S2 examples use the same idealized shandite geometry. The
KV3Sb5 example uses an idealized kagome layer. Files opened by a user
remain subject to their respective rights and are never bundled on import.
