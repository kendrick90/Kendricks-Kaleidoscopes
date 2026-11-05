/**
 * scope-view.ts — the physical kaleidoscope, and what it shows.
 *
 * Geometry (scene units: mirror length R = 1, apex at the origin):
 *
 *   eye ──────────── wide end of the cell (r ≈ R), on the cell's axis
 *    │   three mirror panels, from the tip cut (r = rTip) out to R
 *    ▼
 *   window ───────── the truncated tip, r = rTip
 *   shards ───────── loose glass in the object cell, r ≈ rShard
 *   diffuser ─────── the lit back of the object cell, r = rDiff
 *   apex ─────────── where the three mirror planes meet (origin)
 *
 * Unfolding: a light ray from the eye that bounces k times is, mirror by
 * mirror, the same as a straight ray into the k-th image of the cell. So the
 * view from INSIDE the cell is exactly the whole cell contents copied by every
 * element g of the reflection group: g is applied as a full orthogonal matrix
 * (det −1 copies really are mirror-reversed), and each copy is dimmed by
 * reflectivity^depth(g), depth = number of bounces.
 *
 * Shading is baked into the shards' vertex colors in their own frame, so a
 * mirror image carries the same (reflected) lighting as the original — world
 * lights would wrongly shade every image differently.
 */
import * as THREE from 'three';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { foldIntoDomain, orbit, type GroupElement, type SchwarzTriangle } from '../lib/wythoff';

/* ------------------------------------------------------------------ */
/* cell geometry                                                       */
/* ------------------------------------------------------------------ */

export interface CellGeometry {
  rTip: number;
  rShard: number;
  rDiff: number;
  /** angular inradius of the Schwarz triangle (radians) */
  inradius: number;
  /** unit direction of the triangle's incenter — the scope's sight axis */
  axis: THREE.Vector3;
}

export function cellGeometry(tri: SchwarzTriangle, rTip: number): CellGeometry {
  // incenter x satisfies n_i · x = sin(ρ) for all three mirrors
  const [n0, n1, n2] = tri.mirrors;
  const M = new THREE.Matrix3().set(n0.x, n0.y, n0.z, n1.x, n1.y, n1.z, n2.x, n2.y, n2.z);
  const y = new THREE.Vector3(1, 1, 1).applyMatrix3(M.clone().invert());
  const inradius = Math.asin(Math.min(1, 1 / y.length()));
  return {
    rTip,
    // glass lies almost on the diffuser, as in a real (dry) object cell
    rShard: rTip * 0.865,
    rDiff: rTip * 0.8,
    inradius,
    axis: y.normalize(),
  };
}

/* ------------------------------------------------------------------ */
/* chiral shard geometry (built once, shared)                          */
/* ------------------------------------------------------------------ */

function seeded(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/** An irregular convex gem: generic, so it has no mirror symmetry. */
function gemGeometry(seed: number): THREE.BufferGeometry {
  const rnd = seeded(seed);
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < 11; i++) {
    const v = new THREE.Vector3(rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1);
    if (v.lengthSq() > 1) v.setLength(rnd());
    pts.push(v.multiply(new THREE.Vector3(1, 0.72, 0.48)));
  }
  const g = new ConvexGeometry(pts);
  g.center();
  return g;
}

/**
 * Three arms of different lengths along x, y, z: a "handed" shape, so its
 * mirror image is unmistakably a different object.
 */
function tripodGeometry(): THREE.BufferGeometry {
  const w = 0.26;
  const arm = (lx: number, ly: number, lz: number) =>
    new THREE.BoxGeometry(lx, ly, lz).translate(lx > w ? lx / 2 : 0, ly > w ? ly / 2 : 0, lz > w ? lz / 2 : 0);
  const merged = mergeGeometries([arm(1, w, w).toNonIndexed(), arm(w, 0.62, w).toNonIndexed(), arm(w, w, 0.36).toNonIndexed()])!;
  merged.center();
  return merged;
}

/** Bake a fixed local light into per-face vertex colors. */
function bakeShading(geo: THREE.BufferGeometry, color: string): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const base = new THREE.Color(color);
  const L = new THREE.Vector3(0.35, 0.55, 0.76).normalize();
  const cols = new Float32Array(pos.count * 3);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 3) {
    a.fromBufferAttribute(pos, i);
    b.fromBufferAttribute(pos, i + 1);
    c.fromBufferAttribute(pos, i + 2);
    const n = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    const d = n.dot(L);
    // backlit glass: never fully dark, bright where the "diffuser" shines through
    const shade = 0.52 + 0.48 * Math.max(0, d) + 0.18 * Math.max(0, -d);
    for (let k = 0; k < 3; k++) {
      cols[(i + k) * 3] = Math.min(1, base.r * shade);
      cols[(i + k) * 3 + 1] = Math.min(1, base.g * shade);
      cols[(i + k) * 3 + 2] = Math.min(1, base.b * shade);
    }
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  return g;
}

