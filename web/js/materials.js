// Keep each canvas in place while switching the toolbar and side panel.
// Only the active controls are mounted, so native shortcuts and selectors
// always refer to one document and no IDs are duplicated in comparison mode.
export function mountMaterials(createMaterial) {
  const byId = id => document.getElementById(id);
  const views = byId('views'), tabs = byId('material-tabs');
  const add = byId('add-material'), compare = byId('compare'), files = byId('files');
  const materials = [];
  let current = null;
  let comparing = false;
  let serial = 0;
  // Each viewer owns a WebGL context. Limit the number of live canvases
  // to reduce memory pressure and avoid evicting older contexts.
  const maxViews = 6;

  byId('close-about').onclick = () => byId('about').close();

  function select(material) {
    const changed = current !== material;
    if (changed) {
      if (current) current.scrollTop = current.panel.scrollTop;
      byId('tools').replaceChildren(material.toolbar);
      byId('view-controls').replaceChildren(material.orientation);
      byId('side').replaceChildren(material.panel);
      material.panel.scrollTop = material.scrollTop || 0;
      current = material;
      window.crystalviz = material.app;
      document.body.classList.toggle('bg-light', material.viewport.classList.contains('bg-light'));
    }
    if (materials.length < 2) comparing = false;
    compare.disabled = materials.length < 2;
    compare.setAttribute('aria-pressed', String(comparing));
    compare.textContent = comparing ? '退出对比' : '并排对比';
    add.disabled = materials.length >= maxViews;
    views.classList.toggle('comparing', comparing);
    views.style.setProperty('--columns', materials.length > 4 ? 3 : 2);
    for (const m of materials) {
      const active = m === current;
      m.tab.classList.toggle('active', active);
      m.button.setAttribute('aria-pressed', String(active));
      m.close.hidden = materials.length === 1;
      m.viewport.classList.toggle('active', active);
      m.viewport.hidden = !active && !comparing;
      for (const [id, el] of Object.entries(m.parts)) {
        if (active) el.id = id;
        else el.removeAttribute('id');
      }
    }
    for (const m of materials) m.app?.viewer.setVisible(!m.viewport.hidden);
    if (changed) material.tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function close(m) {
    if (materials.length === 1) return;
    const index = materials.indexOf(m);
    materials.splice(index, 1);
    m.app.dispose();
    m.tab.remove();
    m.viewport.remove();
    select(current === m ? materials[Math.min(index, materials.length - 1)] : current);
  }

  function create() {
    const template = byId('material-template').content.cloneNode(true);
    const toolbar = template.querySelector('#toolbar');
    const orientation = template.querySelector('#orientation');
    const panel = template.querySelector('#panel');
    const viewport = template.querySelector('.viewport');
    const parts = { viewport, legend: viewport.querySelector('.legend'),
      'drop-hint': viewport.querySelector('.drop-hint'), status: viewport.querySelector('.status') };
    const roots = { toolbar, orientation, panel, ...parts };
    const lookup = id => roots[id] || toolbar.querySelector('#' + id) ||
      orientation.querySelector('#' + id) || panel.querySelector('#' + id);
    const tab = document.createElement('div');
    tab.className = 'material-tab';
    const button = document.createElement('button');
    const remove = document.createElement('button');
    remove.className = 'close-material';
    remove.textContent = '×';
    tab.append(button, remove);
    tabs.append(tab);
    views.append(viewport);
    const m = { toolbar, orientation, panel, viewport, parts, tab, button, close: remove };
    materials.push(m);
    function rename(name, formula) {
      const title = formula && /^POSCAR$/i.test(name) ? name + ' · ' + formula : name;
      button.textContent = title;
      button.title = formula ? name + ' · ' + formula : name;
      remove.setAttribute('aria-label', '关闭 ' + name);
      viewport.querySelector('.pane-name').textContent = title;
    }
    rename('材料 ' + (++serial));
    select(m);
    m.app = createMaterial(lookup, rename, () => files.click());
    window.crystalviz = m.app;
    button.onclick = () => select(m);
    remove.onclick = () => close(m);
    viewport.addEventListener('pointerdown', () => {
      if (m !== current) select(m);
    }, true);
    for (const type of ['dragenter', 'dragover', 'dragleave', 'drop']) {
      viewport.addEventListener(type, e => {
        e.preventDefault();
        viewport.classList.toggle('dragover', type === 'dragenter' || type === 'dragover');
        if (type === 'drop' && e.dataTransfer.files.length) {
          select(m);
          openFiles([...e.dataTransfer.files]);
        }
      });
    }
    return m;
  }

  function openFiles(list) {
    if (!list.length) return;
    const reuse = !current.app.state.structureGroup && !current.loading;
    if (list.length > maxViews - materials.length + Number(reuse)) {
      current.app.setStatus('最多同时打开 ' + maxViews + ' 个材料，请先关闭部分标签或减少所选文件。', true);
      return;
    }
    for (const [i, file] of list.entries()) {
      const m = i === 0 && reuse ? current : create();
      m.loading = true;
      m.app.loadFile(file).finally(() => { m.loading = false; });
    }
  }

  files.onchange = () => {
    const list = [...files.files];
    files.value = '';
    openFiles(list);
  };
  add.onclick = create;
  compare.onclick = () => { comparing = !comparing; select(current); };
  create();
}
