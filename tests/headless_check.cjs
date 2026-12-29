const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const puppeteer = require('puppeteer-core');

// Compare decoded PNG pixels at the actual CSS2D label locations.
async function checkPngLabels(page, selector, count) {
  const missing = await page.evaluate(async selector => {
    const v = window.crystalviz.viewer;
    const visible = v.exportPNG();
    const layer = v.labelRenderer.domElement;
    const origin = layer.getBoundingClientRect();
    const labels = [...layer.querySelectorAll(selector)].filter(el =>
      el.offsetWidth && getComputedStyle(el).visibility === 'visible');
    const boxes = labels.map(el => el.getBoundingClientRect());
    labels.forEach(el => { el.style.visibility = 'hidden'; });
    const hidden = v.exportPNG();
    labels.forEach(el => { el.style.visibility = ''; });
    const decode = async url => {
      const img = new Image();
      img.src = url;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);
      const scale = v.renderer.getPixelRatio();
      return boxes.map(r => ctx.getImageData((r.left - origin.left) * scale,
        (r.top - origin.top) * scale, r.width * scale, r.height * scale).data);
    };
    const a = await decode(visible), b = await decode(hidden);
    return { count: labels.length, missing: labels.filter((_, i) =>
      !a[i].some((value, j) => value !== b[i][j])).map(el => el.textContent) };
  }, selector);
  if (count != null) assert.equal(missing.count, count, selector);
  else assert.ok(missing.count > 0, selector);
  assert.deepEqual(missing.missing, [], selector);
}

async function checkPngAxes(page) {
  const result = await page.evaluate(async () => {
    const { viewer: v, state } = window.crystalviz;
    const { camera, renderer, controls } = v;
    const { width: w, height: h } = renderer.domElement;
    const vectors = state.structureGroup.userData.vecGroup;
    vectors.visible = false;
    // Put a Si atom at the old lower-left gizmo centre in a +z view.
    const atom = state.atomMeshes.reduce((a, b) =>
      a.position.x + a.position.y < b.position.x + b.position.y ? a : b);
    const ndc = atom.position.clone().project(camera);
    const pan = atom.position.clone().set(
      (ndc.x + 1 - 116 / w) * (camera.right - camera.left) / 2,
      (ndc.y + 1 - 116 / h) * (camera.top - camera.bottom) / 2, 0);
    camera.position.add(pan);
    controls.target.add(pan);
    const png = new Image();
    png.src = v.exportPNG();
    renderer.setViewport(0, 0, w, h);
    renderer.render(v.scene, camera);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(renderer.domElement, 0, 0);
    const before = ctx.getImageData(0, 0, w, h).data;
    camera.position.sub(pan);
    controls.target.sub(pan);
    vectors.visible = true;
    camera.updateMatrixWorld();
    await png.decode();
    ctx.drawImage(png, 0, 0);
    const after = ctx.getImageData(0, 0, w, h).data;
    let changed = 0, overlap = 0;
    for (let i = 0; i < before.length; i += 4) {
      if (before[i] === after[i] && before[i+1] === after[i+1] && before[i+2] === after[i+2]) continue;
      changed++;
      if (before[i] + before[i+1] + before[i+2] < 765) overlap++;
    }
    return { changed, overlap, extraWidth: png.width - w };
  });
  assert.equal(result.extraWidth, 0);
  assert.ok(result.changed > 100, 'exported axes missing');
  assert.equal(result.overlap, 0, 'axes overwrote crystal pixels');
}

