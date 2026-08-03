/**
 * explorer.ts — the interactive Wythoff construction explorer.
 *
 * A three.js scene showing a Schwarz triangle kaleidoscope on the sphere.
 * The user drags a generator point inside the fundamental triangle; its
 * orbit under the reflection group is computed live, hulled, and rendered
 * as a polyhedron. The seven special positions snap to the uniform solids.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import {
  schwarzTriangle,
  foldIntoDomain,
  orbit,
  generateGroup,
  wythoffPositions,
  type SchwarzTriangle,
  type WythoffPosition,
} from '../lib/wythoff';
import { geometryToSTL, downloadText } from '../lib/stl';
import { templatesSVG, templatesDXF, type TemplateOptions } from '../lib/mirrors';

/* ------------------------------------------------------------------ */
/* colors                                                              */
/* ------------------------------------------------------------------ */

const FACE_COLORS: Record<number, string> = {
  3: '#f472b6', // triangles — pink
  4: '#fbbf24', // squares — amber
  5: '#60a5fa', // pentagons — blue
  6: '#34d399', // hexagons — green
  8: '#a78bfa', // octagons — violet
  10: '#2dd4bf', // decagons — teal
  12: '#fb923c', // 12-gons — orange
};
const FACE_COLOR_DEFAULT = '#94a3b8';
const MIRROR_COLORS = ['#ff5c7a', '#ffd166', '#4fc3f7'];

/* ------------------------------------------------------------------ */
/* face grouping: merge the hull's triangles into planar polygons      */
/* ------------------------------------------------------------------ */

interface FaceGroup {
  triIndices: number[]; // starting vertex index of each triangle (i, i+1, i+2)
  ngon: number;
}

function groupCoplanarFaces(geom: THREE.BufferGeometry): FaceGroup[] {
  const pos = geom.getAttribute('position') as THREE.BufferAttribute;
  const groups: { n: THREE.Vector3; d: number; tris: number[] }[] = [];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();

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

  // count distinct vertices per planar group → the polygon's n-gon count
  return groups.map((g) => {
    const uniq: THREE.Vector3[] = [];
    const v = new THREE.Vector3();
    for (const t of g.tris) {
      for (let k = 0; k < 3; k++) {
        v.fromBufferAttribute(pos, t + k);
        if (!uniq.some((u) => u.distanceToSquared(v) < 1e-8)) uniq.push(v.clone());
      }
    }
    return { triIndices: g.tris, ngon: uniq.length };
  });
}

/* ------------------------------------------------------------------ */
/* spherical triangle patch (for drawing the tiling)                   */
/* ------------------------------------------------------------------ */

function sphericalPatch(A: THREE.Vector3, B: THREE.Vector3, C: THREE.Vector3, subdiv = 6, radius = 1): Float32Array {
  // subdivide the flat triangle in barycentric coordinates, push to sphere
  const verts: number[] = [];
  const point = (u: number, v: number) => {
    const w = 1 - u - v;
    return new THREE.Vector3()
      .addScaledVector(A, w)
      .addScaledVector(B, u)
      .addScaledVector(C, v)
      .normalize()
      .multiplyScalar(radius);
  };
  const rows: THREE.Vector3[][] = [];
  for (let i = 0; i <= subdiv; i++) {
    const row: THREE.Vector3[] = [];
    for (let j = 0; j <= i; j++) {
      row.push(point((i - j) / subdiv, j / subdiv));
    }
    rows.push(row);
  }
  for (let i = 0; i < subdiv; i++) {
    for (let j = 0; j <= i; j++) {
      const p1 = rows[i]![j]!;
      const p2 = rows[i + 1]![j]!;
      const p3 = rows[i + 1]![j + 1]!;
      verts.push(p1.x, p1.y, p1.z, p2.x, p2.y, p2.z, p3.x, p3.y, p3.z);
      if (j < i) {
        const p4 = rows[i]![j + 1]!;
        verts.push(p1.x, p1.y, p1.z, p3.x, p3.y, p3.z, p4.x, p4.y, p4.z);
      }
    }
  }
  return new Float32Array(verts);
}

/* ------------------------------------------------------------------ */
/* the explorer app                                                    */
/* ------------------------------------------------------------------ */

