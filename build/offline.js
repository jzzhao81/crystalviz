import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SAMPLES_DIR = path.join(ROOT, 'samples');
const DIST_DIR = path.join(ROOT, 'dist');
const OUT_HTML = path.join(DIST_DIR, 'CrystalViz.html');
const readText = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const { version, license } = JSON.parse(readText('package.json'));

function aboutContent() {
  const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const section = (title, file) =>
    `<details><summary>${escape(title)}</summary><pre>\n${escape(readText(file))}</pre></details>`;
  const runtime = 'lib/vendor/runtime';
  return [
    `<h2 id="about-title">CrystalViz <small>v${escape(version)}</small></h2>`,
    `<p>Apache License 2.0 · ${escape(license)}</p>`,
    `<pre>${escape(readText('NOTICE'))}</pre>`,
    section('引用本软件 · CITATION.cff', 'CITATION.cff'),
    section('Apache License 2.0 全文', 'LICENSE'),
    section('第三方软件和数据来源', 'THIRD_PARTY_NOTICES.md'),
    section('Three.js · MIT', 'web/js/vendor/three/LICENSE'),
    section('spglib · BSD-3-Clause', 'lib/vendor/spglib.LICENSE'),
    section('pymatgen · MIT', 'lib/vendor/pymatgen.LICENSE'),
    ...fs.readdirSync(path.join(ROOT, runtime)).sort().map(name => section(name, `${runtime}/${name}`)),
  ].join('\n');
}

const OFFLINE_CSP =
  "default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'; base-uri 'none'; form-action 'none'";

const THREE_MAP = {
  three: path.join(ROOT, 'web/js/vendor/three/three.module.js'),
  'three/addons/controls/OrbitControls.js': path.join(ROOT, 'web/js/vendor/three/OrbitControls.js'),
  'three/addons/controls/TrackballControls.js': path.join(ROOT, 'web/js/vendor/three/TrackballControls.js'),
  'three/addons/renderers/CSS2DRenderer.js': path.join(ROOT, 'web/js/vendor/three/CSS2DRenderer.js'),
};

const threeImportMapPlugin = {
  name: 'crystalviz-three-importmap',
  setup(build) {
    build.onResolve({ filter: /^three(\/addons\/.*)?$/ }, (args) => {
      const mapped = THREE_MAP[args.path];
      if (mapped) return { path: mapped };
      return null;
    });
  },
};

export function loadSamples() {
  const samples = {};
  // Only package reviewed examples, even if local files share this directory.
  for (const name of [
    'Co3Sn2S2_FM.mcif', 'KV3Sb5.cif', 'Mn3Sn_NonCollinear.mcif', 'MnO_AFM.mcif',
    'NaCl.vasp', 'RuO2_Altermagnet.mcif', 'Si.vasp', 'co3sn2s2.cif',
  ]) {
    samples[name] = fs.readFileSync(path.join(SAMPLES_DIR, name), 'utf8');
  }
  return samples;
}

export async function buildOffline() {
  const samples = loadSamples();

  const bundled = await esbuild.build({
    entryPoints: [path.join(ROOT, 'web/js/main.js')],
    bundle: true,
    format: 'esm',
    target: ['es2022'],
    minify: true,
    write: false,
    loader: {
      '.wasm': 'binary',
      '.json': 'json',
    },
    define: {
      CRYSTALVIZ_SAMPLES: JSON.stringify(samples),
    },
    plugins: [threeImportMapPlugin],
  });

  const jsCode = bundled.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  const cssCode = fs.readFileSync(path.join(ROOT, 'web/css/style.css'), 'utf8')
    .replace(/<\/style/gi, '<\\/style');
  let html = fs.readFileSync(path.join(ROOT, 'web/index.html'), 'utf8');
  const placeholder = '<!-- CRYSTALVIZ_ABOUT -->';
  if (!html.includes(placeholder)) throw new Error('Missing offline license panel');
  html = html.replace(placeholder, aboutContent);

  // Enforce strict offline CSP on the self-contained bundle
  if (/<meta\s+http-equiv="Content-Security-Policy"[^>]*>/i.test(html)) {
    html = html.replace(
      /<meta\s+http-equiv="Content-Security-Policy"[^>]*>/i,
      `<meta http-equiv="Content-Security-Policy" content="${OFFLINE_CSP}" />`,
    );
  } else {
    html = html.replace(
      '<head>',
      `<head>\n  <meta http-equiv="Content-Security-Policy" content="${OFFLINE_CSP}" />`,
    );
  }

  // Inline stylesheet, strip importmap, inline ESM bundle
  html = html.replace(
    /<link\s+rel="stylesheet"\s+href="css\/style\.css"\s*\/?>/i,
    () => `<style>\n${cssCode}\n  </style>`,
  );
  html = html.replace(/<script\s+type="importmap">[\s\S]*?<\/script>\s*/i, '');
  html = html.replace(
    /<script\s+type="module"\s+src="js\/main\.js"\s*><\/script>/i,
    () => `<script type="module">\n${jsCode}\n  </script>`,
  );

  fs.mkdirSync(DIST_DIR, { recursive: true });
  fs.writeFileSync(OUT_HTML, html, 'utf8');
  return { outFile: OUT_HTML, html, bytes: Buffer.byteLength(html, 'utf8') };
}

export async function runTests() {
  const samples = loadSamples();
  fs.mkdirSync(DIST_DIR, { recursive: true });
  const testOut = path.join(DIST_DIR, '.test-magnetic.mjs');

  try {
    await esbuild.build({
      entryPoints: [path.join(ROOT, 'tests/magnetic.js')],
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: ['node22'],
      outfile: testOut,
      loader: {
        '.wasm': 'binary',
        '.json': 'json',
      },
      define: {
        CRYSTALVIZ_SAMPLES: JSON.stringify(samples),
      },
    });

    const result = spawnSync(process.execPath, [testOut], {
      cwd: ROOT,
      stdio: 'inherit',
    });
    if (result.status !== 0) {
      process.exitCode = result.status ?? 1;
    }
  } finally {
    if (fs.existsSync(testOut)) fs.unlinkSync(testOut);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  if (process.argv.includes('--test')) {
    await runTests();
  } else {
    const { outFile, bytes } = await buildOffline();
    console.log(`Built ${path.relative(ROOT, outFile)} (${(bytes / 1024 / 1024).toFixed(2)} MB)`);
  }
}
