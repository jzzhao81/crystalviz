import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';

// a1/b1 red, a2/b2 green, a3/b3 blue (VESTA-like axis convention).
export const AXIS_COLORS = [0xd94f4f, 0x3fa34d, 0x4d7dff];

const _SHAFT = new THREE.CylinderGeometry(1, 1, 1, 12, 1, true);
const _HEAD = new THREE.ConeGeometry(1, 1, 16);
// Shared module-level geometries: per-group dispose passes must skip these.
_SHAFT.userData.shared = true;
_HEAD.userData.shared = true;
const _UP = new THREE.Vector3(0, 1, 0);

// Basis-vector triad (a1a2a3 / b1b2b3) as origin-anchored arrows with CSS2D
// labels. Unlit materials — these are annotations, not part of the geometry.
export function basisArrows(vectors, labels, colors, { shaftR, headR, headLen }) {
  const group = new THREE.Group();
  vectors.forEach((v, i) => {
    const vec = new THREE.Vector3().fromArray(v);
    const len = vec.length();
    if (len < 1e-8) return;
    const dir = vec.clone().divideScalar(len);
    const head = Math.min(headLen, len * 0.35);
    const mat = new THREE.MeshBasicMaterial({ color: colors[i] });

    const shaft = new THREE.Mesh(_SHAFT, mat);
    shaft.scale.set(shaftR, len - head, shaftR);
    shaft.position.copy(dir).multiplyScalar((len - head) / 2);
    shaft.quaternion.setFromUnitVectors(_UP, dir);

    const cone = new THREE.Mesh(_HEAD, mat);
    cone.scale.set(headR, head, headR);
    cone.position.copy(dir).multiplyScalar(len - head / 2);
    cone.quaternion.setFromUnitVectors(_UP, dir);

    const div = document.createElement('div');
    div.className = 'vec-label';
    div.textContent = labels[i];
    div.style.color = '#' + colors[i].toString(16).padStart(6, '0');
    const label = new CSS2DObject(div);
    label.position.copy(dir).multiplyScalar(len + Math.max(head * 0.9, len * 0.05));

    group.add(shaft, cone, label);
  });
  return group;
}
