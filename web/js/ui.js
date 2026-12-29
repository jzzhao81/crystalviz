// Bind controls and asynchronous status messages to one material.
export function createUI($) {
  let _statusTimer = null;
  function setStatus(msg, isError = false) {
    const el = $('status');
    el.textContent = msg;
    el.classList.toggle('error', isError);
    el.classList.add('show');
    clearTimeout(_statusTimer);
    _statusTimer = setTimeout(() => el.classList.remove('show'), isError ? 6000 : 3000);
  }

  function renderStructInfo(data) {
    const sg = data.spacegroup || {};
    const msg = data.has_magnetism ? data.magnetic_spacegroup : null;
    const rows = [
      ['化学式', data.formula],
      ['原子数', data.natoms],
      ['空间群', sg.symbol ? `${sg.symbol} (#${sg.number})` : '—'],
    ];
    if (msg) {
      rows.push(['磁群 (BNS 计算值)', `${msg.bns_symbol} (${msg.bns_number})`]);
      if (msg.ignored_weak_moments) {
        rows.push(['磁群计算', '已忽略容差内的弱磁矩']);
      }
      const source = msg.source_bns;
      if (source && (source.bns_number !== msg.bns_number ||
          source.bns_symbol.replace(/\s/g, '') !== msg.bns_symbol)) {
        rows.push(['文件声明 (BNS)', [source.bns_symbol, source.bns_number].filter(Boolean).join(' ')]);
      }
      rows.push(['磁群类型', `${msg.type} 类 · ${msg.magnetic_point_group}`]);
      rows.push(['磁序', msg.ordering]);
      rows.push(['净磁矩', `${Number(msg.total_moment_mag || 0).toFixed(2)} μB`]);
    }
    rows.push(['键数', data.bonds.length]);
    const info = $('struct-info');
    info.replaceChildren();
    for (const [label, value] of rows) {
      const title = document.createElement('dt');
      const entry = document.createElement('dd');
      title.textContent = label;
      entry.textContent = value;
      info.append(title, entry);
    }

    const magCtl = $('mag-controls');
    if (magCtl) magCtl.classList.toggle('hidden', !data.has_magnetism);
  }

  function syncCellOptions(hasMagnetism, currentKind) {
    const sel = $('cell-select');
    if (!sel) return currentKind;
    const opts = hasMagnetism
      ? [
          ['conventional', '常规磁胞 (conventional)'],
          ['magnetic_primitive', '磁原胞 (magnetic prim.)'],
          ['chemical_primitive', '非磁原胞 (chemical prim.)'],
        ]
      : [
          ['conventional', '常规 (conventional)'],
          ['primitive', '原胞 (primitive)'],
        ];
    sel.innerHTML = opts.map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
    let next = currentKind;
    if (hasMagnetism && next === 'primitive') next = 'magnetic_primitive';
    if (!hasMagnetism && (next === 'magnetic_primitive' || next === 'chemical_primitive')) next = 'primitive';
    if (!opts.some(([v]) => v === next)) next = 'conventional';
    sel.value = next;
    return next;
  }

  function fmtFrac(c) {
    return c.map((x) => x.toFixed(3)).join(', ');
  }

  // Per-element-pair bond control, as a compact dropdown: pick a pair, then toggle
  // whether it bonds and set its cutoff. `pairs` is the live state array of
  // {a, b, cutoff, enabled} (mutated in place); onChange() refetches the bonds.
  function optLabel(p) {
    return `${p.a}–${p.b}${p.enabled ? '' : '（关）'}`;
  }

  function syncPairFields(pairs) {
    const sel = $('bond-pair-select');
    const p = pairs[parseInt(sel.value, 10)];
    if (!p) return;
    $('bond-pair-on').checked = p.enabled;
    $('bond-pair-cut').value = p.cutoff;
  }

  function renderBondPairs(pairs, onChange) {
    const box = $('bond-pair-edit');
    const sel = $('bond-pair-select');
    if (!pairs || !pairs.length) { box.classList.add('hidden'); sel.innerHTML = ''; return; }
    box.classList.remove('hidden');

    const prev = parseInt(sel.value, 10);
    sel.innerHTML = pairs.map((p, i) => `<option value="${i}">${optLabel(p)}</option>`).join('');
    sel.value = String(Number.isInteger(prev) && prev >= 0 && prev < pairs.length ? prev : 0);
    syncPairFields(pairs);

    // These controls are persistent DOM nodes, so assign (not addEventListener)
    // to avoid stacking handlers across re-renders; each rebinds to `pairs`.
    sel.onchange = () => syncPairFields(pairs);
    $('bond-pair-on').onchange = () => {
      const p = pairs[parseInt(sel.value, 10)];
      if (!p) return;
      p.enabled = $('bond-pair-on').checked;
      sel.options[sel.selectedIndex].textContent = optLabel(p);
      onChange();
    };
    $('bond-pair-cut').onchange = () => {
      const p = pairs[parseInt(sel.value, 10)];
      if (!p) return;
      const v = parseFloat($('bond-pair-cut').value);
      if (Number.isFinite(v) && v > 0) { p.cutoff = v; onChange(); }
      else { $('bond-pair-cut').value = p.cutoff; }  // reject blank/≤0; restore shown value
    };
  }

  function clearBondPairs() {
    $('bond-pair-edit').classList.add('hidden');
    $('bond-pair-select').innerHTML = '';
  }

  function renderKPath(path, onRemove) {
    const ol = $('kpath-list');
    if (!path.length) {
      ol.innerHTML = '<li style="justify-content:center;color:var(--muted)">尚未选点</li>';
      return;
    }
    ol.innerHTML = '';
    path.forEach((p, i) => {
      const li = document.createElement('li');
      if (i && p.breakBefore) li.classList.add('path-break');
      li.innerHTML = `<span class="lbl">${p.label}</span>`
        + `<span class="frac">${fmtFrac(p.coord_frac)}</span>`
        + `<span class="rm" title="移除">✕</span>`;
      li.querySelector('.rm').addEventListener('click', () => onRemove(i));
      ol.appendChild(li);
    });
  }

  function renderBZMode(bzData, activeMode, onModeChange) {
    const box = $('bz-mode-box');
    if (!box) return;
    if (!bzData || !bzData.has_magnetism) {
      box.classList.add('hidden');
      return;
    }
    box.classList.remove('hidden');
    const toggle = $('bz-mode-toggle');
    toggle.querySelectorAll('button').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === activeMode);
      btn.onclick = () => onModeChange && onModeChange(btn.dataset.mode);
    });
    const ratio = bzData.folding_ratio || 1;
    const info = $('bz-folding-info');
    info.textContent = ratio > 1.01
      ? `布里渊区折叠 ${ratio}×（磁 BZ 体积为非磁 BZ 的 1/${ratio}）`
      : '磁原胞与非磁原胞体积相同（折叠比 1×）';
    if (activeMode === 'overlay') {
      const legend = document.createElement('div');
      legend.innerHTML = '<span class="mag">● 磁 BZ</span>　<span class="chem">● 非磁 BZ</span>';
      info.append(legend, '叠加时可选取磁 BZ 的高对称点。');
    }
  }

  const chips = (ops) =>
    ops.map((s) => `<span class="op${s.includes("'") ? ' anti' : ''}">${s}</span>`).join('');

  function renderSymOps(data) {
    const el = $('symops');
    const isMag = Boolean(data.is_magnetic);
    const label = isMag
      ? `磁群生成元 (${data.generators.length}) · 幺正 ${data.unitary_order} / 反幺正 ${data.antiunitary_order}`
      : `生成元 (${data.generators.length})`;
    const btnText = isMag
      ? `显示全部 ${data.order} 个磁对称操作 ▾`
      : `显示全部 ${data.order} 个对称操作 ▾`;

    el.innerHTML =
      `<div class="op-label">${label}</div>`
      + `<div class="op-list">${chips(data.generators)}</div>`
      + `<button id="symops-toggle" class="op-toggle">${btnText}</button>`
      + `<div id="symops-all" class="op-list hidden">${chips(data.operations)}</div>`;
    $('symops-toggle').addEventListener('click', () => {
      const all = $('symops-all');
      const hidden = all.classList.toggle('hidden');
      $('symops-toggle').textContent = hidden ? btnText : '收起 ▴';
    });
  }

  function orbitalHtml(orb) {
    if (!orb || !orb.found) return '';
    const row = (sh) => {
      const levels = sh.levels
        .map((lv) => `<span class="orb-lvl"><b>${lv.irrep}</b>${lv.orbitals.join(' ')}</span>`)
        .join('');
      return `<div class="orb-row"><span class="orb-sh">${sh.shell}</span><div class="orb-lvls">${levels}</div></div>`;
    };
    let html = '<div class="op-label" style="margin-top:10px">轨道对称性 / 晶体场劈裂（局域坐标）</div>'
      + `<div class="orb-table">${orb.shells.map(row).join('')}</div>`;
    if (orb.local_x && orb.local_z) {
      const fmt = (a) => '(' + a.map((v) => v.toFixed(2)).join(', ') + ')';
      html += `<div class="orb-axes">局域轴　x=${fmt(orb.local_x)}　z=${fmt(orb.local_z)}</div>`;
    }
    return html;
  }

  function renderSiteSymmetry(info, onEditMoment) {
    const orb = info.orbitals;
    const pg = info.point_group + (orb && orb.schoenflies ? ` (${orb.schoenflies})` : '');
    const isMag = Boolean(info.is_magnetic);
    const mCart = info.moment_cart || [0, 0, 0];
    const mCrys = info.moment_crystal || [0, 0, 0];
    const opsToShow = isMag && info.magnetic_operations && info.magnetic_operations.length
      ? info.magnetic_operations
      : info.operations;

    const mMagExact = Math.hypot(mCart[0], mCart[1], mCart[2]);
    // Use significant digits for display so weak components stay visible.
    const fmtMomentInput = v => Math.abs(v) < 1e-12 * mMagExact
      ? '0'
      : String(Number(v.toPrecision(12)));
    const fmtMomentMag = mMagExact > 0 && mMagExact < 1e-4
      ? mMagExact.toExponential(3)
      : mMagExact.toFixed(4);
    const fmtMomentVec = `(${mCart.map(fmtMomentInput).join(', ')})`;

    const el = $('site-sym');
    el.innerHTML =
      '<dl>'
      + `<dt>原子</dt><dd>#${info.index} ${info.element}</dd>`
      + (info.frac ? `<dt>分数坐标</dt><dd>${fmtFrac(info.frac)}</dd>` : '')
      + `<dt>${isMag ? '母群 Wyckoff' : 'Wyckoff'}</dt><dd>${info.wyckoff}</dd>`
      + (isMag
        ? `<dt>磁位点点群</dt><dd>${info.magnetic_point_group}（母群 ${info.point_group}）</dd>`
        : `<dt>位点点群</dt><dd>${pg}</dd>`)
      + `<dt>操作数</dt><dd>${opsToShow.length}</dd>`
      + (onEditMoment ? `<dt>磁矩 |m|</dt><dd>${fmtMomentMag} μB</dd>` : '')
      + (mMagExact > 0 ? `<dt>笛卡尔 m</dt><dd>${fmtMomentVec}</dd>` : '')
      + '</dl>'
      + `<div class="op-list">${chips(opsToShow)}</div>`
      + (onEditMoment ? '<div class="mag-edit">'
      + '<div class="mag-edit-head"><span class="op-label" style="margin:0">编辑原子磁矩 (μB)</span>'
      + '<select id="mag-edit-frame"><option value="cart">笛卡尔</option><option value="crystal">晶轴</option></select></div>'
      + '<div class="mag-vec-inputs">'
      + `<label>m<sub>x</sub><input type="number" id="mag-in-x" step="any" value="${fmtMomentInput(mCart[0])}" /></label>`
      + `<label>m<sub>y</sub><input type="number" id="mag-in-y" step="any" value="${fmtMomentInput(mCart[1])}" /></label>`
      + `<label>m<sub>z</sub><input type="number" id="mag-in-z" step="any" value="${fmtMomentInput(mCart[2])}" /></label>`
      + '</div>'
      + '<div class="mag-edit-actions">'
      + '<button type="button" id="btn-mag-atom">应用到该原子</button>'
      + `<button type="button" id="btn-mag-elem">所有 ${info.element}</button>`
      + '</div>'
      + '<div class="mag-edit-actions presets">'
      + '<button type="button" id="btn-mag-fm" title="同元素沿 +z 铁磁排列">FM +z</button>'
      + '<button type="button" id="btn-mag-afm" title="同元素沿 ±z 反铁磁交替">AFM ±z</button>'
      + '<button type="button" id="btn-mag-zero" title="清除全部原子磁矩">清零全部</button>'
      + '</div>'
      + '</div>'
      : '<p class="hint">非磁原胞忽略磁矩。请切回常规胞或磁原胞编辑磁矩。</p>')
      + orbitalHtml(orb);

    if (onEditMoment) {
      const frameSel = $('mag-edit-frame');
      const inputs = [$('mag-in-x'), $('mag-in-y'), $('mag-in-z')];
      const original = () => frameSel.value === 'crystal' ? mCrys : mCart;
      frameSel.onchange = () => {
        const vector = original();
        inputs.forEach((input, i) => { input.value = fmtMomentInput(vector[i]); });
      };
      // Editing one component must not commit display rounding on the other two.
      const readVec = () => {
        const vector = original();
        return inputs.map((input, i) =>
          input.value === fmtMomentInput(vector[i]) ? vector[i] : input.valueAsNumber || 0
        );
      };
      $('btn-mag-atom').onclick = () => onEditMoment({
        mode: 'atom', index: info.index, element: info.element, moment: readVec(), frame: frameSel.value,
      });
      $('btn-mag-elem').onclick = () => onEditMoment({
        mode: 'element', index: info.index, element: info.element, moment: readVec(), frame: frameSel.value,
      });
      $('btn-mag-fm').onclick = () => onEditMoment({
        mode: 'preset', preset: 'fm_z', index: info.index, element: info.element, moment: readVec(), frame: frameSel.value,
      });
      $('btn-mag-afm').onclick = () => onEditMoment({
        mode: 'preset', preset: 'afm_z', index: info.index, element: info.element, moment: readVec(), frame: frameSel.value,
      });
      $('btn-mag-zero').onclick = () => onEditMoment({
        mode: 'preset', preset: 'zero', index: info.index, element: info.element, moment: [0, 0, 0], frame: 'cart',
      });
    }
  }

  function clearSiteSymmetry() {
    $('site-sym').innerHTML =
      '<p class="hint">在结构视图中点击一个原子，查看其位点对称（点群）与磁矩设置。</p>';
  }

  function classColor(i, n) {
    return `hsl(${Math.round((360 * i) / Math.max(n, 1))}, 65%, 58%)`;
  }

  function renderInequiv(data, onClick) {
    const box = $('inequiv');
    box.innerHTML = '';
    const head = document.createElement('div');
    head.className = 'op-label';
    head.textContent = `${data.count} 种${data.is_magnetic ? '磁' : ''}不等价原子（当前晶胞共 ${data.natoms} 个）`;
    box.appendChild(head);
    data.classes.forEach((c, i) => {
      const row = document.createElement('div');
      row.className = 'ineq-row';
      const color = classColor(i, data.count);
      const magTag = c.moment_mag > 1e-4 ? `<span class="mag-val">${Number(c.moment_mag).toFixed(2)} μB</span>` : '';
      row.innerHTML = `<span class="sw" style="background:${color}"></span>`
        + `<span class="lbl">${c.element}</span>`
        + `<span class="wy">${c.wyckoff} · ${c.site_symmetry}</span>`
        + magTag
        + `<span class="cnt">×${c.count}</span>`;
      row.addEventListener('click', () => {
        const wasActive = row.classList.contains('active');
        box.querySelectorAll('.ineq-row').forEach((r) => r.classList.remove('active'));
        if (wasActive) { onClick(null, null); } else { row.classList.add('active'); onClick(c.members, color); }
      });
      box.appendChild(row);
    });
  }

  function clearInequiv() {
    $('inequiv').innerHTML =
      '<p class="hint">载入结构后显示对称不等价原子（轨道）；点某一类在 3D 中高亮。</p>';
  }

  function clearInequivActive() {
    $('inequiv').querySelectorAll('.ineq-row.active').forEach((r) => r.classList.remove('active'));
  }

  function renderLegend(data, colorOverride, onColor) {
    const box = $('legend');
    const seen = new Map();
    for (const a of data.atoms) if (!seen.has(a.element)) seen.set(a.element, (colorOverride && colorOverride[a.element]) || a.color);
    if (!seen.size) { box.classList.add('hidden'); return; }
    box.innerHTML = [...seen]
      .map(([el, c]) => `<div class="row"><input type="color" class="sw" value="${c}" data-el="${el}" title="点击改色"><span>${el}</span></div>`)
      .join('');
    box.querySelectorAll('input.sw').forEach((inp) => {
      inp.addEventListener('input', (e) => onColor && onColor(e.target.dataset.el, e.target.value));
    });
    box.classList.remove('hidden');
  }

  function addMeasureResult(text) {
    const el = $('measure-result');
    if (el.classList.contains('hint')) { el.classList.remove('hint'); el.innerHTML = ''; }
    const item = document.createElement('div');
    item.className = 'measure-item';
    item.textContent = text;
    el.appendChild(item);
  }

  function clearMeasureResults() {
    const el = $('measure-result');
    el.className = 'hint';
    el.textContent = '测距：点选 2 个原子；测角：点选 3 个原子（中间为顶点）。';
  }

  function setActiveTab(view) {
    $('tab-structure').classList.toggle('active', view === 'structure');
    $('tab-bz').classList.toggle('active', view === 'bz');
    $('info').classList.toggle('hidden', view === 'bz');
    $('bz-panel').classList.toggle('hidden', view !== 'bz');
    $('btn-export').classList.toggle('hidden', view !== 'bz');
  }

  function hideDropHint() {
    const h = $('drop-hint');
    if (h) h.style.display = 'none';
  }

  return {
    setStatus, renderStructInfo, syncCellOptions, renderBondPairs,
    clearBondPairs, renderKPath, renderBZMode, renderSymOps,
    renderSiteSymmetry, clearSiteSymmetry, classColor, renderInequiv,
    clearInequiv, clearInequivActive, renderLegend, addMeasureResult,
    clearMeasureResults, setActiveTab, hideDropHint,
    dispose() { clearTimeout(_statusTimer); },
  };
}
