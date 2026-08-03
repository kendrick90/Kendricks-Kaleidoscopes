/**
 * hero.ts — small ambient scene for the home page: a slowly tumbling
 * truncated icosidodecahedron generated live by the same Wythoff engine
 * that powers the explorer.
 */
import * as THREE from 'three';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import { schwarzTriangle, orbit, wythoffPositions } from '../lib/wythoff';

const FACE_COLORS: Record<number, string> = {
  4: '#fbbf24',
  6: '#34d399',
  10: '#2dd4bf',
};

export function mountHero(container: HTMLElement): void {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 100);
  camera.position.set(0, 0, 3.4);

  scene.add(new THREE.AmbientLight(0xffffff, 0.5));
  const l1 = new THREE.DirectionalLight(0xffffff, 1.8);
  l1.position.set(3, 4, 2);
  scene.add(l1);
  const l2 = new THREE.DirectionalLight(0x7788ff, 0.6);
  l2.position.set(-3, -2, -4);
  scene.add(l2);

  // build the omnitruncated icosahedral solid from the (2 3 5) kaleidoscope
  const tri = schwarzTriangle(2, 3, 5);
  const inc = wythoffPositions(tri).find((p) => p.id === 'I')!.point;
  const pts = orbit(inc, tri);
  const hull = new ConvexGeometry(pts);

  // color faces by n-gon (same trick as the explorer, condensed)
  const pos = hull.getAttribute('position') as THREE.BufferAttribute;
  const colorAttr = new Float32Array(pos.count * 3);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const groups: { n: THREE.Vector3; d: number; tris: number[] }[] = [];
  for (let i = 0; i < pos.count; i += 3) {
    a.fromBufferAttribute(pos, i);
    b.fromBufferAttribute(pos, i + 1);
    c.fromBufferAttribute(pos, i + 2);
    const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).normalize();
    const d = n.dot(a);
    let g = groups.find((g) => g.n.dot(n) > 1 - 1e-4 && Math.abs(g.d - d) < 1e-4);
    if (!g) {
      g = { n: n.clone(), d, tris: [] };
      groups.push(g);
    }
    g.tris.push(i);
  }
  const v = new THREE.Vector3();
  for (const g of groups) {
    const uniq: THREE.Vector3[] = [];
    for (const t of g.tris) {
      for (let k = 0; k < 3; k++) {
        v.fromBufferAttribute(pos, t + k);
        if (!uniq.some((u) => u.distanceToSquared(v) < 1e-8)) uniq.push(v.clone());
      }
    }
    const col = new THREE.Color(FACE_COLORS[uniq.length] ?? '#94a3b8');
    for (const t of g.tris) {
      for (let k = 0; k < 3; k++) {
        colorAttr[(t + k) * 3] = col.r;
        colorAttr[(t + k) * 3 + 1] = col.g;
        colorAttr[(t + k) * 3 + 2] = col.b;
      }
    }
  }
  hull.setAttribute('color', new THREE.BufferAttribute(colorAttr, 3));
  hull.computeVertexNormals();

  const solid = new THREE.Mesh(
    hull,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.08, flatShading: true }),
  );
  const wires = new THREE.LineSegments(
    new THREE.EdgesGeometry(hull, 5),
    new THREE.LineBasicMaterial({ color: 0x0b0e17, transparent: true, opacity: 0.85 }),
  );
  const group = new THREE.Group();
  group.add(solid, wires);
  scene.add(group);

  function resize(): void {
    const w = container.clientWidth;
    const h = container.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(container);
  resize();

  const clock = new THREE.Clock();
  renderer.setAnimationLoop(() => {
    const dt = clock.getDelta();
    group.rotation.y += dt * 0.25;
    group.rotation.x += dt * 0.07;
    renderer.render(scene, camera);
  });
}
