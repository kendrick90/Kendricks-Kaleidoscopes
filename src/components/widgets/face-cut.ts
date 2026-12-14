/**
 * face-cut.ts — "how much of a face does the cell hold?" widget.
 *
 * Shows a Platonic solid with the seam lines of a chosen set of mirrors drawn
 * on its surface, and highlights one cell: the region a physical three-mirror
 * kaleidoscope would actually contain. The point of the lesson is that the
 * same solid can come from different mirror sets — the full Möbius cell, a
 * smaller reflection subgroup (e.g. a cube in the tetrahedral cell, an
 * octahedron in three mutually perpendicular mirrors), or a "whole-face cone"
 * whose walls run along the solid's edges.
 *
 * Everything is computed, not tabulated: the solid's mirrors are found by
 * testing which perpendicular-bisector planes of vertex pairs map the vertex
 * set to itself; a cell is the chamber { x : sign(n·x) = sign(n·g) } around a
 * generic point g; face pieces come from clipping faces by those half-spaces.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

type V = THREE.Vector3;
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const PHI = (1 + Math.sqrt(5)) / 2;

/* ---------------- solids ---------------- */

function cyclic(x: number, y: number, z: number): V[] {
  return [v(x, y, z), v(z, x, y), v(y, z, x)];
}
function signs(pts: V[]): V[] {
  const out: V[] = [];
  for (const p of pts) {
    for (const sx of p.x ? [1, -1] : [1])
      for (const sy of p.y ? [1, -1] : [1])
        for (const sz of p.z ? [1, -1] : [1]) out.push(v(p.x * sx, p.y * sy, p.z * sz));
  }
  return out;
}

const SOLID_VERTS: Record<string, () => V[]> = {
  tetrahedron: () => [v(1, 1, 1), v(1, -1, -1), v(-1, 1, -1), v(-1, -1, 1)],
  cube: () => signs([v(1, 1, 1)]),
  octahedron: () => signs(cyclic(1, 0, 0)),
  icosahedron: () => signs(cyclic(0, 1, PHI)),
  dodecahedron: () => [...signs([v(1, 1, 1)]), ...signs(cyclic(0, 1 / PHI, PHI))],
};

interface Solid {
  verts: V[];
  faces: V[][]; // ordered polygons
  faceDeg: number; // faces meeting at a vertex
  mirrors: V[]; // unit normals of all mirror planes, one per plane
}

function buildSolid(name: string): Solid {
  const verts = SOLID_VERTS[name]().map((p) => p.normalize());
  const n = verts.length;
  const EPS = 1e-6;

  // faces: planes through vertex triples with all vertices on one side
  const faces: V[][] = [];
  const seen: V[] = [];
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++)
      for (let k = j + 1; k < n; k++) {
        const nrm = new THREE.Vector3().subVectors(verts[j], verts[i]).cross(new THREE.Vector3().subVectors(verts[k], verts[i]));
        if (nrm.lengthSq() < EPS) continue;
        nrm.normalize();
        const d = nrm.dot(verts[i]);
        if (d < 0) {
          nrm.negate();
        }
        const dd = Math.abs(d);
        if (verts.some((p) => p.dot(nrm) > dd + EPS)) continue;
        if (seen.some((s) => s.distanceToSquared(nrm) < EPS)) continue;
        seen.push(nrm);
        const on = verts.filter((p) => Math.abs(p.dot(nrm) - dd) < EPS);
        const c = on.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(on.length);
        const e1 = new THREE.Vector3().subVectors(on[0], c).normalize();
        const e2 = new THREE.Vector3().crossVectors(nrm, e1);
        on.sort((a, b) => {
          const pa = new THREE.Vector3().subVectors(a, c);
          const pb = new THREE.Vector3().subVectors(b, c);
          return Math.atan2(pa.dot(e2), pa.dot(e1)) - Math.atan2(pb.dot(e2), pb.dot(e1));
        });
        faces.push(on);
      }

  // mirrors: perpendicular bisectors of vertex pairs that preserve the vertex set
  const mirrors: V[] = [];
  const isVertex = (p: V) => verts.some((q) => q.distanceToSquared(p) < 1e-6);
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      const nrm = new THREE.Vector3().subVectors(verts[i], verts[j]).normalize();
      if (mirrors.some((m) => Math.abs(Math.abs(m.dot(nrm)) - 1) < 1e-9)) continue;
      const ok = verts.every((p) => isVertex(p.clone().addScaledVector(nrm, -2 * p.dot(nrm))));
      if (ok) mirrors.push(nrm);
    }

  const faceDeg = faces.filter((f) => f.some((p) => p.distanceToSquared(verts[0]) < 1e-9)).length;
  return { verts, faces, faceDeg, mirrors };
}

