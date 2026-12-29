import * as THREE from 'three';
import { TrackballControls } from 'three/addons/controls/TrackballControls.js';
import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';

const BG = { light: 0xffffff, dark: 0x1a1d23 };

// Camera-local rotation axes. The camera moves opposite to the apparent
// rotation of the model. Local +Z points from the target to the viewer.
const TURN_AXES = {
  up: [1, 0, 0], down: [-1, 0, 0],
  left: [0, 1, 0], right: [0, -1, 0],
  ccw: [0, 0, -1], cw: [0, 0, 1],
};

export class Viewer {
  constructor(container) {
    this.container = container;
    const w = container.clientWidth, h = container.clientHeight;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(BG.light);

    this.mode = 'ortho'; // parallel projection by default
    this.camera = this._makeCamera('ortho');
    this._fit = { center: new THREE.Vector3(), radius: 5 };

    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = false; // default Scheme A (Standard PBR with high-quality gradients)
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    this.labelRenderer = new CSS2DRenderer();
    this.labelRenderer.setSize(w, h);
    const ld = this.labelRenderer.domElement.style;
    ld.position = 'absolute'; ld.top = '0'; ld.left = '0'; ld.pointerEvents = 'none';
    container.appendChild(this.labelRenderer.domElement);

    // Trackball: free tumble in any direction (no polar-angle / pole lock).
    this.controls = new TrackballControls(this.camera, this.renderer.domElement);
    this.controls.rotateSpeed = 3.0;
    this.controls.zoomSpeed = 1.2;
    this.controls.panSpeed = 0.8;
    this.controls.staticMoving = false;
    this.controls.dynamicDampingFactor = 0.2;

    this.hemiLight = new THREE.HemisphereLight(0xffffff, 0x666666, 0.70);
    this.scene.add(this.hemiLight);

    this.dirLight1 = new THREE.DirectionalLight(0xffffff, 0.95);
    this.dirLight1.position.set(10, 16, 12);
    this.dirLight1.castShadow = true;
    this.dirLight1.shadow.mapSize.width = 1024;
    this.dirLight1.shadow.mapSize.height = 1024;
    this.dirLight1.shadow.camera.near = 0.1;
    this.dirLight1.shadow.camera.far = 100;
    this.dirLight1.shadow.bias = -0.001;

    this.dirLight2 = new THREE.DirectionalLight(0xffffff, 0.45);
    this.dirLight2.position.set(-10, -10, -10);

    this.scene.add(this.dirLight1, this.dirLight2);

    this.content = new THREE.Group();
    this.scene.add(this.content);

    this._buildGizmo();

    this._resizeObserver = new ResizeObserver(() => this.resize());
    this._resizeObserver.observe(container);
    this._animate = this._animate.bind(this);
    this.setVisible(true);
  }

  setVisible(visible) {
    this.controls.enabled = visible;
    if (visible) {
      this.resize();
      if (this._frame == null) this._animate();
    } else {
      cancelAnimationFrame(this._frame);
      this._frame = null;
    }
  }

  dispose() {
    this.setVisible(false);
    this._resizeObserver.disconnect();
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }

  setContent(group) {
    if (this.content) {
      this.scene.remove(this.content);
      this.content.traverse((o) => {
        if (o.isCSS2DObject && o.element && o.element.parentNode) {
          o.element.parentNode.removeChild(o.element);
        }
      });
    }
    this.content = group;
    this.scene.add(group);
  }

  _makeCamera(mode) {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    const aspect = w && h ? w / h : 1;
    let cam;
    if (mode === 'persp') {
      cam = new THREE.PerspectiveCamera(45, aspect, 0.01, 5000);
    } else {
      const d = 10;
      cam = new THREE.OrthographicCamera(-d * aspect, d * aspect, d, -d, -10000, 10000);
    }
    cam.position.set(10, 8, 12);
    cam.up.set(0, 1, 0);
    return cam;
  }

  setProjection(mode) {
    if (mode === this.mode) return;
    const direction = this.camera.position.clone().sub(this.controls.target).normalize();
    const up = this.camera.up.clone();
    this._stopMotion();
    this.mode = mode;
    this.camera = this._makeCamera(mode);
    this.camera.up.copy(up);
    this.controls.object = this.camera;
    this._applyFit(direction);
    this.controls.update();
  }

  // Discrete commands must not inherit the tail of a drag or wheel gesture.
  _stopMotion() {
    const c = this.controls;
    c._lastAngle = 0;
    c._movePrev.copy(c._moveCurr);
    c._panStart.copy(c._panEnd);
    c._zoomStart.copy(c._zoomEnd);
  }