// Read actual downloads in memory. Never write test data to the downloads folder.
async function checkBandExports(page) {
  const click = selector => page.$eval(selector, el => el.click());
  const download = async (id) => page.evaluate(async id => {
    const create = URL.createObjectURL;
    const click = HTMLAnchorElement.prototype.click;
    let blob;
    try {
      HTMLAnchorElement.prototype.click = () => {};
      URL.createObjectURL = b => { blob = b; return create.call(URL, b); };
      document.getElementById(id).click();
      await Promise.resolve();
      if (!blob) throw new Error(document.getElementById('status').textContent);
      return await blob.text();
    } finally {
      URL.createObjectURL = create;
      HTMLAnchorElement.prototype.click = click;
    }
  }, id);

  for (const sample of ['MnO_AFM.mcif', 'Co3Sn2S2_FM.mcif']) {
    await page.select('#sample-select', sample);
    await click('#tab-bz');
    await click('#btn-kpath-suggest');
    const expected = await page.evaluate(() => window.crystalviz.state.bzData.magnetic_bz.suggested_path);
    await page.select('#kpath-fmt', 'vasp');
    const labels = (await download('btn-export')).split('\n').filter(l => l.includes('!')).map(l => l.split('! ')[1]);
    const pairs = labels.flatMap((l, i) => i % 2 ? [[labels[i - 1], l]] : []);
    assert.deepEqual(pairs, expected, sample);
    assert.equal(await page.$$eval('#kpath-list .path-break', els => els.length), 2);
    assert.equal(await page.evaluate(() => window.crystalviz.state.bzView.activeLayer.line.geometry.attributes.position.count), 18);
    await page.select('#kpath-fmt', 'qe');
    const qe = (await download('btn-export')).trim().split('\n').slice(2).map(l => l.trim().split(/\s+/));
    assert.deepEqual(qe.flatMap((p, i) => i + 1 < qe.length && +p[3] > 0 ? [[p[5], qe[i+1][5]]] : []), expected);
    await click('#tab-structure');
  }
  await page.select('#sample-select', 'Si.vasp');
  await page.select('#kpath-fmt', 'vasp');
  for (const kind of ['conventional', 'primitive']) {
    await page.select('#cell-select', kind);
    const cell = (await download('btn-export-struct')).split('\n').slice(2, 5).map(l => l.trim().split(/\s+/).map(Number));
    await click('#tab-bz');
    await click('#btn-kpath-suggest');
    const x = (await download('btn-export')).split('\n')[5].trim().split(/\s+/).slice(0, 3).map(Number);
    // k_cart at X = (0, 2π/a, 0), in both POSCAR settings.
    cell.forEach((v, i) => assert.ok(Math.abs(v[1] / 5.43 - x[i]) < 1e-8, kind));
    await click('#tab-structure');
  }

  const distorted = require('node:fs').readFileSync('samples/Si.vasp', 'utf8')
    .replace('0.00 0.00 0.00', '0.0012 0.00 0.00');
  await page.evaluate(text => {
    const dt = new DataTransfer();
    dt.items.add(new File([text], 'distorted.vasp'));
    document.querySelector('#viewport').dispatchEvent(new DragEvent('drop', { dataTransfer: dt }));
  }, distorted);
  await page.waitForFunction(() => document.querySelector('#struct-info').textContent.includes('Cmm2'));
  const volume = () => page.evaluate(() => window.crystalviz.state.bzData.volume);
  await click('#tab-bz');
  const before = await volume();
  await click('#btn-kpath-suggest');
  await click('#tab-structure');
  await page.$eval('#refine-tol', el => { el.value = '0.05'; });
  await click('#refine-on');
  await click('#tab-bz');
  assert.ok(Math.abs(await volume() / before - 4) < 1e-8);
  assert.equal(await page.evaluate(() => window.crystalviz.state.bzView.path.length), 0);
  await click('#tab-structure');
  await page.$eval('#refine-tol', el => { el.value = '0.01'; el.dispatchEvent(new Event('change')); });
  await click('#tab-bz');
  assert.ok(Math.abs(await volume() / before - 1) < 1e-8);
  await click('#tab-structure');
  await click('#refine-on');
}

async function checkTabOrientation(page) {
  const switches = await page.evaluate(async () => {
    const { viewer, state } = window.crystalviz;
    const results = [];
    const switchTo = async view => {
      const { camera, controls } = viewer;
      const before = camera.quaternion.clone();
      const direction = () => camera.position.clone().sub(controls.target).normalize();
      const from = direction();
      document.getElementById('tab-' + view).click();
      await new Promise(resolve => requestAnimationFrame(resolve));
      results.push({
        view, active: state.view, projection: viewer.mode,
        from: from.toArray(), to: direction().toArray(),
        directionError: from.distanceTo(direction()),
        rotationError: before.angleTo(camera.quaternion),
      });
    };
    for (const projection of ['ortho', 'persp']) {
      viewer.setProjection(projection);
      viewer.viewAlong('x');
      await switchTo('bz');
      // Simulate a free rotation with roll and an off-center target.
      const { camera, controls } = viewer;
      controls.target.set(0.23, -0.14, 0.09);
      camera.position.set(-3, 1, 4).add(controls.target);
      camera.up.set(1, 2, -1).normalize();
      controls.update();
      await switchTo('structure');
      await switchTo('bz');
      viewer.viewAlong('y');
      await switchTo('structure');
    }
    viewer.setProjection('ortho');
    return results;
  });
  for (const s of switches) {
    assert.equal(s.active, s.view);
    assert.ok(s.directionError < 1e-10 && s.rotationError < 1e-7,
      `Camera rotated on tab switch: ${JSON.stringify(s)}`);
  }
}