/* ---------------- mirror-set options ---------------- */

type Kind = 'full' | 'sub' | 'face';
interface MirrorSet {
  key: string;
  label: string;
  kind: Kind;
  filter?: (n: V) => boolean;
  order?: number; // number of images an arbitrary object gets
}

const axisAligned = (n: V) => [n.x, n.y, n.z].filter((c) => Math.abs(c) > 1e-9).length === 1;
const diagonal = (n: V) => [n.x, n.y, n.z].filter((c) => Math.abs(c) > 1e-9).length === 2 && Math.abs(Math.abs(n.x) + Math.abs(n.y) + Math.abs(n.z) - Math.SQRT2) < 1e-9;

const SETS: Record<string, MirrorSet[]> = {
  tetrahedron: [
    { key: 'full', label: '(2 3 3): all 6 mirrors', kind: 'full', order: 24 },
    { key: 'face', label: 'Whole-face cone: 3 mirrors on the edges', kind: 'face' },
  ],
  cube: [
    { key: 'full', label: '(2 3 4): all 9 mirrors', kind: 'full', order: 48 },
    { key: '233', label: '(2 3 3): the 6 diagonal mirrors', kind: 'sub', filter: diagonal, order: 24 },
    { key: '222', label: '(2 2 2): 3 perpendicular mirrors', kind: 'sub', filter: axisAligned, order: 8 },
    { key: 'face', label: 'Whole-face cone: 4 mirrors on the edges', kind: 'face' },
  ],
  octahedron: [
    { key: 'full', label: '(2 3 4): all 9 mirrors', kind: 'full', order: 48 },
    { key: '233', label: '(2 3 3): the 6 diagonal mirrors', kind: 'sub', filter: diagonal, order: 24 },
    { key: '222', label: '(2 2 2): 3 perpendicular mirrors (a room corner)', kind: 'sub', filter: axisAligned, order: 8 },
  ],
  icosahedron: [
    { key: 'full', label: '(2 3 5): all 15 mirrors', kind: 'full', order: 120 },
    { key: '222', label: '(2 2 2): 3 perpendicular mirrors', kind: 'sub', filter: axisAligned, order: 8 },
    { key: 'face', label: 'Whole-face cone: 3 mirrors on the edges', kind: 'face' },
  ],
  dodecahedron: [
    { key: 'full', label: '(2 3 5): all 15 mirrors', kind: 'full', order: 120 },
    { key: '222', label: '(2 2 2): 3 perpendicular mirrors', kind: 'sub', filter: axisAligned, order: 8 },
    { key: 'face', label: 'Whole-face cone: 5 mirrors on the edges', kind: 'face' },
  ],
};

/* ---------------- geometry helpers ---------------- */

function clip(poly: V[], n: V): V[] {
  // keep the part with n·x >= 0
  const out: V[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const da = a.dot(n);
    const db = b.dot(n);
    if (da >= -1e-12) out.push(a);
    if ((da > 1e-12 && db < -1e-12) || (da < -1e-12 && db > 1e-12)) {
      const t = da / (da - db);
      out.push(a.clone().lerp(b, t));
    }
  }
  return out;
}

function area(poly: V[]): number {
  const s = new THREE.Vector3();
  for (let i = 0; i < poly.length; i++) s.add(new THREE.Vector3().crossVectors(poly[i], poly[(i + 1) % poly.length]));
  return s.length() / 2;
}

function niceFraction(x: number): string {
  if (Math.abs(x - 1) < 1e-3) return 'a whole face';
  for (let d = 2; d <= 24; d++) {
    const k = Math.round(x * d);
    if (k > 0 && Math.abs(x * d - k) < 2e-3) return `${k}/${d}`;
  }
  return x.toFixed(3);
}