interface ShardDef {
  shape: 'tripod' | number; // number = gem seed
  color: string;
  /** angular size as a fraction of the triangle's inradius */
  size: number;
  /** polar offset from the generator, in inradius units */
  orbitR: number;
  phase: number;
  /** drift speed around the generator (rad/s) while tumbling */
  drift: number;
  spinAxis: THREE.Vector3;
  spin: number;
}

const SHARDS: ShardDef[] = [
  { shape: 'tripod', color: '#f472b6', size: 0.62, orbitR: 0.0, phase: 0, drift: 0, spinAxis: new THREE.Vector3(0.3, 1, 0.2), spin: 0.35 },
  { shape: 3, color: '#fbbf24', size: 0.5, orbitR: 0.95, phase: 0.4, drift: 0.21, spinAxis: new THREE.Vector3(1, 0.2, 0.4), spin: 0.6 },
  { shape: 7, color: '#2dd4bf', size: 0.42, orbitR: 0.8, phase: 2.3, drift: -0.17, spinAxis: new THREE.Vector3(0.2, 0.4, 1), spin: -0.5 },
  { shape: 'tripod', color: '#60a5fa', size: 0.4, orbitR: 1.05, phase: 4.1, drift: 0.13, spinAxis: new THREE.Vector3(1, 1, 0), spin: 0.45 },
  { shape: 11, color: '#a78bfa', size: 0.38, orbitR: 0.6, phase: 5.3, drift: -0.25, spinAxis: new THREE.Vector3(0, 1, 1), spin: 0.7 },
  { shape: 19, color: '#34d399', size: 0.32, orbitR: 1.15, phase: 1.3, drift: 0.19, spinAxis: new THREE.Vector3(1, 0, 1), spin: -0.8 },
];

let shardGeoCache: THREE.BufferGeometry[] | null = null;
function shardGeometries(): THREE.BufferGeometry[] {
  if (!shardGeoCache) {
    const tripod = tripodGeometry();
    shardGeoCache = SHARDS.map((d) => bakeShading(d.shape === 'tripod' ? tripod : gemGeometry(d.shape), d.color));
  }
  return shardGeoCache;
}

/* ------------------------------------------------------------------ */
/* the scene                                                           */
/* ------------------------------------------------------------------ */

export interface ScopeUpdate {
  gen: THREE.Vector3;
  time: number;
  /** draw every virtual image (eyehole / x-ray), or only the real cell */
  showImages: boolean;
  /** draw the images of the mirror joints */
  showSeams: boolean;
}

export class ScopeScene {
  readonly root = new THREE.Group();
  readonly cell: CellGeometry;
  private readonly tri: SchwarzTriangle;
  private readonly g4: THREE.Matrix4[];
  private readonly shardMeshes: THREE.InstancedMesh[] = [];
  private readonly diffuser: THREE.InstancedMesh;
  private readonly tileEdges: THREE.LineSegments;
  private readonly seams: THREE.LineSegments;
  private readonly tmpM = new THREE.Matrix4();
  private readonly tmpL = new THREE.Matrix4();
  private readonly tmpQ = new THREE.Quaternion();
  private readonly tmpQ2 = new THREE.Quaternion();
  private readonly baseQ: THREE.Quaternion[];