async function checkStepRotation(page) {
  const results = await page.evaluate(() => {
    const { viewer: v } = window.crystalviz;
    const c = v.controls, step = document.getElementById('turn-step');
    const click = dir => document.querySelector('[data-turn="' + dir + '"]').click();
    const z = () => document.querySelector('[data-axis="z"]').click();
    const eye = () => v.camera.position.clone().sub(c.target).normalize();
    const errors = [];
    const check = (ok, name) => { if (!ok) errors.push(name); };
    check(step.valueAsNumber === 15, 'default step');
    for (const projection of ['ortho', 'persp']) {
      v.setProjection(projection);
      z();
      const cam = v.camera;
      const pan = cam.up.clone().set(0.12, -0.24, 0);
      c.target.add(pan);
      cam.position.add(pan);
      cam.zoom = 1.2;
      cam.updateProjectionMatrix();
      const position = cam.position.clone(), target = c.target.clone();
      const initial = cam.quaternion.clone();
      step.value = '90';
      c._lastAngle = 0.12;
      c._panEnd.x += 0.1;
      c._zoomEnd.y += 0.1;
      click('cw');
      c.update();
      check(cam.up.x < -0.999999999 && eye().z > 0.999999999, 'clockwise in top view');
      check(position.distanceTo(cam.position) < 1e-10 && target.equals(c.target) && cam.zoom === 1.2,
        'roll must preserve camera position, pan and zoom');
      for (let i = 0; i < 3; i++) click('cw');
      check(initial.angleTo(cam.quaternion) < 1e-7, 'four quarter turns');
      click('up');
      check(eye().y < -0.999999999, 'tilt up');
      click('down');
      click('left');
      check(eye().x > 0.999999999, 'turn left');
      click('right');
      check(initial.angleTo(cam.quaternion) < 1e-7, 'inverse turns');
      step.value = '22.5';
      click('left');
      click('up');
      const oblique = cam.quaternion.clone(), line = eye();
      click('ccw');
      check(Math.abs(oblique.angleTo(cam.quaternion) - Math.PI / 8) < 1e-8, 'decimal angle');
      check(line.distanceTo(eye()) < 1e-10, 'oblique view axis');
      click('cw');
      for (const value of ['', '0', '-5']) {
        step.value = value;
        click('cw');
      }
      check(oblique.angleTo(cam.quaternion) < 1e-7, 'return and ignore invalid angles');
      step.value = '90';
      z();
      click('ccw');
      v.setProjection(projection === 'ortho' ? 'persp' : 'ortho');
      check(v.camera.up.x > 0.999999999 && eye().z > 0.999999999, 'roll across projection change');
    }
    return errors;
  });
  assert.deepEqual(results, []);
}

async function checkMaterials(page) {
  const click = selector => page.$eval(selector, el => el.click());
  const selectTab = index => click('.material-tab:nth-child(' + index + ') button');
  const visible = () => page.evaluate(() => {
    const { viewer } = window.crystalviz;
    viewer.camera.updateMatrixWorld();
    viewer._renderLabels();
    const labels = [...document.querySelectorAll('#viewport .kpoint-label')].filter(el =>
      el.offsetWidth && getComputedStyle(el).visibility === 'visible');
    const boxes = labels.map(el => el.getBoundingClientRect());
    for (const [i, a] of boxes.entries()) {
      for (const b of boxes.slice(i + 1)) {
        if (a.right > b.left && b.right > a.left && a.bottom > b.top && b.bottom > a.top) {
          throw new Error('Overlapping k-point names');
        }
      }
    }
    return labels.map(el => el.textContent);
  });
  const input = await page.$('#files');
  await input.uploadFile(path.resolve('samples/RuO2_Altermagnet.mcif'), path.resolve('samples/MnO_AFM.mcif'));
  await page.waitForFunction(() => document.querySelectorAll('.material-tab button[title*="·"]').length === 2);
  await click('#tab-bz');
  await click('#btn-kpath-suggest');
  const count = await page.evaluate(() => window.crystalviz.state.bzView.path.length);
  assert.ok(count > 0);
  await selectTab(1);
  await checkStepRotation(page);
  await click('#tab-bz');
  assert.ok(await page.evaluate(() => window.crystalviz.viewer.camera.up.x > 0.999999999));
  await click('[data-axis="z"]');
  await page.click('[data-turn="cw"]');
  assert.ok(await page.evaluate(() => window.crystalviz.viewer.camera.up.x < -0.999999999));
  assert.deepEqual(await visible(), ['Z', 'R', 'A']);
  await checkPngLabels(page, '.kpoint-label.mag', 3);
  await page.evaluate(() => {
    const v = window.crystalviz.viewer;
    v.camera.position.copy(v.controls.target).add(v.camera.up.clone().set(3, 5, 4));
    v.camera.lookAt(v.controls.target);
  });
  assert.deepEqual(await visible(), ['Γ', 'X', 'M', 'Z', 'R', 'A']);
  await page.evaluate(() => {
    const v = window.crystalviz.viewer;
    v.camera.position.copy(v.controls.target);
    v.camera.position.z -= 5;
    v.camera.lookAt(v.controls.target);
  });
  assert.deepEqual(await visible(), ['Γ', 'X', 'M']);
  await page.select('#bg-select', 'dark');
  await click('#compare');
  assert.equal(await page.$$eval('.viewport:not([hidden]) canvas', els => els.length), 2);
  await page.click('.viewport:nth-child(2) canvas', { offset: { x: 20, y: 70 } });
  assert.equal(await page.$eval('#turn-step', el => el.valueAsNumber), 15);
  await click('[data-turn="ccw"]');
  assert.equal(await page.evaluate(() => window.crystalviz.state.bzView.path.length), count);
  assert.equal(await page.$eval('#bg-select', el => el.value), 'light');
  await click('#add-material');
  await page.select('#sample-select', 'Si.vasp');
  assert.equal(await page.$$eval('.viewport:not([hidden]) canvas', els => els.length), 3);
  await click('.material-tab:last-child .close-material');
  await selectTab(1);
  assert.equal(await page.$eval('#turn-step', el => el.valueAsNumber), 90);
  assert.equal(await page.$eval('#bg-select', el => el.value), 'dark');
  assert.deepEqual(await visible(), ['Γ', 'X', 'M']);
  assert.equal(await page.evaluate(() => window.crystalviz.state.bzView.path.length), 0);
  await click('.material-tab:first-child .close-material');
  assert.equal(await page.evaluate(() => window.crystalviz.state.bzView.path.length), count);
  assert.equal(await page.$eval('#compare', el => el.disabled), true);
  assert.equal(await page.$$eval('.viewport canvas', els => els.length), 1);
}