/** segment where plane n·x = 0 crosses a convex face, or null */
function planeCut(face: V[], n: V): [V, V] | null {
  const pts: V[] = [];
  for (let i = 0; i < face.length; i++) {
    const a = face[i];
    const b = face[(i + 1) % face.length];
    const da = a.dot(n);
    const db = b.dot(n);
    if (Math.abs(da) < 1e-9) pts.push(a.clone());
    else if (da * db < -1e-18 && Math.abs(db) > 1e-9) pts.push(a.clone().lerp(b, da / (da - db)));
  }
  const uniq: V[] = [];
  for (const p of pts) if (!uniq.some((q) => q.distanceToSquared(p) < 1e-10)) uniq.push(p);
  if (uniq.length < 2) return null;
  // a plane through an edge only touches the face along its boundary: skip (edges are drawn separately)
  const mid = uniq[0].clone().add(uniq[1]).multiplyScalar(0.5);
  const c = face.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(face.length);
  const onBoundary = face.some((a, i) => {
    const b = face[(i + 1) % face.length];
    const ab = new THREE.Vector3().subVectors(b, a);
    const am = new THREE.Vector3().subVectors(mid, a);
    return new THREE.Vector3().crossVectors(ab, am).lengthSq() < 1e-12;
  });
  if (onBoundary && mid.distanceTo(c) > 1e-6) return null;
  return [uniq[0], uniq[1]];
}

/* ---------------- widget ---------------- */

const GEN = new THREE.Vector3(0.23, 0.11, 1).normalize(); // a generic point: picks which cell is highlighted