  fit(group, { preserveOrientation = false } = {}) {
    const box = new THREE.Box3().setFromObject(group);
    if (box.isEmpty()) return;
    // Real and reciprocal space share Cartesian axes, but not a center or scale.
    // Measure the eye vector before moving the target and retain camera.up for roll.
    let direction;
    if (preserveOrientation) {
      direction = this.camera.position.clone().sub(this.controls.target).normalize();
    }
    this._stopMotion();
    this._fit.center = box.getCenter(new THREE.Vector3());
    this._fit.radius = Math.max(box.getSize(new THREE.Vector3()).length() * 0.5, 0.5);
    this._applyFit(direction);
    this.controls.update();
  }

  _applyFit(dir = new THREE.Vector3(0.55, 0.45, 1).normalize()) {
    const { center, radius } = this._fit;
    const w = this.container.clientWidth, h = this.container.clientHeight;
    // A file can finish loading in a hidden tab. Use the last valid
    // aspect until the next resize, keeping fit independent of visibility.
    const aspect = w && h ? w / h : this._aspect || 1;
    this._aspect = aspect;
    this.controls.target.copy(center);
    if (this.camera.isOrthographicCamera) {
      const r = radius * 1.15 / Math.min(1, aspect);
      this.camera.left = -r * aspect; this.camera.right = r * aspect;
      this.camera.top = r; this.camera.bottom = -r;
      const dist = radius * 4 + 1;
      this.camera.position.copy(center).addScaledVector(dir, dist);
      this.camera.near = 0.01; this.camera.far = dist + radius * 8;
      this.camera.zoom = 1;
    } else {
      const dist = radius / Math.sin((this.camera.fov * Math.PI / 180) / 2) * 1.15 + 0.5;
      this.camera.aspect = aspect;
      this.camera.zoom = Math.min(1, aspect);
      this.camera.position.copy(center).addScaledVector(dir, dist);
      this.camera.near = Math.max(dist / 500, 0.001);
      this.camera.far = dist * 500;
    }
    this.camera.updateProjectionMatrix();

    // Adjust shadow camera to focus tightly on the cell!
    const shadowDist = radius * 2.5 + 5.0;
    this.dirLight1.position.copy(center).add(new THREE.Vector3(1.0, 1.6, 1.2).normalize().multiplyScalar(shadowDist));
    const shadowBound = radius * 1.35;
    this.dirLight1.shadow.camera.left = -shadowBound;
    this.dirLight1.shadow.camera.right = shadowBound;
    this.dirLight1.shadow.camera.top = shadowBound;
    this.dirLight1.shadow.camera.bottom = -shadowBound;
    this.dirLight1.shadow.camera.near = 0.1;
    this.dirLight1.shadow.camera.far = shadowDist + radius * 3.0;
    this.dirLight1.shadow.camera.updateProjectionMatrix();
  }