async function check() {
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_BIN,
    pipe: true,
    headless: true,
    args: ['--disable-background-networking', '--disable-dev-shm-usage',
      '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  try {
    const errors = [];
    const open = async () => {
      const page = await browser.newPage();
      await page.setViewport({width: 1500, height: 950});
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', request => {
        if (!/^(file|data|blob):/.test(request.url())) errors.push(request.url());
      });
      await page.setOfflineMode(true);
      await page.goto(pathToFileURL(path.resolve('dist/CrystalViz.html')).href);
      await page.waitForSelector('#sample-select option[value="MnO_AFM.mcif"]', { timeout: 7000 });
      return page;
    };
    const first = await open();
    await first.click('#btn-about');
    const about = await first.$eval('#about[open]', el => el.textContent);
    assert.ok(about.includes('CrystalViz v' + require('../package.json').version));
    const fs = require('node:fs');
    for (const name of ['NOTICE', 'LICENSE', 'CITATION.cff', 'THIRD_PARTY_NOTICES.md',
      'web/js/vendor/three/LICENSE', 'lib/vendor/spglib.LICENSE', 'lib/vendor/pymatgen.LICENSE',
      ...fs.readdirSync('lib/vendor/runtime').map(name => 'lib/vendor/runtime/' + name)]) {
      assert.ok(about.includes(fs.readFileSync(name, 'utf8').replaceAll('\r\n', '\n')), name);
    }
    await first.click('#about summary');
    await first.waitForSelector('#about details[open] pre', { visible: true });
    await first.keyboard.press('Escape');
    await first.waitForSelector('#about', { hidden: true });
    await first.click('#btn-about');
    await first.click('#close-about');
    assert.equal(await first.$('#about[open]'), null);
    const info = page => page.$eval('#struct-info', el => el.textContent);
    await first.select('#sample-select', 'MnO_AFM.mcif');
    assert.match(await info(first), /167\.108/);
    await first.select('#cell-select', 'magnetic_primitive');
    assert.match(await info(first), /167\.108/);
    await checkTabOrientation(first);
    await first.$eval('#tab-bz', el => el.click());
    assert.equal(await first.evaluate(() => window.crystalviz.state.bzData.folding_ratio), 2);
    // A non-default camera makes a silent fit() on any mode change detectable.
    await first.evaluate(() => {
      const v = window.crystalviz.viewer;
      v.viewAlong('z');
      const pan = v.controls.target.clone().set(0.12, -0.08, 0);
      v.controls.target.add(pan);
      v.camera.position.add(pan);
      v.camera.zoom = 1.15;
      v.camera.updateProjectionMatrix();
      v.camera.updateMatrixWorld();
    });
    const zonePoints = () => first.evaluate(() => {
      const { state, viewer } = window.crystalviz;
      const bz = state.bzView;
      viewer.labelRenderer.render(viewer.scene, viewer.camera);
      const points = layer => layer.points.flatMap(mesh => {
        const el = mesh.children[0].element;
        const rect = el.getBoundingClientRect();
        if (!rect.width) return [];
        // Label margins adapt to neighbours. The point's screen anchor
        // must still be identical when toggling either zone.
        const anchor = mesh.position.clone().setFromMatrixPosition(mesh.matrixWorld).project(viewer.camera);
        return [[el.textContent, mesh.uuid, mesh.material.color.getHex(), getComputedStyle(el).color,
          anchor.x, anchor.y]];
      });
      const camera = [...viewer.camera.matrixWorld.elements, ...viewer.camera.projectionMatrix.elements,
        ...viewer.controls.target.toArray()].map(n => n.toFixed(8));
      return { mag: points(bz.magnetic), chem: points(bz.chemical), picks: bz.pickables.length,
        camera, path: bz.path.map(p => p.label) };
    });
    const overlay = await zonePoints();
    assert.deepEqual(overlay.chem.map(p => p[0]), ['Γ', 'X', 'W', 'K', 'L', 'U']);
    assert.equal(overlay.picks, overlay.mag.length);
    assert.equal(overlay.mag[0][2], 0x2286f5);
    assert.equal(overlay.chem[0][2], 0xf59e0b);
    assert.notEqual(overlay.mag[0][3], overlay.chem[0][3]);
    const pickTwo = () => first.evaluate(() => {
      const bz = window.crystalviz.state.bzView;
      for (const m of bz.pickables.slice(0, 2)) bz.addPoint(m.userData);
      return bz.path.map(p => p.label);
    });
    const magneticPath = await pickTwo();
    await first.click('[data-mode="chemical"]');
    const chemical = await zonePoints();
    assert.deepEqual(chemical.camera, overlay.camera);
    assert.deepEqual(chemical.chem, overlay.chem);
    assert.equal(chemical.picks, 6);
    assert.equal(chemical.mag.length, 0);
    assert.deepEqual(chemical.path, []);
    const chemicalPath = await pickTwo();
    await first.click('[data-mode="magnetic"]');
    const magnetic = await zonePoints();
    assert.deepEqual(magnetic.camera, overlay.camera);
    assert.deepEqual(magnetic.mag, overlay.mag);
    assert.equal(magnetic.chem.length, 0);
    assert.deepEqual(magnetic.path, magneticPath);
    await first.click('[data-mode="chemical"]');
    assert.deepEqual((await zonePoints()).path, chemicalPath);
    await first.click('[data-mode="overlay"]');
    assert.deepEqual(await zonePoints(), { ...overlay, path: magneticPath });
    await first.click('#btn-kpath-clear');
    await first.select('#bg-select', 'dark');
    const dark = await zonePoints();
    assert.notEqual(dark.mag[0][3], dark.chem[0][3]);
    await checkPngLabels(first, '.kpoint-label.chem');
    await checkPngLabels(first, '.kpoint-label.mag');
    await first.$eval('#tab-structure', el => el.click());
    const second = await open();
    await second.select('#sample-select', 'RuO2_Altermagnet.mcif');
    assert.match(await info(second), /136\.499/);
    assert.match(await info(first), /167\.108/);
    await checkBandExports(first);
    await first.close();
    const materials = await open();
    await checkMaterials(materials);
    await materials.close();
    const page = second;
    const clickAtom = async (idx) => {
      const xy = await page.evaluate((i) => {
        const { state, viewer } = window.crystalviz;
        const m = state.atomMeshes[i];
        const ndc = m.position.clone().project(viewer.camera);
        const r = viewer.renderer.domElement.getBoundingClientRect();
        return { x: r.left + (ndc.x * 0.5 + 0.5) * r.width, y: r.top + (-ndc.y * 0.5 + 0.5) * r.height };
      }, idx);
      await page.mouse.move(xy.x, xy.y);
      await page.mouse.down();
      await page.mouse.up();
    };
    await page.select('#cell-select', 'chemical_primitive');
    await clickAtom(0);
    await page.waitForSelector('#site-sym .op-list', { timeout: 5000 });
    assert.match(await page.$eval('#site-sym', el => el.textContent), /非磁原胞忽略磁矩/);
    assert.equal(await page.$('#site-sym .mag-edit'), null);
    assert.doesNotMatch(await page.$eval('#site-sym', el => el.textContent), /0\.0000 μB/);
    await page.select('#cell-select', 'magnetic_primitive');
    await clickAtom(0);
    await page.waitForSelector('#btn-mag-elem', { timeout: 5000 });
    assert.match(await info(page), /136\.499/);
    const client = await page.createCDPSession();
    await client.send('Browser.setDownloadBehavior', { behavior: 'deny' });
    // 1) load structure
    await page.select('#sample-select', 'Si.vasp');
    await page.waitForFunction(() => /Si/.test(document.getElementById('struct-info').textContent), { timeout: 5000 });
    const canvases = await page.$$eval('#viewport canvas', (e) => e.length);
    if (canvases < 1) errors.push('no WebGL canvas after structure load');

    // 1a) primitive-cell lattice vectors: 3 arrows (shaft+cone+label each), toggleable
    const latvec = await page.evaluate(() => {
      const vg = window.crystalviz.state.structureGroup.userData.vecGroup;
      return vg ? { n: vg.children.length, visible: vg.visible } : null;
    });
    if (!latvec || latvec.n !== 9) errors.push(`lattice-vector arrows missing (children=${latvec && latvec.n})`);
    if (!latvec || !latvec.visible) errors.push('lattice vectors not visible by default');
    await page.waitForFunction(() => document.querySelectorAll('.vec-label').length >= 3);
    const vecLabels = await page.$$eval('.vec-label', (e) => e.map((el) => el.textContent));
    if (!['a₁', 'a₂', 'a₃'].every((l) => vecLabels.includes(l))) errors.push(`a1a2a3 labels missing: ${vecLabels}`);
    await checkPngLabels(page, '.vec-label', 3);
    await page.click('#latvec-show');
    const latOff = await page.evaluate(() => window.crystalviz.state.structureGroup.userData.vecGroup.visible);
    if (latOff) errors.push('latvec-show toggle off failed');
    await page.click('#latvec-show');

    // 1a') color legend + default orthographic + projection toggle
    const legendRows = await page.$$eval('#legend .row', (e) => e.length);
    const orthoDefault = await page.evaluate(() => !!window.crystalviz.viewer.camera.isOrthographicCamera);
    if (!orthoDefault) errors.push('default camera is not orthographic');
    const gizmo = await page.evaluate(() => (window.crystalviz.viewer.axisScene || { children: [] }).children.length);
    if (gizmo < 6) errors.push(`axis gizmo missing (children=${gizmo})`);

    // edit an element color via the legend swatch
    const recolored = await page.evaluate(() => {
      const inp = document.querySelector('#legend input.sw');
      if (!inp) return 'no-input';
      inp.value = '#123456';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      return '#' + window.crystalviz.state.atomMeshes[0].material.color.getHexString();
    });
    if (recolored !== '#123456') errors.push(`legend recolor failed: ${recolored}`);

    // view-axis snap (look along z) and bond on/off toggle
    await page.click('.view-axis button[data-axis="z"]');
    const alongZ = await page.evaluate(() => {
      const c = window.crystalviz.viewer.camera, t = window.crystalviz.viewer.controls.target;
      return Math.abs(c.position.z - t.z) > Math.abs(c.position.x - t.x) + Math.abs(c.position.y - t.y);
    });
    if (!alongZ) errors.push('view-along-z did not orient the camera');
    await checkPngAxes(page);
    await page.click('#bond-show'); // bonds off
    await page.waitForFunction(() => window.crystalviz.state.structureGroup
      && Object.keys(window.crystalviz.state.structureGroup.userData.elemMeshes).length >= 0, { timeout: 3000 });
    await page.click('#bond-show'); // bonds back on
    await new Promise((r) => setTimeout(r, 150));

    // per-element-pair bond control (dropdown) is populated (Si-Si for Si sample)
    const pairOpts = await page.$$eval('#bond-pair-select option', (e) => e.length);
    if (pairOpts < 1) errors.push(`bond-pair options missing (got ${pairOpts})`);

    // changing a bond cutoff must NOT reset the camera (regression: it used to
    // refit to the default 111-ish view). Snapshot camera, edit cutoff, compare.
    const camBefore = await page.evaluate(() => {
      const c = window.crystalviz.viewer.camera;
      window.__atomUuid = window.crystalviz.state.atomMeshes[0].uuid; // identity to check later
      return [c.position.x, c.position.y, c.position.z];
    });
    await page.evaluate(() => {
      const inp = document.querySelector('#bond-pair-cut');
      inp.value = '3.0';
      inp.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await new Promise((r) => setTimeout(r, 200));
    const camAfter = await page.evaluate(() => {
      const c = window.crystalviz.viewer.camera; return [c.position.x, c.position.y, c.position.z];
    });
    const camMoved = camBefore.some((v, i) => Math.abs(v - camAfter[i]) > 1e-3);
    if (camMoved) errors.push(`camera reset on bond-cutoff change: ${camBefore} -> ${camAfter}`);
    // in-place update: atoms are NOT rebuilt on a bond edit (same mesh objects)
    const atomKept = await page.evaluate(() => window.crystalviz.state.atomMeshes[0].uuid === window.__atomUuid);
    if (!atomKept) errors.push('atom meshes were rebuilt on a bond-cutoff change (expected in-place bond update)');
    // legend recolor (#123456 set earlier) must survive a bond-length edit
    const colorKept = await page.evaluate(() => '#' + window.crystalviz.state.atomMeshes[0].material.color.getHexString());
    if (colorKept !== '#123456') errors.push(`atom color reset on bond-cutoff change: ${colorKept}`);
    await page.select('#proj-select', 'persp');
    const persp = await page.evaluate(() => !!window.crystalviz.viewer.camera.isPerspectiveCamera);
    if (!persp) errors.push('projection toggle to perspective failed');
    await page.select('#proj-select', 'ortho');

    // 1b) background + cell switching should not error
    await page.select('#bg-select', 'dark');
    await page.waitForFunction(() => !document.body.classList.contains('bg-light'), { timeout: 3000 });
    await page.select('#bg-select', 'light');
    await page.waitForFunction(() => document.body.classList.contains('bg-light'), { timeout: 3000 });
    await page.select('#cell-select', 'primitive');
    await page.select('#cell-select', 'conventional');
    await new Promise((r) => setTimeout(r, 200));

    // 1c) symmetry operations rendered, and atom-pick -> site symmetry
    await page.waitForFunction(() => document.querySelectorAll('#symops .op').length > 0, { timeout: 5000 });
    const symChips = await page.$$eval('#symops .op', (e) => e.length);
    await clickAtom(4);
    await page.waitForFunction(() => /Wyckoff/.test(document.getElementById('site-sym').textContent), { timeout: 5000 });
    const sitePG = await page.evaluate(() => window.crystalviz.state.selectedAtom ? 'selected' : 'none');
    const orbRows = await page.$$eval('#site-sym .orb-row', (e) => e.length); // s/p/d/f splitting rows
    if (orbRows < 3) errors.push(`orbital splitting not rendered (rows=${orbRows})`);
    const orbAxes = await page.$$eval('#site-sym .orb-axes', (e) => e.length); // local x/z axes line
    if (orbAxes < 1) errors.push('local frame axes not rendered');

    // Re-applying the displayed vector, including in the crystal frame, must
    // not round the underlying moment or silently change an untouched axis.
    await page.$eval('#mag-in-z', el => { el.value = '1.4e-8'; });
    await page.click('#btn-mag-atom');
    const zValue = () => page.$eval('#mag-in-z', el => Number(el.value));
    assert.equal(await zValue(), 1.4e-8);
    await page.select('#mag-edit-frame', 'crystal');
    await page.click('#btn-mag-atom');
    assert.equal(await zValue(), 1.4e-8);
    await page.$eval('#mag-in-x', el => { el.value = '0.00003'; });
    await page.click('#btn-mag-atom');
    assert.equal(await zValue(), 1.4e-8);
    await page.click('#btn-mag-zero');

    // 1d) measurement: distance (2 atoms) then angle (3 atoms)
    await page.click('#btn-measure-dist');
    await clickAtom(0); await clickAtom(4);
    await page.waitForFunction(() => document.querySelectorAll('#measure-result .measure-item').length >= 1, { timeout: 5000 });
    await page.click('#btn-measure-ang');
    await clickAtom(0); await clickAtom(4); await clickAtom(7);
    await page.waitForFunction(() => document.querySelectorAll('#measure-result .measure-item').length >= 2, { timeout: 5000 });
    const measItems = await page.$$eval('#measure-result .measure-item', (e) => e.length);
    await checkPngLabels(page, '.measure-label', 2);
    await page.click('#btn-measure-clear');
    await page.waitForFunction(() => document.getElementById('measure-result').classList.contains('hint'), { timeout: 3000 });

    // 1e) inequivalent atoms: rows render, clicking highlights exactly that class in 3D.
    // Highlight must be matched by userData.index (the cell-atom index), NOT array
    // position — periodic in-cell copies shift the atomMeshes order, so position-based
    // selection lights up the wrong atoms (regression: clicking Sn highlighted Co/S).
    await page.waitForFunction(() => document.querySelectorAll('#inequiv .ineq-row').length > 0, { timeout: 5000 });
    const ineqRows = await page.$$eval('#inequiv .ineq-row', (e) => e.length);
    await page.click('#inequiv .ineq-row');
    const members = await page.evaluate(() => [...new Set(window.crystalviz.state.atomMeshes.map(m => m.userData.index))]);
    const hl = await page.evaluate((members) => {
      const want = new Set(members);
      const hot = window.crystalviz.state.atomMeshes.filter((m) => m.userData._hl);
      const covered = new Set(hot.map((m) => m.userData.index));
      return {
        n: hot.length,
        stray: hot.some((m) => !want.has(m.userData.index)),     // hit an atom outside the class
        missing: members.some((i) => !covered.has(i)),           // missed an atom of the class
      };
    }, members);
    if (hl.n === 0) errors.push('class highlight did not apply to any atom');
    if (hl.stray) errors.push('class highlight hit atoms outside the clicked class (wrong index mapping)');
    if (hl.missing) errors.push('class highlight missed atoms of the clicked class');
    await page.click('#inequiv .ineq-row'); // toggle off
    const cleared = await page.evaluate(() => window.crystalviz.state.atomMeshes.every((m) => !m.userData._hl));
    if (!cleared) errors.push('class highlight did not clear on toggle off');

    // 1f) export structure
    await page.click('#btn-export-struct');
    await page.waitForFunction(() => /已保存/.test(document.getElementById('status').textContent), { timeout: 3000 });

    // 2) switch to BZ
    await page.click('#tab-bz');
    await page.waitForFunction(() => !document.getElementById('bz-panel').classList.contains('hidden'), { timeout: 5000 });

    // 2a) reciprocal basis vectors b1b2b3: present, labelled, toggleable
    const bzvec = await page.evaluate(() => {
      const vg = window.crystalviz.state.bzView.vecGroup;
      return vg ? { n: vg.children.length, visible: vg.visible } : null;
    });
    if (!bzvec || bzvec.n !== 9) errors.push(`reciprocal-vector arrows missing (children=${bzvec && bzvec.n})`);
    if (!bzvec || !bzvec.visible) errors.push('reciprocal vectors not visible by default');
    await page.waitForFunction(() => document.querySelectorAll('.vec-label').length >= 3);
    const bzLabels = await page.$$eval('.vec-label', (e) => e.map((el) => el.textContent));
    if (!['b₁', 'b₂', 'b₃'].every((l) => bzLabels.includes(l))) errors.push(`b1b2b3 labels missing: ${bzLabels}`);
    await page.click('#bzvec-show');
    const bzOff = await page.evaluate(() => window.crystalviz.state.bzView.vecGroup.visible);
    if (bzOff) errors.push('bzvec-show toggle off failed');
    await page.click('#bzvec-show');

    // 3) mouse-pick a high-symmetry point (raycast) by clicking its projected pixel
    const target = await page.evaluate(() => {
      const { state, viewer } = window.crystalviz;
      const bz = state.bzView;
      const mesh = bz.pickables[1]; // a non-Gamma point
      const ndc = mesh.position.clone().project(viewer.camera);
      const r = viewer.renderer.domElement.getBoundingClientRect();
      return {
        x: r.left + (ndc.x * 0.5 + 0.5) * r.width,
        y: r.top + (-ndc.y * 0.5 + 0.5) * r.height,
        before: bz.path.length, label: mesh.userData.label,
      };
    });
    await page.mouse.move(target.x, target.y);
    await page.mouse.down();
    await page.mouse.up();
    const picked = await page.evaluate(() => window.crystalviz.state.bzView.path.map((p) => p.label));
    if (picked.length !== target.before + 1) errors.push(`pick failed: path=${JSON.stringify(picked)} (expected +1 with ${target.label})`);
    await page.evaluate(() => window.crystalviz.state.bzView.clearPath());

    // 4) populate k-path via suggested path
    await page.click('#btn-kpath-suggest');
    await page.waitForFunction(() => document.querySelectorAll('#kpath-list li').length > 2, { timeout: 5000 });
    const kcount = await page.$$eval('#kpath-list li', (e) => e.length);

    // 4) labels rendered (CSS2D) for high-sym points
    const labels = await page.$$eval('.kpoint-label', (e) => e.length);

    await checkPngLabels(page, '.kpoint-label', 6);
    await checkPngLabels(page, '.vec-label', 3);

    console.log(`canvas=${canvases} legend=${legendRows} recolor=${recolored} ortho=${orthoDefault} gizmo=${gizmo} measure=${measItems} ineqRows=${ineqRows} orbRows=${orbRows} symChips=${symChips} atomSel=${sitePG} picked=${target.label} kpath_items=${kcount} kpoint_labels=${labels}`);
    assert.deepEqual(errors, []);
    console.log('Offline document, magnetic primitive, BZ and independent tabs passed');
  } finally {
    await browser.close();
  }
}
check().catch(error => { console.error(error); process.exitCode = 1; });