interface Toggles {
  faces: boolean;
  edges: boolean;
  vertices: boolean;
  mirrors: boolean;
  tiling: boolean;
  sphere: boolean;
  panels: boolean;
}

type ViewMode = 'solid' | 'scope';

export function mountExplorer(root: HTMLElement): void {
  const canvasWrap = root.querySelector<HTMLElement>('.explorer-canvas')!;
  const $ = <T extends HTMLElement>(sel: string) => root.querySelector<T>(sel)!;

  /* --- scene ------------------------------------------------------ */
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  canvasWrap.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 100);
  camera.position.set(1.9, 1.3, 2.3);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 1.4;
  controls.maxDistance = 8;

  scene.add(new THREE.AmbientLight(0xffffff, 0.55));
  const key = new THREE.DirectionalLight(0xffffff, 1.6);
  key.position.set(3, 4, 2);
  scene.add(key);
  const fill = new THREE.DirectionalLight(0x8899ff, 0.5);
  fill.position.set(-3, -2, -4);
  scene.add(fill);

  /* --- state ------------------------------------------------------ */
  let tri: SchwarzTriangle = schwarzTriangle(2, 3, 5);
  let positions: WythoffPosition[] = wythoffPositions(tri);
  let gen: THREE.Vector3 = positions.find((p) => p.id === 'I')!.point.clone();
  const toggles: Toggles = { faces: true, edges: true, vertices: true, mirrors: true, tiling: false, sphere: false, panels: false };
  let viewMode: ViewMode = 'solid';
  let capStyle: TemplateOptions['capStyle'] = 'sphere';

  /* --- persistent objects ------------------------------------------ */
  const polyGroup = new THREE.Group(); // faces + edges + vertices
  const kaleidoGroup = new THREE.Group(); // mirrors, tiling, sphere, generator
  scene.add(polyGroup, kaleidoGroup);

  const genHandle = new THREE.Mesh(
    new THREE.SphereGeometry(0.035, 24, 16),
    new THREE.MeshBasicMaterial({ color: 0xffffff }),
  );
  const genHalo = new THREE.Mesh(
    new THREE.SphereGeometry(0.06, 24, 16),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.25, depthWrite: false }),
  );
  genHandle.renderOrder = 10;
  genHalo.renderOrder = 10;

  const sphereMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.985, 64, 32),
    new THREE.MeshStandardMaterial({
      color: 0x334155,
      transparent: true,
      opacity: 0.18,
      roughness: 0.9,
      depthWrite: false,
    }),
  );
  sphereMesh.renderOrder = 4;

  /* --- rebuild: symmetry-level objects (mirrors, tiling, snaps) ----- */
  function rebuildKaleidoscope(): void {
    kaleidoGroup.clear();

    // mirror great circles
    if (toggles.mirrors) {
      tri.mirrors.forEach((n, i) => {
        const u = new THREE.Vector3(1, 0, 0);
        if (Math.abs(n.dot(u)) > 0.9) u.set(0, 1, 0);
        const e1 = new THREE.Vector3().crossVectors(n, u).normalize();
        const e2 = new THREE.Vector3().crossVectors(n, e1).normalize();
        const pts: THREE.Vector3[] = [];
        for (let k = 0; k <= 128; k++) {
          const t = (k / 128) * Math.PI * 2;
          pts.push(new THREE.Vector3().addScaledVector(e1, Math.cos(t)).addScaledVector(e2, Math.sin(t)));
        }
        const geo = new THREE.BufferGeometry().setFromPoints(pts);
        const line = new THREE.Line(
          geo,
          new THREE.LineBasicMaterial({ color: MIRROR_COLORS[i], transparent: true, opacity: 0.85 }),
        );
        line.renderOrder = 6;
        kaleidoGroup.add(line);
      });

      // fundamental domain, highlighted
      const patch = sphericalPatch(tri.verts[0], tri.verts[1], tri.verts[2], 8, 1.002);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(patch, 3));
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(
        geo,
        new THREE.MeshBasicMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0.16,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      mesh.renderOrder = 5;
      kaleidoGroup.add(mesh);
    }

    // the physical mirror panels: wedges in each mirror plane from the
    // sphere's center out to the triangle side, cut spherical or straight
    if (toggles.panels) {
      const panelMat = new THREE.MeshPhysicalMaterial({
        color: 0xbdd3f0,
        metalness: 0.85,
        roughness: 0.18,
        transparent: true,
        opacity: 0.42,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      for (let i = 0; i < 3; i++) {
        const vj = tri.verts[(i + 1) % 3]!;
        const vk = tri.verts[(i + 2) % 3]!;
        const verts: number[] = [];
        if (capStyle === 'straight') {
          verts.push(0, 0, 0, vj.x, vj.y, vj.z, vk.x, vk.y, vk.z);
        } else {
          // fan of slerped arc segments so the outer edge follows the sphere
          const SEG = 24;
          const omega = Math.acos(THREE.MathUtils.clamp(vj.dot(vk), -1, 1));
          const so = Math.sin(omega);
          const arcPt = (t: number) =>
            new THREE.Vector3()
              .addScaledVector(vj, Math.sin((1 - t) * omega) / so)
              .addScaledVector(vk, Math.sin(t * omega) / so);
          for (let s = 0; s < SEG; s++) {
            const p1 = arcPt(s / SEG);
            const p2 = arcPt((s + 1) / SEG);
            verts.push(0, 0, 0, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
          }
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(verts), 3));
        geo.computeVertexNormals();
        const mesh = new THREE.Mesh(geo, panelMat);
        mesh.renderOrder = 3;
        kaleidoGroup.add(mesh);

        // bright rim along the panel's outer edge
        const rimPts: THREE.Vector3[] = [];
        const omega = Math.acos(THREE.MathUtils.clamp(vj.dot(vk), -1, 1));
        const so = Math.sin(omega);
        const SEGR = capStyle === 'straight' ? 1 : 24;
        for (let s = 0; s <= SEGR; s++) {
          const t = s / SEGR;
          rimPts.push(
            capStyle === 'straight'
              ? new THREE.Vector3().lerpVectors(vj, vk, t)
              : new THREE.Vector3()
                  .addScaledVector(vj, Math.sin((1 - t) * omega) / so)
                  .addScaledVector(vk, Math.sin(t * omega) / so),
          );
        }
        const rim = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(rimPts),
          new THREE.LineBasicMaterial({ color: MIRROR_COLORS[i], transparent: true, opacity: 0.9 }),
        );
        rim.renderOrder = 6;
        kaleidoGroup.add(rim);
        // seam edges from the center to each corner
        for (const v of [vj, vk]) {
          const seam = new THREE.Line(
            new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), v.clone()]),
            new THREE.LineBasicMaterial({ color: 0xe5e9f4, transparent: true, opacity: 0.45 }),
          );
          seam.renderOrder = 6;
          kaleidoGroup.add(seam);
        }
      }
    }

    // full tiling of the sphere by triangle images, checkerboard by parity
    if (toggles.tiling) {
      const group = generateGroup(tri);
      const base = sphericalPatch(tri.verts[0], tri.verts[1], tri.verts[2], 6, 1.0);
      const all = new Float32Array(base.length * group.length);
      const colors = new Float32Array(base.length * group.length);
      const cEven = new THREE.Color('#38bdf8');
      const cOdd = new THREE.Color('#0f172a');
      const v = new THREE.Vector3();
      group.forEach((g, gi) => {
        const col = g.parity === 1 ? cEven : cOdd;
        for (let i = 0; i < base.length; i += 3) {
          v.set(base[i]!, base[i + 1]!, base[i + 2]!).applyMatrix3(g.matrix);
          const o = gi * base.length + i;
          all[o] = v.x;
          all[o + 1] = v.y;
          all[o + 2] = v.z;
          colors[o] = col.r;
          colors[o + 1] = col.g;
          colors[o + 2] = col.b;
        }
      });
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(all, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      const mesh = new THREE.Mesh(
        geo,
        new THREE.MeshBasicMaterial({
          vertexColors: true,
          transparent: true,
          opacity: 0.35,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      mesh.renderOrder = 5;
      kaleidoGroup.add(mesh);
    }

    if (toggles.sphere) kaleidoGroup.add(sphereMesh);
    kaleidoGroup.add(genHandle, genHalo);
  }

  /* --- rebuild: the polyhedron itself ------------------------------- */
  let currentHull: THREE.BufferGeometry | null = null;

  // object-cell shards: fixed offsets around the generator, so dragging the
  // generator "stirs" the cell in kaleidoscope view
  const SHARD_DEFS = [
    { off: new THREE.Vector3(0, 0, 0), size: 0.05, color: '#f472b6', geo: 'icosa' },
    { off: new THREE.Vector3(0.09, 0.03, -0.02), size: 0.035, color: '#fbbf24', geo: 'box' },
    { off: new THREE.Vector3(-0.05, 0.09, 0.03), size: 0.04, color: '#34d399', geo: 'octa' },
    { off: new THREE.Vector3(0.02, -0.08, 0.06), size: 0.03, color: '#60a5fa', geo: 'icosa' },
    { off: new THREE.Vector3(-0.09, -0.03, -0.05), size: 0.026, color: '#a78bfa', geo: 'box' },
  ] as const;

  function shardGeometry(kind: string, size: number): THREE.BufferGeometry {
    if (kind === 'box') return new THREE.BoxGeometry(size * 1.5, size * 1.1, size * 1.3);
    if (kind === 'octa') return new THREE.OctahedronGeometry(size);
    return new THREE.IcosahedronGeometry(size);
  }

  function rebuildScopeView(): void {
    const group = generateGroup(tri);
    for (const def of SHARD_DEFS) {
      // park the shard near the generator, folded back into the mirror cell
      const p = foldIntoDomain(gen.clone().add(def.off), tri);
      const inst = new THREE.InstancedMesh(
        shardGeometry(def.geo, def.size),
        new THREE.MeshStandardMaterial({ color: def.color, roughness: 0.35, metalness: 0.1 }),
        group.length,
      );
      const m4 = new THREE.Matrix4();
      const v = new THREE.Vector3();
      group.forEach((g, i) => {
        v.copy(p).applyMatrix3(g.matrix);
        m4.makeTranslation(v.x, v.y, v.z);
        inst.setMatrixAt(i, m4);
      });
      polyGroup.add(inst);
    }
    $('#info-counts').textContent =
      `${SHARD_DEFS.length} shards × ${group.length} mirror images — what your eye sees looking into the scope`;
    updateNameReadout();
  }

  function rebuildPolyhedron(): void {
    polyGroup.clear();
    currentHull = null;

    genHandle.position.copy(gen);
    genHalo.position.copy(gen);

    if (viewMode === 'scope') {
      rebuildScopeView();
      return;
    }

    const pts = orbit(gen, tri);

    // degenerate cases (dihedral corner/edge positions): flat or collinear
    const degenerate = isDegenerateSet(pts);

    if (toggles.vertices) {
      const inst = new THREE.InstancedMesh(
        new THREE.SphereGeometry(0.022, 12, 8),
        new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 }),
        pts.length,
      );
      const m = new THREE.Matrix4();
      pts.forEach((p, i) => inst.setMatrixAt(i, m.makeTranslation(p.x, p.y, p.z)));
      polyGroup.add(inst);
    }

    let faceSummary = '—';
    if (!degenerate && pts.length >= 4) {
      try {
        const hull = new ConvexGeometry(pts);
        currentHull = hull;

        if (toggles.faces) {
          const groups = groupCoplanarFaces(hull);
          const pos = hull.getAttribute('position') as THREE.BufferAttribute;
          const colorAttr = new Float32Array(pos.count * 3);
          const counts = new Map<number, number>();
          for (const g of groups) {
            counts.set(g.ngon, (counts.get(g.ngon) ?? 0) + 1);
            const col = new THREE.Color(FACE_COLORS[g.ngon] ?? FACE_COLOR_DEFAULT);
            for (const t of g.triIndices) {
              for (let k = 0; k < 3; k++) {
                colorAttr[(t + k) * 3] = col.r;
                colorAttr[(t + k) * 3 + 1] = col.g;
                colorAttr[(t + k) * 3 + 2] = col.b;
              }
            }
          }
          const geo = hull.clone();
          geo.setAttribute('color', new THREE.BufferAttribute(colorAttr, 3));
          geo.computeVertexNormals();
          const mesh = new THREE.Mesh(
            geo,
            new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.05, flatShading: true }),
          );
          polyGroup.add(mesh);

          const F = groups.length;
          const V = pts.length;
          const E = V + F - 2; // Euler, convex
          faceSummary =
            `V ${V} · E ${E} · F ${F}  (` +
            [...counts.entries()]
              .sort((x, y) => x[0] - y[0])
              .map(([n, c]) => `${c}×${n}-gon`)
              .join(', ') +
            ')';
        }

        if (toggles.edges) {
          const edges = new THREE.EdgesGeometry(hull, 5);
          const lines = new THREE.LineSegments(
            edges,
            new THREE.LineBasicMaterial({ color: 0x0b0e17, transparent: true, opacity: 0.9 }),
          );
          polyGroup.add(lines);
        }
      } catch {
        faceSummary = 'hull failed (degenerate configuration)';
      }
    } else {
      faceSummary = `${pts.length} points — degenerate (flat) figure; try another position`;
    }

    $('#info-counts').textContent = faceSummary;
    updateNameReadout();
  }

  function isDegenerateSet(pts: THREE.Vector3[]): boolean {
    if (pts.length < 4) return true;
    // find a plane from the first 3 well-spread points, test the rest
    const n = new THREE.Vector3()
      .subVectors(pts[1]!, pts[0]!)
      .cross(new THREE.Vector3().subVectors(pts[2]!, pts[0]!));
    if (n.lengthSq() < 1e-12) return true;
    n.normalize();
    const d = n.dot(pts[0]!);
    return pts.every((p) => Math.abs(n.dot(p) - d) < 1e-6);
  }

  /* --- naming ------------------------------------------------------- */
  function nearestPosition(): { pos: WythoffPosition; dist: number } {
    let best = positions[0]!;
    let bd = Infinity;
    for (const p of positions) {
      const d = p.point.distanceTo(gen);
      if (d < bd) {
        bd = d;
        best = p;
      }
    }
    return { pos: best, dist: bd };
  }

  function updateNameReadout(): void {
    const { pos, dist } = nearestPosition();
    if (dist < 0.02) {
      $('#info-name').textContent = pos.name;
      $('#info-symbol').textContent = `Wythoff symbol: ${pos.symbol}`;
    } else {
      $('#info-name').textContent = 'Custom generator point';
      $('#info-symbol').textContent = `nearest special form: ${pos.name}`;
    }
    // highlight active snap button
    root.querySelectorAll<HTMLButtonElement>('.pos-btn').forEach((b) => {
      b.classList.toggle('active', dist < 0.02 && b.dataset['pos'] === pos.id);
    });
  }

  /* --- UI wiring ----------------------------------------------------- */
  function setTriangle(p: number, q: number, r: number): void {
    tri = schwarzTriangle(p, q, r);
    positions = wythoffPositions(tri);
    gen = foldIntoDomain(gen, tri);
    buildPositionButtons();
    rebuildKaleidoscope();
    rebuildPolyhedron();
  }

  function buildPositionButtons(): void {
    const holder = $('#positions');
    holder.innerHTML = '';
    for (const p of positions) {
      const btn = document.createElement('button');
      btn.className = 'pos-btn';
      btn.dataset['pos'] = p.id;
      btn.innerHTML = `<span class="pos-symbol">${p.symbol}</span><span class="pos-name">${p.name}</span>`;
      if (p.degenerate) btn.classList.add('degenerate');
      btn.addEventListener('click', () => {
        gen = p.point.clone();
        rebuildPolyhedron();
      });
      holder.appendChild(btn);
    }
  }

  const groupSelect = $('#group-select') as unknown as HTMLSelectElement;
  const nWrap = $('#n-wrap');
  const nInput = $('#n-input') as unknown as HTMLInputElement;

  function applyGroupChoice(): void {
    const val = groupSelect.value;
    nWrap.style.display = val === '2,2,n' ? '' : 'none';
    if (val === '2,2,n') {
      const n = Math.max(3, Math.min(24, Number(nInput.value) || 6));
      setTriangle(2, 2, n);
    } else {
      const [p, q, r] = val.split(',').map(Number) as [number, number, number];
      setTriangle(p, q, r);
    }
  }
  groupSelect.addEventListener('change', applyGroupChoice);
  nInput.addEventListener('change', applyGroupChoice);

  for (const key of Object.keys(toggles) as (keyof Toggles)[]) {
    const box = root.querySelector<HTMLInputElement>(`#toggle-${key}`);
    if (!box) continue;
    box.checked = toggles[key];
    box.addEventListener('change', () => {
      toggles[key] = box.checked;
      rebuildKaleidoscope();
      rebuildPolyhedron();
    });
  }

  /* --- view mode + exports ------------------------------------------- */
  const modeSelect = $('#mode-select') as unknown as HTMLSelectElement;
  modeSelect.addEventListener('change', () => {
    viewMode = modeSelect.value as ViewMode;
    if (viewMode === 'scope' && !toggles.panels) {
      // looking "into the scope" only makes sense with the mirrors present
      toggles.panels = true;
      const box = root.querySelector<HTMLInputElement>('#toggle-panels');
      if (box) box.checked = true;
      rebuildKaleidoscope();
    }
    rebuildPolyhedron();
  });

  const capSelect = $('#cap-select') as unknown as HTMLSelectElement;
  capSelect.addEventListener('change', () => {
    capStyle = capSelect.value as TemplateOptions['capStyle'];
    rebuildKaleidoscope();
  });

  function templateOptions(): TemplateOptions {
    const len = Number((root.querySelector<HTMLInputElement>('#mirror-len') as HTMLInputElement).value) || 150;
    const tip = Number((root.querySelector<HTMLInputElement>('#tip-cut') as HTMLInputElement).value) || 0;
    return { mirrorLength: len, tipCut: tip, capStyle };
  }

  const slugName = (): string => {
    const { pos, dist } = nearestPosition();
    return dist < 0.02
      ? pos.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')
      : `schwarz-${tri.p}-${tri.q}-${tri.r}`;
  };

  $('#svg-btn').addEventListener('click', () => {
    downloadText(templatesSVG(tri, templateOptions()), `mirrors-${tri.p}-${tri.q}-${tri.r}.svg`);
  });
  $('#dxf-btn').addEventListener('click', () => {
    downloadText(templatesDXF(tri, templateOptions()), `mirrors-${tri.p}-${tri.q}-${tri.r}.dxf`);
  });
  $('#stl-btn').addEventListener('click', () => {
    if (!currentHull) return;
    downloadText(geometryToSTL(currentHull, slugName()), `${slugName()}.stl`);
  });

  /* --- dragging the generator ---------------------------------------- */
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const unitSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 1);
  let dragging = false;

  function pointerToSphere(ev: PointerEvent): THREE.Vector3 | null {
    const rect = renderer.domElement.getBoundingClientRect();
    ndc.set(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const hit = new THREE.Vector3();
    return raycaster.ray.intersectSphere(unitSphere, hit) ? hit : null;
  }

  renderer.domElement.addEventListener('pointerdown', (ev) => {
    const hit = pointerToSphere(ev);
    if (hit && foldIntoDomain(hit, tri).distanceTo(gen) < 0.35) {
      // only grab when the press lands near the generator's fold-image
      const rect = renderer.domElement.getBoundingClientRect();
      ndc.set(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(ndc, camera);
      const hits = raycaster.intersectObject(genHalo);
      if (hits.length > 0 || foldIntoDomain(hit, tri).distanceTo(gen) < 0.12) {
        dragging = true;
        controls.enabled = false;
        renderer.domElement.setPointerCapture(ev.pointerId);
      }
    }
  });

  renderer.domElement.addEventListener('pointermove', (ev) => {
    if (!dragging) return;
    const hit = pointerToSphere(ev);
    if (!hit) return;
    gen = foldIntoDomain(hit, tri);
    rebuildPolyhedron();
  });

  renderer.domElement.addEventListener('pointerup', (ev) => {
    if (!dragging) return;
    dragging = false;
    controls.enabled = true;
    renderer.domElement.releasePointerCapture(ev.pointerId);
    // gentle snap to a special position when released nearby
    const { pos, dist } = nearestPosition();
    if (dist < 0.05) {
      gen = pos.point.clone();
      rebuildPolyhedron();
    }
  });

  /* --- resize & loop -------------------------------------------------- */
  function resize(): void {
    const w = canvasWrap.clientWidth;
    const h = canvasWrap.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(canvasWrap);
  resize();

  renderer.setAnimationLoop(() => {
    controls.update();
    renderer.render(scene, camera);
  });

  /* --- go ------------------------------------------------------------- */
  buildPositionButtons();
  rebuildKaleidoscope();
  rebuildPolyhedron();
}