  resize() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    if (!w || !h) return;
    const aspect = w / h;
    // Fit the short side of a comparison pane without changing the
    // user's zoom, pan or orientation when entering/exiting the grid.
    const scale = Math.min(1, this._aspect || aspect) / Math.min(1, aspect);
    this._aspect = aspect;
    if (this.camera.isOrthographicCamera) {
      const vert = (this.camera.top - this.camera.bottom) * scale / 2;
      this.camera.top = vert; this.camera.bottom = -vert;
      this.camera.left = -vert * aspect; this.camera.right = vert * aspect;
    } else {
      this.camera.aspect = aspect;
      this.camera.zoom /= scale;
    }
    this.camera.updateProjectionMatrix();
    if (this._width !== w || this._height !== h) {
      this.renderer.setSize(w, h);
      this.labelRenderer.setSize(w, h);
      this._width = w;
      this._height = h;
    }
    this.controls.handleResize(); // trackball needs the screen rect refreshed
  }

  setBackground(name) {
    this.scene.background = new THREE.Color(BG[name] || BG.light);
  }

  setRenderStyle(style) {
    const isShadow = style === 'shadow';
    if (this.renderer.shadowMap.enabled === isShadow) return;
    this.renderer.shadowMap.enabled = isShadow;
    this.renderer.shadowMap.needsUpdate = true;
    this.scene.traverse((o) => {
      if (o.material) {
        if (Array.isArray(o.material)) {
          o.material.forEach((m) => { m.needsUpdate = true; });
        } else {
          o.material.needsUpdate = true;
        }
      }
    });
  }

  pick(event, meshes) {
    if (!meshes || !meshes.length) return null;
    if (!this._ray) { this._ray = new THREE.Raycaster(); this._ndc = new THREE.Vector2(); }
    const r = this.renderer.domElement.getBoundingClientRect();
    this._ndc.x = ((event.clientX - r.left) / r.width) * 2 - 1;
    this._ndc.y = -((event.clientY - r.top) / r.height) * 2 + 1;
    this._ray.setFromCamera(this._ndc, this.camera);
    const hits = this._ray.intersectObjects(meshes, false);
    return hits.length ? hits[0].object : null;
  }

  exportPNG() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    const source = this.renderer.domElement;
    const ratio = this.renderer.getPixelRatio();
    const size = Math.min(96, w, h);
    const side = Math.floor(size * ratio);

    // Capture the axes in isolation before drawing the actual view. The
    // WebGL scissor origin is bottom-left, whereas drawImage uses top-left.
    const axes = document.createElement('canvas');
    axes.width = axes.height = side;
    this._renderGizmo(0, 0, size, this.scene.background);
    axes.getContext('2d').drawImage(source, 0, side - source.height);

    this.renderer.setViewport(0, 0, w, h);
    this.renderer.render(this.scene, this.camera);
    this._renderLabels();
    const image = document.createElement('canvas');
    image.width = source.width;
    image.height = source.height;
    const ctx = image.getContext('2d');
    ctx.drawImage(source, 0, 0);
    drawLabels(ctx, this.labelRenderer.domElement, ratio);
    this._renderGizmo(); // restore the on-screen overlay
    this.renderer.setViewport(0, 0, w, h);

    const background = this.scene.background.getHex();
    const pad = Math.ceil(10 * ratio);
    const pos = axisPosition(ctx, background, side, pad);
    if (pos) {
      ctx.drawImage(axes, pos.x, pos.y);
      return image.toDataURL('image/png');
    }

    // A zoomed-in view may have no empty square. Keep the original pixels
    // intact and add space only to the exported image.
    const extended = document.createElement('canvas');
    extended.width = image.width + side + 2 * pad;
    extended.height = image.height;
    const out = extended.getContext('2d');
    out.fillStyle = '#' + this.scene.background.getHexString();
    out.fillRect(0, 0, extended.width, extended.height);
    out.drawImage(image, side + 2 * pad, 0);
    out.drawImage(axes, pad, Math.max(0, image.height - side - pad));
    return extended.toDataURL('image/png');
  }

  // -- corner axis gizmo -------------------------------------------------
  _buildGizmo() {
    this.axisScene = new THREE.Scene();
    this.axisCamera = new THREE.OrthographicCamera(-1.7, 1.7, 1.7, -1.7, 0.1, 100);
    const axes = [
      { dir: new THREE.Vector3(1, 0, 0), color: 0xff6b6b, label: 'x' },
      { dir: new THREE.Vector3(0, 1, 0), color: 0x66cc66, label: 'y' },
      { dir: new THREE.Vector3(0, 0, 1), color: 0x6699ff, label: 'z' },
    ];
    for (const a of axes) {
      this.axisScene.add(_fatArrow(a.dir, a.color));
      const label = _textSprite(a.label, a.color);
      label.position.copy(a.dir).multiplyScalar(1.4);
      this.axisScene.add(label);
    }
  }

  viewAlong(axis) {
    this._stopMotion();
    const target = this.controls.target;
    const dist = this.camera.position.distanceTo(target) || (this._fit.radius * 4 + 1);
    const dir = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }[axis];
    const up = { x: [0, 0, 1], y: [0, 0, 1], z: [0, 1, 0] }[axis];
    this.camera.position.copy(target).addScaledVector(new THREE.Vector3(...dir), dist);
    this.camera.up.set(...up);
    this.camera.lookAt(target);
    this.controls.update();
    this.camera.updateMatrixWorld();
  }

  rotateStep(direction, degrees) {
    const localAxis = TURN_AXES[direction];
    if (!localAxis || !Number.isFinite(degrees) || degrees <= 0) return;
    this._stopMotion();
    const { camera, controls } = this;
    const axis = new THREE.Vector3(...localAxis).applyQuaternion(camera.quaternion);
    const turn = new THREE.Quaternion().setFromAxisAngle(axis, THREE.MathUtils.degToRad(degrees % 360));
    // Use the actual screen up vector. After an oblique fit the camera's
    // preferred up vector need not be perpendicular to the viewing line.
    camera.up.set(0, 1, 0).applyQuaternion(camera.quaternion).applyQuaternion(turn).normalize();
    if (localAxis[2] === 0) {
      camera.position.sub(controls.target).applyQuaternion(turn).add(controls.target);
    }
    controls.update();
    camera.updateMatrixWorld();
  }

  _renderGizmo(x = 8, y = 8, size = 96, background = null) {
    const dir = new THREE.Vector3().subVectors(this.camera.position, this.controls.target).normalize();
    this.axisCamera.position.copy(dir.multiplyScalar(5));
    this.axisCamera.up.copy(this.camera.up);
    this.axisCamera.lookAt(0, 0, 0);
    this.axisScene.background = background;
    const r = this.renderer;
    const prevAutoClear = r.autoClear;
    r.autoClear = false;
    r.setScissorTest(true);
    r.setViewport(x, y, size, size);
    r.setScissor(x, y, size, size);
    r.clearDepth();
    r.render(this.axisScene, this.axisCamera);
    r.setScissorTest(false);
    r.autoClear = prevAutoClear;
  }

  _renderLabels() {
    this.labelRenderer.render(this.scene, this.camera);
    this.content.userData.layoutLabels?.(this.camera);
  }

  _animate() {
    this._frame = requestAnimationFrame(this._animate);
    this.controls.update();
    const w = this.container.clientWidth, h = this.container.clientHeight;
    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, w, h);
    this.renderer.render(this.scene, this.camera);
    this._renderLabels();
    this._renderGizmo();
  }
}