export function mountFaceCut(root: HTMLElement): void {
  if (root.dataset['mounted']) return;
  root.dataset['mounted'] = '1';

  const canvas = root.querySelector('canvas')!;
  const solidSel = root.querySelector<HTMLSelectElement>('.fc-solid')!;
  const setSel = root.querySelector<HTMLSelectElement>('.fc-set')!;
  const readout = root.querySelector<HTMLElement>('.fc-readout')!;
  const note = root.querySelector<HTMLElement>('.fc-note')!;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
  camera.position.copy(GEN.clone().add(v(0.9, 0.7, 0.2)).normalize().multiplyScalar(4.4));
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.enablePan = false;
  controls.autoRotate = true;
  controls.autoRotateSpeed = 0.8;
  canvas.addEventListener('pointerdown', () => (controls.autoRotate = false));

  scene.add(new THREE.AmbientLight(0xffffff, 0.55));
  const key = new THREE.DirectionalLight(0xffffff, 1.6);
  key.position.set(3, 4, 5);
  camera.add(key);
  scene.add(camera);

  const group = new THREE.Group();
  scene.add(group);

  const solids: Record<string, Solid> = {};
  const getSolid = (name: string) => (solids[name] ??= buildSolid(name));

  function fillSetOptions(): void {
    const sets = SETS[solidSel.value];
    setSel.innerHTML = sets.map((s) => `<option value="${s.key}">${s.label}</option>`).join('');
  }

  function polyMesh(polys: V[][], color: number, scale: number, opts: Partial<THREE.MeshStandardMaterialParameters> = {}): THREE.Mesh {
    const pos: number[] = [];
    for (const p of polys) {
      for (let i = 1; i + 1 < p.length; i++) {
        for (const q of [p[0], p[i], p[i + 1]]) pos.push(q.x * scale, q.y * scale, q.z * scale);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    const m = new THREE.MeshStandardMaterial({ color, flatShading: true, side: THREE.DoubleSide, roughness: 0.55, metalness: 0.1, ...opts });
    return new THREE.Mesh(g, m);
  }

  function lines(segs: [V, V][], color: number, scale: number, opacity = 1): THREE.LineSegments {
    const pos: number[] = [];
    for (const [a, b] of segs) pos.push(a.x * scale, a.y * scale, a.z * scale, b.x * scale, b.y * scale, b.z * scale);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    return new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity }));
  }

  function rebuild(): void {
    group.clear();
    const solid = getSolid(solidSel.value);
    const set = SETS[solidSel.value].find((s) => s.key === setSel.value)!;

    const edges: [V, V][] = [];
    for (const f of solid.faces) for (let i = 0; i < f.length; i++) edges.push([f[i], f[(i + 1) % f.length]]);

    let cellPieces: V[][] = [];
    let seamSegs: [V, V][] = [];
    let mirrorsUsed: V[] = [];
    let homeFace: V[] | null = null;

    if (set.kind === 'face') {
      // the cell is the cone over the face containing GEN; seams are the solid's edges
      homeFace = solid.faces.reduce((best, f) => {
        const c = f.reduce((a, p) => a.add(p), new THREE.Vector3()).normalize();
        const cb = best.reduce((a, p) => a.add(p), new THREE.Vector3()).normalize();
        return c.dot(GEN) > cb.dot(GEN) ? f : best;
      });
      cellPieces = [homeFace];
      seamSegs = edges;
    } else {
      mirrorsUsed = set.filter ? solid.mirrors.filter(set.filter) : solid.mirrors;
      for (const f of solid.faces) {
        let poly = f;
        for (const m of mirrorsUsed) {
          poly = clip(poly, GEN.dot(m) >= 0 ? m : m.clone().negate());
          if (poly.length < 3) break;
        }
        if (poly.length >= 3 && area(poly) > 1e-9) cellPieces.push(poly);
        for (const m of mirrorsUsed) {
          const s = planeCut(f, m);
          if (s) seamSegs.push(s);
        }
      }
    }

    group.add(
      polyMesh(solid.faces, 0x3b5b8f, 1, {
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
        transparent: true,
        opacity: 0.92,
      }),
    );
    group.add(polyMesh(cellPieces, 0xf472b6, 1.004, { emissive: 0x5a1638, roughness: 0.4 }));
    group.add(lines(edges, 0x0b1020, 1.002));
    if (seamSegs.length) group.add(lines(seamSegs, 0x8ecdf7, 1.006));

    // readout
    const faceArea = area(solid.faces[0]);
    const fracs = cellPieces.map((p) => niceFraction(area(p) / faceArea));
    const holds =
      fracs.length === 1
        ? fracs[0] === 'a whole face'
          ? 'a <strong>whole face</strong>, uncut'
          : `<strong>${fracs[0]}</strong> of one face`
        : `<strong>${fracs.length} pieces</strong> of different faces (${fracs.join(' + ')})`;

    if (set.kind === 'face') {
      const corner = 360 / solid.faceDeg;
      const even = solid.faceDeg % 2 === 0;
      readout.innerHTML = `${solid.faces[0].length} mirrors along the edges of one face · corners of ${Math.round(corner * 10) / 10}° · the cell holds ${holds}`;
      readout.dataset['state'] = even ? 'good' : 'warn';
      note.innerHTML = even
        ? 'Every corner is 90°, so this is a true kaleidoscope: in fact it is the (2 2 2) room-corner cell. Any object works.'
        : `Each corner is ${Math.round(corner)}°, which gives an <strong>odd</strong> number of copies (${solid.faceDeg}) around every vertex. The solid's shape still closes up, because the face plate is symmetric, but any pattern on it shows seams unless it has the face's own mirror symmetry. Altman's 1997 "virtual polyhedra" patent builds exactly these corner reflectors, with symmetric inserts.`;
    } else {
      readout.innerHTML = `${mirrorsUsed.length} mirror planes · ${set.order} images of any object · the cell holds ${holds}`;
      readout.dataset['state'] = 'good';
      note.innerHTML =
        set.kind === 'full'
          ? 'This is the full Möbius cell: the mirrors do all the work. Put any object in the cell and you see the complete symmetry of the solid. The price is that every face is cut into its smallest pieces.'
          : `Fewer mirrors, bigger pieces. The shape still comes out right, but the mirrors now make only ${set.order} copies instead of ${SETS[solidSel.value][0].order}, so a pattern on the faces has the full symmetry only if the object supplies the missing part itself.`;
    }
  }

  function resize(): void {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  solidSel.addEventListener('change', () => {
    fillSetOptions();
    rebuild();
  });
  setSel.addEventListener('change', rebuild);
  root.querySelectorAll<HTMLButtonElement>('.fc-preset').forEach((btn) =>
    btn.addEventListener('click', () => {
      solidSel.value = btn.dataset['solid']!;
      fillSetOptions();
      setSel.value = btn.dataset['set']!;
      rebuild();
    }),
  );

  fillSetOptions();
  rebuild();
  new ResizeObserver(resize).observe(canvas);
  resize();

  let visible = true;
  new IntersectionObserver((entries) => (visible = entries[0].isIntersecting)).observe(canvas);
  renderer.setAnimationLoop(() => {
    if (!visible) return;
    controls.update();
    renderer.render(scene, camera);
  });
}