  constructor(tri: SchwarzTriangle, group: GroupElement[], rTip: number, reflectivity: number) {
    this.tri = tri;
    this.cell = cellGeometry(tri, rTip);
    this.g4 = group.map((g) => new THREE.Matrix4().setFromMatrix3(g.matrix));
    const n = group.length;
    const dim = group.map((g) => Math.pow(reflectivity, g.depth));
    const col = new THREE.Color();

    // shards — one InstancedMesh per shard, one instance per group element
    const rndQ = seeded(42);
    this.baseQ = SHARDS.map(() =>
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rndQ() * 6.28, rndQ() * 6.28, rndQ() * 6.28)),
    );
    const geos = shardGeometries();
    SHARDS.forEach((_, i) => {
      const mesh = new THREE.InstancedMesh(
        geos[i]!,
        new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }),
        n,
      );
      for (let k = 0; k < n; k++) mesh.setColorAt(k, col.setScalar(dim[k]!));
      mesh.frustumCulled = false;
      this.shardMeshes.push(mesh);
      this.root.add(mesh);
    });

    // diffuser: the lit back wall of the object cell, a flat triangle
    const { rDiff, rTip: rt } = this.cell;
    const [A, B, C] = tri.verts;
    const diffGeo = new THREE.BufferGeometry().setFromPoints([
      A.clone().multiplyScalar(rDiff),
      B.clone().multiplyScalar(rDiff),
      C.clone().multiplyScalar(rDiff),
    ]);
    this.diffuser = new THREE.InstancedMesh(
      diffGeo,
      new THREE.MeshBasicMaterial({ color: 0xfff1d6, side: THREE.DoubleSide }),
      n,
    );
    for (let k = 0; k < n; k++) {
      this.diffuser.setMatrixAt(k, this.g4[k]!);
      this.diffuser.setColorAt(k, col.setScalar(dim[k]!));
    }
    this.diffuser.frustumCulled = false;
    this.root.add(this.diffuser);

    // faint lines where diffuser images meet (imperfect mirror edges)
    const edgePts: number[] = [];
    const v = new THREE.Vector3();
    const corners = [A, B, C].map((p) => p.clone().multiplyScalar(rDiff * 1.004));
    for (const m of this.g4) {
      for (let e = 0; e < 3; e++) {
        for (const p of [corners[e]!, corners[(e + 1) % 3]!]) {
          v.copy(p).applyMatrix4(m);
          edgePts.push(v.x, v.y, v.z);
        }
      }
    }
    const edgeGeo = new THREE.BufferGeometry();
    edgeGeo.setAttribute('position', new THREE.Float32BufferAttribute(edgePts, 3));
    this.tileEdges = new THREE.LineSegments(
      edgeGeo,
      new THREE.LineBasicMaterial({ color: 0x3a2a1a, transparent: true, opacity: 0.35 }),
    );
    this.root.add(this.tileEdges);

    // mirror joints: the three seam lines of the cell and all their images
    const seamDirs: THREE.Vector3[] = [];
    for (const corner of tri.verts) {
      for (const d of orbit(corner, tri)) {
        if (!seamDirs.some((s) => s.distanceToSquared(d) < 1e-8)) seamDirs.push(d);
      }
    }
    const seamPts: number[] = [];
    for (const d of seamDirs) {
      seamPts.push(d.x * rt, d.y * rt, d.z * rt, d.x, d.y, d.z);
    }
    const seamGeo = new THREE.BufferGeometry();
    seamGeo.setAttribute('position', new THREE.Float32BufferAttribute(seamPts, 3));
    this.seams = new THREE.LineSegments(
      seamGeo,
      new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.7 }),
    );
    this.root.add(this.seams);
  }

  /** Keep a direction at least `margin` radians inside every mirror. */
  private pushInside(dir: THREE.Vector3, margin: number): THREE.Vector3 {
    const s = Math.sin(Math.min(margin, this.cell.inradius * 0.85));
    for (let iter = 0; iter < 6; iter++) {
      let moved = false;
      for (const n of this.tri.mirrors) {
        const d = dir.dot(n);
        if (d < s) {
          dir.addScaledVector(n, s - d).normalize();
          moved = true;
        }
      }
      if (!moved) break;
    }
    return dir;
  }

  update(u: ScopeUpdate): void {
    const { inradius, rShard } = this.cell;
    const gen = u.gen.clone().normalize();
    const ref = Math.abs(gen.z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
    const e1 = new THREE.Vector3().crossVectors(gen, ref).normalize();
    const e2 = new THREE.Vector3().crossVectors(gen, e1);
    const count = u.showImages ? this.g4.length : 1;
    const pos = new THREE.Vector3();
    const scl = new THREE.Vector3();

    SHARDS.forEach((def, i) => {
      // drift around the generator; folding makes shards bounce off mirrors
      const ang = def.phase + def.drift * u.time;
      const dir = gen
        .clone()
        .addScaledVector(e1, inradius * def.orbitR * Math.cos(ang))
        .addScaledVector(e2, inradius * def.orbitR * Math.sin(ang));
      const folded = this.pushInside(foldIntoDomain(dir, this.tri), inradius * def.size * 0.55);
      pos.copy(folded).multiplyScalar(rShard);
      this.tmpQ2.setFromAxisAngle(def.spinAxis.clone().normalize(), def.spin * u.time);
      this.tmpQ.multiplyQuaternions(this.tmpQ2, this.baseQ[i]!);
      scl.setScalar(inradius * def.size * rShard);
      this.tmpL.compose(pos, this.tmpQ, scl);

      const mesh = this.shardMeshes[i]!;
      for (let k = 0; k < count; k++) {
        this.tmpM.multiplyMatrices(this.g4[k]!, this.tmpL);
        mesh.setMatrixAt(k, this.tmpM);
      }
      mesh.count = count;
      mesh.instanceMatrix.needsUpdate = true;
    });

    this.diffuser.count = count;
    this.tileEdges.visible = u.showImages;
    this.seams.visible = u.showSeams;
  }
}