// CSS2D labels are single-line DOM text. Use the same positions, stacking
// order and computed styles as the current frame, including selected points.
function drawLabels(ctx, layer, ratio) {
  const origin = layer.getBoundingClientRect();
  const labels = [...layer.children].map(el => ({
    el, rect: el.getBoundingClientRect(), style: getComputedStyle(el),
  }));
  labels.sort((a, b) => (Number(a.style.zIndex) || 0) - (Number(b.style.zIndex) || 0));
  ctx.save();
  ctx.scale(ratio, ratio);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  for (const { el, rect, style } of labels) {
    if (!rect.width || !rect.height || style.visibility !== 'visible') continue;
    ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    ctx.fillStyle = style.color;
    ctx.globalAlpha = Number(style.opacity);
    ctx.shadowColor = style.textShadow.match(/rgba?\([^)]+\)/)?.[0] || 'transparent';
    ctx.shadowBlur = 3 * ratio;
    ctx.fillText(el.textContent, rect.left - origin.left + rect.width / 2,
      rect.top - origin.top + rect.height / 2);
  }
  ctx.restore();
}

// Inspect the finished image, including labels. All coordinates here are
// physical canvas pixels with a top-left origin.
function axisPosition(ctx, background, side, pad) {
  const { width: w, height: h } = ctx.canvas;
  const { data } = ctx.getImageData(0, 0, w, h);
  const span = side + 2 * pad;
  const bgR = (background >> 16) & 255;
  const bgG = (background >> 8) & 255;
  const bgB = background & 255;
  let left = w, right = 0, top = h, bottom = 0;
  // Track consecutive empty pixels in each column to find a free square
  // even when the overall bounding box reaches all four edges.
  const empty = new Uint32Array(w);
  let fallback = null;
  let fallbackScore = Infinity;
  for (let y = 0, i = 0; y < h; y++) {
    let run = 0;
    let rowFound = false;
    for (let x = 0; x < w; x++, i += 4) {
      const isBg = Math.abs(data[i] - bgR) <= 1
        && Math.abs(data[i + 1] - bgG) <= 1
        && Math.abs(data[i + 2] - bgB) <= 1;
      if (!isBg) {
        left = Math.min(left, x);
        right = Math.max(right, x + 1);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y + 1);
        empty[x] = 0;
      } else {
        empty[x]++;
      }
      run = empty[x] >= span ? run + 1 : 0;
      if (run === span && !rowFound) {
        rowFound = true;
        const fx = x + 1 - span + pad;
        const fy = y + 1 - span + pad;
        if (fx - fy < fallbackScore) {
          fallbackScore = fx - fy;
          fallback = { x: fx, y: fy };
        }
      }
    }
  }
  if (w < span || h < span) return null;
  const x = Math.max(pad, Math.min(left, w - side - pad));
  const y = Math.max(pad, Math.min(bottom - side, h - side - pad));
  if (left >= span) return { x: left - side - pad, y };
  if (h - bottom >= span) return { x, y: bottom + pad };
  if (w - right >= span) return { x: right + pad, y };
  if (top >= span) return { x, y: top - side - pad };
  return fallback;
}

function _fatArrow(dir, color) {
  const g = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ color }); // unlit (gizmo scene has no lights)
  const shaftLen = 0.78, headLen = 0.32, shaftR = 0.07, headR = 0.16;
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(shaftR, shaftR, shaftLen, 14), mat);
  shaft.position.y = shaftLen / 2;
  const head = new THREE.Mesh(new THREE.ConeGeometry(headR, headLen, 18), mat);
  head.position.y = shaftLen + headLen / 2;
  g.add(shaft, head);
  g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
  return g;
}

function _textSprite(text, color) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#' + color.toString(16).padStart(6, '0');
  ctx.font = 'bold 46px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 32, 36);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map: new THREE.CanvasTexture(c), depthTest: false, transparent: true,
  }));
  sprite.scale.set(0.6, 0.6, 0.6);
  return sprite;
}
