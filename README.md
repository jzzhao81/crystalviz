# CrystalViz

**English** · [简体中文](README.zh-CN.md) · [Release notes](docs/releases/v1.0.2.md) · [Cite CrystalViz](CITATION.cff)

CrystalViz is an offline viewer for crystal structures, magnetic symmetry and Brillouin zones.
Open a structure, inspect or edit atomic magnetic moments, then switch to reciprocal space
to see how magnetic order changes the Brillouin zone. The interface is in Simplified Chinese.

**[Download v1.0.2 for macOS](https://github.com/jzzhao81/crystalviz/releases/download/v1.0.2/CrystalViz-1.0.2-universal.dmg)** ·
[SHA-256 checksum](https://github.com/jzzhao81/crystalviz/releases/download/v1.0.2/CrystalViz-1.0.2-universal.dmg.sha256) ·
[Build for a browser](#build-from-source)

![Chemical and magnetic Brillouin zones of antiferromagnetic MnO, with a magnetic k-path](docs/images/mno-overlay.png)

*For the MnO example, the blue magnetic Brillouin zone has half the volume of the amber chemical zone. The points use the same color convention.*

## Install on macOS

The universal DMG supports Apple silicon and Intel Macs running macOS 13 or later.
No separate runtime or local server is required.

1. Download the DMG and the checksum into the same directory. From that directory, run
   `shasum -a 256 -c CrystalViz-1.0.2-universal.dmg.sha256`. Stop if verification fails.
2. Open the DMG, drag **CrystalViz** into **Applications**, eject the disk image and launch the app.
3. This release is **ad hoc signed and not notarized by Apple**. If macOS cannot verify
   the developer, review [Apple’s guidance](https://support.apple.com/en-us/102445).
   Only if you trust the source, use **System Settings → Privacy & Security → Open Anyway**.
   Stop if macOS reports malware or a damaged application.

## Explore antiferromagnetic MnO

1. In the sample menu (**示例结构**), choose `MnO_AFM.mcif`. The structure panel should
   show magnetic space group **BNS 167.108**, type IV. Click a Mn atom to inspect its site.
2. Rotate the structure or use **x**, **y**, **z**. Open **布里渊区** (Brillouin zone).
   CrystalViz keeps the viewing direction and roll while fitting the new model.
3. Toggle **非磁 BZ** (chemical), **磁 BZ** (magnetic) and **叠加对比** (overlay).
   The camera stays fixed. Each zone keeps its own path. In the overlay, clicks select
   magnetic points.
4. Click high-symmetry points or choose **载入推荐路径**. Export the path in VASP or
   Quantum ESPRESSO format. Use the same cell for the structure and the path.

![MnO conventional cell showing opposite magnetic moments on Mn layers](docs/images/mno-structure.png)

## Rotate by an exact angle

Click **z** for a top view, set **步长** (step) to **90°**, then click a blue
circular arrow to rotate the image clockwise or counterclockwise about the
viewing direction. The other two pairs turn the model about the screen's
horizontal and vertical axes. The step defaults to 15° and accepts decimals.
These controls work in both the structure and Brillouin zone views.

## Compare materials

Open or drop several files to create one tab per material, up to six tabs.
To compare bundled samples, choose one, click **＋**, then choose the second.
Click **并排对比** (side by side) and select a pane. The blue outline marks
the material controlled by the toolbar, side panel and export commands.
Each tab keeps its own moments, camera and k-path. Export edits before closing
a tab or replacing its sample.

## Files and scientific conventions

| Task | What to use |
| --- | --- |
| Import | Open (**打开文件**, ⌘O on macOS) or drop a CIF, mCIF, POSCAR or VASP file. |
| Inspect | Measure distances and angles, inspect inequivalent atoms, site symmetry, Wyckoff positions and magnetic operations. |
| Edit | Set collinear or noncollinear moments in Cartesian or crystal coordinates. The chemical primitive cell ignores moments. |
| Export | Save CIF, mCIF, POSCAR, MAGMOM, a VASP or QE path, or a PNG with visible annotations. Export before closing the window. |

- Local spglib 2.8.0 treats magnetic moments as axial vectors. The default position and
  moment tolerances are 0.01 Å and 0.0001 μB. Wyckoff letters describe the chemical structure.
- MAGMOM uses a separate 10⁻⁹ μB threshold and eight decimal places. Small values that would
  round to zero use scientific notation. Export POSCAR and MAGMOM from the same cell.
  Use the conventional cell if a primitive cell merges sites with different moments.
- Brillouin zones use primitive cells. Exported reciprocal fractional coordinates refer
  to the selected structure cell and can lie outside [0, 1) to keep a path continuous.
- When points line up along the viewing direction, only the nearest name is shown.
  Rotating or zooming to separate the points restores the labels. Picking and paths
  remain available regardless of label visibility.
- Bundled examples are demonstrations. The Co₃Sn₂S₂ and KV₃Sb₅ models are idealized.
  For research, inspect the input structure, moments, tolerances and suggested paths.

## Build from source

With Node.js 22 and npm, run these commands at the repository root.

```sh
npm ci
npm run lint
npm test
npm run build
```

Open `dist/CrystalViz.html` directly in a browser with WebGL 2 and WebAssembly.
The browser build works offline on macOS, Windows and Linux. Each tab has its own state.
Only the macOS DMG and its SHA-256 file are uploaded as release assets.

- **Mac package** — Run `bash build/macos/package.sh` on macOS with Xcode command-line tools after building.
- **Browser tests** — Install `puppeteer-core` locally with `npm install --no-save --package-lock=false puppeteer-core@24`.
  Set `CHROME_BIN` to a Chromium executable and run `node tests/headless_check.cjs`.
- **Symmetry engine** — The WebAssembly binary is included. To rebuild it, use Zig 0.14.1
  and a separate [spglib v2.8.0](https://github.com/spglib/spglib/tree/v2.8.0) source tree,
  then run `bash build/spglib.sh /path/to/spglib`.

## Offline use and optional preview

The desktop app and locally opened browser file process structures on your device.
The Mac app uses App Sandbox and WebKit. It declares a client entitlement for WebKit
startup, blocks external web requests and has no server entitlement.

Only the optional Gemini / AI Studio preview uses a listener. Running `npm start` or
`npm run dev` explicitly starts a read-only server on `0.0.0.0` at `PORT` (default 3000).
It serves the built document and a health check. It has no structure upload or analysis API.
Use it only in a trusted preview environment.

## Citation and license

Jianzhou Zhao. *CrystalViz*, version 1.0.2 (2026). See [CITATION.cff](CITATION.cff).
Click **CrystalViz** in the upper left for the offline citation and full license texts.

Original work © 2026 Jianzhou Zhao, licensed under the [Apache License 2.0](LICENSE).
See [NOTICE](NOTICE) and [third-party notices](THIRD_PARTY_NOTICES.md) for the
components, data sources and their licenses. Cite the scientific tools and datasets you use.
