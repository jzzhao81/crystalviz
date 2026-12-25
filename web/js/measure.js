import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';

const LINE_COLOR = 0xffa64d;

function makeLabel(text, pos) {
  const div = document.createElement('div');
  div.className = 'measure-label';
  div.textContent = text;
  const obj = new CSS2DObject(div);
  obj.position.copy(pos);
  return obj;
}

function polyline(points) {
  const geo = new THREE.BufferGeometry().setFromPoints(points);
  return new THREE.Line(geo, new THREE.LineBasicMaterial({ color: LINE_COLOR }));
}

export function makeDistance(pA, pB) {
  const a = new THREE.Vector3().copy(pA);
  const b = new THREE.Vector3().copy(pB);
  const group = new THREE.Group();
  group.add(polyline([a, b]));
  const value = a.distanceTo(b);
  group.add(makeLabel(`${value.toFixed(3)} Å`, a.clone().add(b).multiplyScalar(0.5)));
  return { group, value };
}

export function makeAngle(pA, pB, pC) {
  const a = new THREE.Vector3().copy(pA);
  const b = new THREE.Vector3().copy(pB); // vertex
  const c = new THREE.Vector3().copy(pC);
  const group = new THREE.Group();
  group.add(polyline([a, b, c]));
  const value = THREE.MathUtils.radToDeg(a.clone().sub(b).angleTo(c.clone().sub(b)));
  group.add(makeLabel(`${value.toFixed(2)}°`, b.clone()));
  return { group, value };
}
