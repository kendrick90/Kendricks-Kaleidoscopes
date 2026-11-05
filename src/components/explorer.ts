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
  type GroupElement,
  type SchwarzTriangle,
  type WythoffPosition,
} from '../lib/wythoff';
import {
  allSchwarzTriangles,
  buildUniform,
  generatorPoint,
  markStr,
  wythoffSymbol,
  POSITIONS,
  type StarTriangle,
  type UniformPolyhedron,
} from '../lib/uniform';
import { geometryToSTL, downloadText } from '../lib/stl';
import {
  templatesSVG,
  templatesDXF,
  jointSummary,
  DEFAULT_TEMPLATE_OPTIONS,
  type TemplateOptions,
} from '../lib/mirrors';
import { ScopeScene, cellGeometry, type ScopeObject, type ScopeOptions } from './scope-view';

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
  let group: GroupElement[] = generateGroup(tri);
  /** set when the current triangle is a star (density > 1) triangle */
  let starTri: StarTriangle | null = null;

  // kaleidoscope-mode state
  let scopeScene: ScopeScene | null = null; // null = needs (re)building
  let eyehole = false; // camera at the eyehole, looking into the cell
  let xray = false; // outside view: also draw the virtual images
  let tumble = true; // animate the object cell
  let reflectivity = 0.95; // per-bounce light kept by the mirrors
  let seamStyle: ScopeOptions['seamStyle'] = 'dark';
  let scopeObject: ScopeObject = 'shards';
  let openEndLit = true; // room light coming in past your head
  let scopeTime = 0;
  let lookYaw = 0;
  let lookPitch = 0;
  let eyeFov = 30;
  let savedCam: { pos: THREE.Vector3; target: THREE.Vector3; fov: number } | null = null;

  /** tip cut as a fraction of mirror length — the object cell's radius */
  function tipRatio(): number {
    const len = Number(root.querySelector<HTMLInputElement>('#mirror-len')?.value) || 150;
    const tip = Number(root.querySelector<HTMLInputElement>('#tip-cut')?.value) || 0;
    return THREE.MathUtils.clamp(tip / len, 0.04, 0.7);
  }

  /** radius at which the generator handle lives (the object cell in scope mode) */
  function handleRadius(): number {
    return viewMode === 'scope' ? cellGeometry(tri, tipRatio()).rShard : 1;
  }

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
      const rTip = tipRatio();
      for (let i = 0; i < 3; i++) {
        const vj = tri.verts[(i + 1) % 3]!;
        const vk = tri.verts[(i + 2) % 3]!;
        const verts: number[] = [];
        // strip between the straight tip-cut chord (r = rTip) and the outer
        // end — an arc of the sphere, or a straight chord — same as the
        // exported cutting template
        const SEG = capStyle === 'straight' ? 1 : 24;
        const omega = Math.acos(THREE.MathUtils.clamp(vj.dot(vk), -1, 1));
        const so = Math.sin(omega);
        const outerPt = (t: number) =>
          capStyle === 'straight'
            ? new THREE.Vector3().lerpVectors(vj, vk, t)
            : new THREE.Vector3()
                .addScaledVector(vj, Math.sin((1 - t) * omega) / so)
                .addScaledVector(vk, Math.sin(t * omega) / so);
        const tipPt = (t: number) => new THREE.Vector3().lerpVectors(vj, vk, t).multiplyScalar(rTip);
        for (let s = 0; s < SEG; s++) {
          const o1 = outerPt(s / SEG);
          const o2 = outerPt((s + 1) / SEG);
          const t1 = tipPt(s / SEG);
          const t2 = tipPt((s + 1) / SEG);
          verts.push(t1.x, t1.y, t1.z, o1.x, o1.y, o1.z, o2.x, o2.y, o2.z);
          verts.push(t1.x, t1.y, t1.z, o2.x, o2.y, o2.z, t2.x, t2.y, t2.z);
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(verts), 3));
        geo.computeVertexNormals();
        const mesh = new THREE.Mesh(geo, panelMat);
        mesh.renderOrder = 3;
        kaleidoGroup.add(mesh);

        // bright rim along the panel's outer edge
        const rimPts: THREE.Vector3[] = [];
        for (let s = 0; s <= SEG; s++) rimPts.push(outerPt(s / SEG));
        const rim = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(rimPts),
          new THREE.LineBasicMaterial({ color: MIRROR_COLORS[i], transparent: true, opacity: 0.9 }),
        );
        rim.renderOrder = 6;
        kaleidoGroup.add(rim);
        // seam edges from the tip cut to each corner
        for (const v of [vj, vk]) {
          const seam = new THREE.Line(
            new THREE.BufferGeometry().setFromPoints([v.clone().multiplyScalar(rTip), v.clone()]),
            new THREE.LineBasicMaterial({ color: 0xe5e9f4, transparent: true, opacity: 0.45 }),
          );
          seam.renderOrder = 6;
          kaleidoGroup.add(seam);
        }
      }
    }

    // in scope mode, mark the eyehole and the sight axis down to the apex
    if (viewMode === 'scope') {
      const axis = cellGeometry(tri, tipRatio()).axis;
      const eye = new THREE.Mesh(
        new THREE.TorusGeometry(0.045, 0.009, 8, 32),
        new THREE.MeshBasicMaterial({ color: 0xffffff }),
      );
      eye.position.copy(axis).multiplyScalar(1.02);
      eye.lookAt(0, 0, 0);
      kaleidoGroup.add(eye);
      const sight = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([axis.clone().multiplyScalar(1.02), new THREE.Vector3()]),
        new THREE.LineDashedMaterial({ color: 0xffffff, dashSize: 0.03, gapSize: 0.025, transparent: true, opacity: 0.5 }),
      );
      sight.computeLineDistances();
      kaleidoGroup.add(sight);
    }

    // full tiling of the sphere by triangle images, checkerboard by parity
    if (toggles.tiling) {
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

  /* --- the physical kaleidoscope ------------------------------------- */
  function updateScope(): void {
    if (!scopeScene) return;
    scopeScene.update({
      gen,
      time: scopeTime,
      showImages: eyehole || xray,
      showSeams: eyehole,
      showOpenEnd: eyehole && openEndLit,
    });
  }

  function scopeReadout(): void {
    const mirrored = group.filter((g) => g.parity === -1).length;
    const maxDepth = Math.max(...group.map((g) => g.depth));
    const faintest = Math.round(Math.pow(reflectivity, maxDepth) * 100);
    const poly = scopeObject === 'polyhedron' ? selectedScopePolyhedron() : null;
    const what = poly ? `1/${group.length} of the ${(poly.name ?? 'polyhedron').toLowerCase()}` : 'the object cell';
    const where = poly ? ` ${vertexPlacement(poly)}` : '';
    $('#info-counts').textContent = eyehole || xray
      ? `${group.length} images of the cell — ${mirrored} mirror-reversed. The deepest is ${maxDepth} bounces away and keeps ${faintest}% of its light.${where}`
      : `Outside view: the real mirrors and ${what}.${where} Look into the eyehole to see the rest.`;
  }

  /** circumradius of a polyhedron object, as a fraction of mirror length */
  function objectRadius(): number {
    const v = Number(root.querySelector<HTMLInputElement>('#obj-size')?.value);
    return THREE.MathUtils.clamp((Number.isFinite(v) ? v : 55) / 100, 0.1, 0.95);
  }

  /**
   * Where the solid's vertex lands in the cell: every vertex of a uniform
   * polyhedron with the cell's symmetry folds to one point of the cell, on a
   * corner seam, on a mirror, or inside. A vertex on a corner seam means a
   * spike (or corner) running up that seam into the tube.
   */
  function vertexPlacement(poly: UniformPolyhedron): string {
    const v = foldIntoDomain(poly.vertices[0]!.clone(), tri);
    const marks = [tri.p, tri.q, tri.r];
    const ang = (k: number) => `${Math.round((180 / marks[k]!) * 10) / 10}°`;
    for (let k = 0; k < 3; k++) {
      if (v.dot(tri.verts[k]) > 1 - 1e-7) {
        return `Its vertices lie on the ${ang(k)} corner seam (a ${marks[k]}-fold axis), so each spike runs up that seam, and the ${2 * marks[k]!} reflections around it close the spike.`;
      }
    }
    const on = [0, 1, 2].filter((i) => Math.abs(v.dot(tri.mirrors[i]!)) < 1e-7);
    if (on.length === 1) {
      const i = on[0]!;
      return `Its vertices lie on the mirror between the ${ang((i + 1) % 3)} and ${ang((i + 2) % 3)} corners.`;
    }
    return 'Its vertex sits inside the cell, off every mirror.';
  }

  /* --- polyhedra a real scope can show -------------------------------- */
  // A solid can be rebuilt by a cell's mirrors only if it has that cell's
  // full symmetry group, so each scope offers the uniform polyhedra built
  // from Schwarz triangles of its own family, star ones included.
  const polyCache = new Map<number, UniformPolyhedron[]>();
  function scopePolyhedra(): UniformPolyhedron[] {
    if (starTri) return [];
    const order = group.length;
    const family = order === 24 ? 'tetrahedral' : order === 48 ? 'octahedral' : order === 120 ? 'icosahedral' : null;
    if (!family) return [];
    if (!polyCache.has(order)) {
      const bySig = new Map<string, UniformPolyhedron>();
      for (const t of allSchwarzTriangles().filter((s) => s.family === family)) {
        const g = generateGroup(t);
        for (const id of POSITIONS) {
          const p = buildUniform(t, id, g);
          if (p.valid && !bySig.has(p.signature)) bySig.set(p.signature, p);
        }
      }
      const rank = (p: UniformPolyhedron) => (p.convex ? 2 : p.name ? 0 : 1);
      polyCache.set(
        order,
        [...bySig.values()].sort((a, b) => rank(a) - rank(b) || (a.name ?? a.config).localeCompare(b.name ?? b.config)),
      );
    }
    return polyCache.get(order)!;
  }

  function selectedScopePolyhedron(): UniformPolyhedron | null {
    const list = scopePolyhedra();
    return list.find((p) => p.signature === polySelect.value) ?? list[0] ?? null;
  }

  function refreshPolyOptions(): void {
    const list = scopePolyhedra();
    const prev = polySelect.value;
    polySelect.innerHTML = '';
    for (const p of list) {
      const o = document.createElement('option');
      o.value = p.signature;
      o.textContent = `${p.name ?? 'Unnamed'} — ${p.config}`;
      polySelect.appendChild(o);
    }
    const favorite = list.find((p) => p.name === 'Great stellated dodecahedron') ?? list.find((p) => !p.convex);
    polySelect.value = list.some((p) => p.signature === prev) ? prev : (favorite?.signature ?? '');
    const opt = objectSelect.querySelector<HTMLOptionElement>('option[value="polyhedron"]');
    if (opt) opt.disabled = list.length === 0;
    if (list.length === 0 && scopeObject === 'polyhedron') {
      objectSelect.value = 'shards';
      objectSelect.dispatchEvent(new Event('change'));
    }
  }

  function rebuildPolyhedron(): void {
    const hr = handleRadius();
    genHandle.position.copy(gen).multiplyScalar(hr);
    genHalo.position.copy(gen).multiplyScalar(hr);
    const hs = viewMode === 'scope' ? 0.45 : 1;
    genHandle.scale.setScalar(hs);
    genHalo.scale.setScalar(hs);

    if (viewMode === 'scope') {
      if (!scopeScene) {
        polyGroup.clear();
        currentHull = null;
        scopeScene = new ScopeScene(tri, group, tipRatio(), {
          reflectivity,
          seamStyle,
          object: scopeObject,
          polyhedron: scopeObject === 'polyhedron' ? (selectedScopePolyhedron() ?? undefined) : undefined,
          objectRadius: objectRadius(),
        });
        polyGroup.add(scopeScene.root);
      }
      updateScope();
      scopeReadout();
      updateNameReadout();
      return;
    }

    scopeScene = null;
    polyGroup.clear();
    currentHull = null;

    if (starTri) {
      renderFaces(buildUniform(starTri, 'I', group, gen));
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

  /**
   * Draw a polyhedron from explicit faces (star polygons and faces through the
   * center included) — a convex hull can't. Each face is fanned from its
   * center, so a pentagram draws as a star; star faces are tinted lighter.
   */
  function renderFaces(poly: UniformPolyhedron): void {
    const vs = poly.vertices;
    if (toggles.vertices && vs.length > 0) {
      const inst = new THREE.InstancedMesh(
        new THREE.SphereGeometry(0.022, 12, 8),
        new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 }),
        vs.length,
      );
      const m = new THREE.Matrix4();
      vs.forEach((p, i) => inst.setMatrixAt(i, m.makeTranslation(p.x, p.y, p.z)));
      polyGroup.add(inst);
    }
    if (toggles.faces && poly.faces.length > 0) {
      const pos: number[] = [];
      const col: number[] = [];
      const white = new THREE.Color('#ffffff');
      for (const f of poly.faces) {
        const pts = f.idx.map((i) => vs[i]!);
        const c = pts.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(pts.length);
        const color = new THREE.Color(FACE_COLORS[f.n] ?? FACE_COLOR_DEFAULT);
        if (f.d > 1) color.lerp(white, 0.3);
        for (let i = 0; i < pts.length; i++) {
          const a = pts[i]!;
          const b = pts[(i + 1) % pts.length]!;
          pos.push(c.x, c.y, c.z, a.x, a.y, a.z, b.x, b.y, b.z);
          for (let k = 0; k < 3; k++) col.push(color.r, color.g, color.b);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      polyGroup.add(
        new THREE.Mesh(
          geo,
          new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.05, flatShading: true, side: THREE.DoubleSide }),
        ),
      );
    }
    if (toggles.edges && poly.faces.length > 0) {
      const seen = new Set<string>();
      const ep: number[] = [];
      for (const f of poly.faces) {
        for (let i = 0; i < f.n; i++) {
          const a = f.idx[i]!;
          const b = f.idx[(i + 1) % f.n]!;
          const k = a < b ? `${a},${b}` : `${b},${a}`;
          if (seen.has(k)) continue;
          seen.add(k);
          ep.push(vs[a]!.x, vs[a]!.y, vs[a]!.z, vs[b]!.x, vs[b]!.y, vs[b]!.z);
        }
      }
      const eg = new THREE.BufferGeometry();
      eg.setAttribute('position', new THREE.Float32BufferAttribute(ep, 3));
      polyGroup.add(new THREE.LineSegments(eg, new THREE.LineBasicMaterial({ color: 0x0b0e17, transparent: true, opacity: 0.9 })));
    }
    $('#info-counts').textContent = poly.valid
      ? `V ${poly.V} · E ${poly.E} · F ${poly.F} · vertex ${poly.config || '—'}`
      : `not a polyhedron here: ${poly.reason ?? 'degenerate'}`;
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

  /**
   * Bring a point into the current cell. A true kaleidoscope cell folds
   * (reflections tile the sphere once); a star triangle overlaps its own
   * images, so there we can only clamp into the triangle itself.
   */
  function intoCell(x: THREE.Vector3): THREE.Vector3 {
    if (!starTri) return foldIntoDomain(x, tri);
    const y = x.clone().normalize();
    for (let it = 0; it < 12; it++) {
      for (const n of tri.mirrors) {
        const d = y.dot(n);
        if (d < 0) y.addScaledVector(n, -d).normalize();
      }
    }
    return y;
  }

  function setTriangle(p: number, q: number, r: number): void {
    starTri = null;
    tri = schwarzTriangle(p, q, r);
    positions = wythoffPositions(tri);
    afterTriangleChange();
  }

  function setStarTriangle(t: StarTriangle): void {
    starTri = t;
    tri = t;
    group = generateGroup(tri);
    positions = POSITIONS.map((id) => {
      const point = generatorPoint(t, id) ?? t.verts[0].clone();
      const poly = buildUniform(t, id, group);
      return {
        id,
        symbol: wythoffSymbol(t, id),
        name: poly.valid ? (poly.name ?? `Uniform ${poly.config}`) : 'Degenerate here',
        point,
        degenerate: !poly.valid,
      };
    });
    if (viewMode === 'scope') {
      modeSelect.value = 'solid';
      modeSelect.dispatchEvent(new Event('change'));
    }
    afterTriangleChange();
  }

  function afterTriangleChange(): void {
    if (!starTri) group = generateGroup(tri);
    gen = intoCell(gen);
    // a star triangle can't be a physical mirror cell
    const scopeOpt = modeSelect.querySelector<HTMLOptionElement>('option[value="scope"]');
    if (scopeOpt) scopeOpt.disabled = !!starTri;
    for (const id of ['#svg-btn', '#dxf-btn']) ($(id) as unknown as HTMLButtonElement).disabled = !!starTri;
    $('#star-note').style.display = starTri ? '' : 'none';
    refreshPolyOptions();
    scopeScene = null;
    buildPositionButtons();
    rebuildKaleidoscope();
    rebuildPolyhedron();
    if (eyehole) placeEyeCamera(true);
    updateJointReadout();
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

  // every star Schwarz triangle, as its own option group
  const starTriangles = allSchwarzTriangles().filter((t) => t.density > 1);
  {
    const famOrder = ['tetrahedral', 'octahedral', 'icosahedral'] as const;
    for (const fam of famOrder) {
      const og = document.createElement('optgroup');
      og.label = `Star triangles — ${fam} (math only)`;
      for (const t of starTriangles.filter((s) => s.family === fam)) {
        const o = document.createElement('option');
        o.value = `star:${t.key}`;
        o.textContent = `(${t.marks.map(markStr).join(' ')}) — density ${t.density}`;
        og.appendChild(o);
      }
      groupSelect.appendChild(og);
    }
  }

  function applyGroupChoice(): void {
    const val = groupSelect.value;
    nWrap.style.display = val === '2,2,n' ? '' : 'none';
    if (val.startsWith('star:')) {
      const t = starTriangles.find((s) => `star:${s.key}` === val);
      if (t) setStarTriangle(t);
    } else if (val === '2,2,n') {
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
  const scopeControls = $('#scope-controls');
  const eyeBtn = $('#eye-btn') as unknown as HTMLButtonElement;
  const eyeOverlay = $('#eye-overlay');

  modeSelect.addEventListener('change', () => {
    viewMode = modeSelect.value as ViewMode;
    scopeControls.style.display = viewMode === 'scope' ? '' : 'none';
    if (viewMode === 'scope' && !toggles.panels) {
      // a kaleidoscope needs its mirrors
      toggles.panels = true;
      const box = root.querySelector<HTMLInputElement>('#toggle-panels');
      if (box) box.checked = true;
    }
    if (viewMode !== 'scope' && eyehole) exitEyehole();
    scopeScene = null;
    rebuildKaleidoscope();
    rebuildPolyhedron();
  });

  /* --- the eyehole camera --------------------------------------------- */
  // The eye sits on the cell's axis just past the wide end of the mirrors,
  // looking down at the apex. From inside the cell, every mirror is a window
  // into an image of the cell — so the whole group's worth of copies is what
  // you see. Dragging looks around; scrolling zooms.
  function placeEyeCamera(resetLook = false): void {
    const cell = cellGeometry(tri, tipRatio());
    if (resetLook) {
      lookYaw = 0;
      lookPitch = 0;
      // fit the floating ball (radius ≈ rTip) with a little dark margin
      // fit the floating ball (the tip window, or the solid) with a dark margin
      const ball = scopeObject === 'polyhedron' ? objectRadius() : cell.rTip;
      eyeFov = THREE.MathUtils.clamp(((2 * Math.asin(Math.min(0.95, ball / 0.97))) * 180) / Math.PI * 1.3, 8, 100);
    }
    const eyePos = cell.axis.clone().multiplyScalar(0.97);
    const forward = cell.axis.clone().negate();
    // "up" toward the first corner of the triangle, so the cell sits square
    let up = tri.verts[0].clone().addScaledVector(forward, -tri.verts[0].dot(forward));
    if (up.lengthSq() < 1e-6) up = tri.verts[1].clone().addScaledVector(forward, -tri.verts[1].dot(forward));
    up.normalize();
    const right = new THREE.Vector3().crossVectors(forward, up).normalize();
    const look = forward
      .clone()
      .applyAxisAngle(up, lookYaw)
      .applyAxisAngle(right, lookPitch);
    camera.position.copy(eyePos);
    camera.up.copy(up);
    camera.lookAt(eyePos.clone().add(look));
    camera.fov = eyeFov;
    camera.updateProjectionMatrix();
  }

  function enterEyehole(): void {
    savedCam = { pos: camera.position.clone(), target: controls.target.clone(), fov: camera.fov };
    eyehole = true;
    controls.enabled = false;
    kaleidoGroup.visible = false; // the mirrors themselves are invisible from inside
    eyeOverlay.style.display = '';
    eyeBtn.textContent = '↩ Back to the outside view';
    placeEyeCamera(true);
    updateScope();
    scopeReadout();
  }

  function exitEyehole(): void {
    eyehole = false;
    controls.enabled = true;
    kaleidoGroup.visible = true;
    eyeOverlay.style.display = 'none';
    eyeBtn.textContent = '👁 Look into the eyehole';
    camera.up.set(0, 1, 0);
    if (savedCam) {
      camera.position.copy(savedCam.pos);
      controls.target.copy(savedCam.target);
      camera.fov = savedCam.fov;
      camera.updateProjectionMatrix();
    }
    updateScope();
    scopeReadout();
  }

  eyeBtn.addEventListener('click', () => (eyehole ? exitEyehole() : enterEyehole()));

  const xrayBox = $('#toggle-xray') as unknown as HTMLInputElement;
  xrayBox.addEventListener('change', () => {
    xray = xrayBox.checked;
    updateScope();
    scopeReadout();
  });
  const tumbleBox = $('#toggle-tumble') as unknown as HTMLInputElement;
  tumbleBox.addEventListener('change', () => (tumble = tumbleBox.checked));
  // mirror material: "<reflectivity>:<seam style>", e.g. "0.85:bright"
  const reflSelect = $('#refl-select') as unknown as HTMLSelectElement;
  reflSelect.addEventListener('change', () => {
    const [r, s] = reflSelect.value.split(':');
    reflectivity = Number(r);
    seamStyle = s === 'bright' ? 'bright' : 'dark';
    scopeScene = null;
    rebuildPolyhedron();
  });
  const objectSelect = $('#object-select') as unknown as HTMLSelectElement;
  const polySelect = $('#poly-select') as unknown as HTMLSelectElement;
  const polyWrap = $('#poly-wrap');
  objectSelect.addEventListener('change', () => {
    scopeObject = objectSelect.value as ScopeObject;
    polyWrap.style.display = scopeObject === 'polyhedron' ? '' : 'none';
    scopeScene = null;
    rebuildPolyhedron();
  });
  polySelect.addEventListener('change', () => {
    scopeScene = null;
    rebuildPolyhedron();
  });
  $('#obj-size').addEventListener('input', () => {
    scopeScene = null;
    rebuildPolyhedron();
    if (eyehole) placeEyeCamera(true);
  });
  refreshPolyOptions();
  const openEndBox = $('#toggle-openend') as unknown as HTMLInputElement;
  openEndBox.addEventListener('change', () => {
    openEndLit = openEndBox.checked;
    updateScope();
  });

  // changing the mirror length or tip cut reshapes the cell and the panels
  for (const id of ['#mirror-len', '#tip-cut']) {
    $(id).addEventListener('input', () => {
      scopeScene = null;
      rebuildKaleidoscope();
      rebuildPolyhedron();
      if (eyehole) placeEyeCamera(true);
    });
  }

  const capSelect = $('#cap-select') as unknown as HTMLSelectElement;
  capSelect.addEventListener('change', () => {
    capStyle = capSelect.value as TemplateOptions['capStyle'];
    rebuildKaleidoscope();
    updateJointReadout();
  });

  function numInput(id: string, fallback: number): number {
    const v = Number(root.querySelector<HTMLInputElement>(id)?.value);
    return Number.isFinite(v) ? v : fallback;
  }

  function templateOptions(): TemplateOptions {
    return {
      ...DEFAULT_TEMPLATE_OPTIONS,
      mirrorLength: numInput('#mirror-len', 150) || 150,
      tipCut: Math.max(0, numInput('#tip-cut', 0)),
      capStyle,
      joint: ($('#joint-select') as unknown as HTMLSelectElement).value as TemplateOptions['joint'],
      thickness: Math.max(0, numInput('#sheet-t', 3)),
      clearance: Math.max(0, numInput('#clearance', 0.1)),
    };
  }

  /** seam-by-seam numbers, so the cut is checkable before it's cut */
  function updateJointReadout(): void {
    const opts = templateOptions();
    const el = $('#joint-readout');
    if (starTri) {
      el.textContent = "a star triangle can't be cut as mirrors (see the note above)";
      return;
    }
    if (opts.thickness === 0) {
      el.textContent = 'zero thickness: plain outlines, bevel = half the dihedral';
      return;
    }
    el.innerHTML = jointSummary(tri, opts)
      .map(
        (s) =>
          `seam →${s.toward} ${(Math.round(s.dihedralDeg * 10) / 10).toString()}°: trim/slot ${s.s0.toFixed(2)} mm` +
          (opts.joint === 'plain' ? '' : ` · ${s.tabs} ${opts.joint === 'tabs' ? 'tabs' : 'fingers'}`),
      )
      .join('<br>');
  }
  for (const id of ['#joint-select', '#sheet-t', '#clearance', '#mirror-len', '#tip-cut']) {
    $(id).addEventListener('input', updateJointReadout);
    $(id).addEventListener('change', updateJointReadout);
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
  let lookDrag: { x: number; y: number; yaw: number; pitch: number } | null = null;

  function pointerToSphere(ev: PointerEvent): THREE.Vector3 | null {
    const rect = renderer.domElement.getBoundingClientRect();
    ndc.set(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    unitSphere.radius = handleRadius();
    const hit = new THREE.Vector3();
    return raycaster.ray.intersectSphere(unitSphere, hit) ? hit : null;
  }

  renderer.domElement.addEventListener('pointerdown', (ev) => {
    if (eyehole) {
      lookDrag = { x: ev.clientX, y: ev.clientY, yaw: lookYaw, pitch: lookPitch };
      renderer.domElement.setPointerCapture(ev.pointerId);
      return;
    }
    const hit = pointerToSphere(ev);
    if (hit && intoCell(hit).distanceTo(gen) < 0.35) {
      // only grab when the press lands near the generator's fold-image
      const rect = renderer.domElement.getBoundingClientRect();
      ndc.set(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(ndc, camera);
      const hits = raycaster.intersectObject(genHalo);
      if (hits.length > 0 || intoCell(hit).distanceTo(gen) < 0.12) {
        dragging = true;
        controls.enabled = false;
        renderer.domElement.setPointerCapture(ev.pointerId);
      }
    }
  });

  renderer.domElement.addEventListener('pointermove', (ev) => {
    if (lookDrag) {
      // "grab" the view: content follows the pointer 1:1 at any zoom
      const k = THREE.MathUtils.degToRad(eyeFov) / Math.max(1, renderer.domElement.clientHeight);
      lookYaw = THREE.MathUtils.clamp(lookDrag.yaw + (ev.clientX - lookDrag.x) * k, -0.6, 0.6);
      lookPitch = THREE.MathUtils.clamp(lookDrag.pitch + (ev.clientY - lookDrag.y) * k, -0.6, 0.6);
      placeEyeCamera();
      return;
    }
    if (!dragging) return;
    const hit = pointerToSphere(ev);
    if (!hit) return;
    gen = intoCell(hit);
    rebuildPolyhedron();
  });

  renderer.domElement.addEventListener(
    'wheel',
    (ev) => {
      if (!eyehole) return;
      ev.preventDefault();
      eyeFov = THREE.MathUtils.clamp(eyeFov * Math.exp(ev.deltaY * 0.001), 6, 80);
      placeEyeCamera();
    },
    { passive: false },
  );

  renderer.domElement.addEventListener('pointerup', (ev) => {
    if (lookDrag) {
      lookDrag = null;
      renderer.domElement.releasePointerCapture(ev.pointerId);
      return;
    }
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

  const clock = new THREE.Clock();
  renderer.setAnimationLoop(() => {
    const dt = Math.min(clock.getDelta(), 0.1);
    if (viewMode === 'scope' && tumble && scopeScene) {
      scopeTime += dt;
      updateScope();
    }
    if (!eyehole) controls.update();
    renderer.render(scene, camera);
  });

  /* --- go ------------------------------------------------------------- */
  buildPositionButtons();
  rebuildKaleidoscope();
  rebuildPolyhedron();
  updateJointReadout();

  // deep links from the catalog: ?tri=5/2,3,3&pos=A
  const params = new URLSearchParams(window.location.search);
  const triParam = params.get('tri');
  if (triParam) {
    const t = allSchwarzTriangles().find((s) => s.key === triParam);
    if (t) {
      if (t.density > 1) {
        groupSelect.value = `star:${t.key}`;
        setStarTriangle(t);
      } else {
        groupSelect.value = t.key;
        setTriangle(t.p, t.q, t.r);
      }
      const pos = positions.find((p) => p.id === params.get('pos'));
      if (pos) {
        gen = pos.point.clone();
        rebuildPolyhedron();
      }
    }
  }
}
