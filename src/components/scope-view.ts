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
import type { UniformPolyhedron } from '../lib/uniform';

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
/* object-cell textures (procedural, built once)                       */
/* ------------------------------------------------------------------ */

/** What sits at the tip of the scope. */
export type ScopeObject = 'shards' | 'stone' | 'rainbow' | 'polyhedron';

/** Banded stone, like a zebra-stone slab set right under the tip. */
function stoneTexture(): THREE.CanvasTexture {
  const N = 512;
  const cv = document.createElement('canvas');
  cv.width = cv.height = N;
  const ctx = cv.getContext('2d')!;
  const img = ctx.createImageData(N, N);
  const dark = [38, 31, 25];
  const mid = [104, 86, 66];
  const light = [228, 214, 190];
  const hash = (x: number, y: number) => {
    const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return s - Math.floor(s);
  };
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      // wavy strata: low-frequency warps on top of a steady banding
      const w =
        y * 0.05 +
        2.4 * Math.sin(x * 0.011 + 0.7) +
        1.2 * Math.sin(x * 0.029 + y * 0.009) +
        0.55 * Math.sin(x * 0.083 - y * 0.031);
      const coarse = 0.5 + 0.5 * Math.sin(w);
      const fine = 0.5 + 0.5 * Math.sin(w * 3.3 + 1.4 * Math.sin(x * 0.047));
      let t = Math.pow(coarse, 1.6) * 0.75 + fine * 0.25;
      t += (hash(x, y) - 0.5) * 0.12; // grain
      t = Math.min(1, Math.max(0, t));
      const a = t < 0.5 ? dark : mid;
      const b = t < 0.5 ? mid : light;
      const k = t < 0.5 ? t * 2 : (t - 0.5) * 2;
      const o = (y * N + x) * 4;
      img.data[o] = a[0]! + (b[0]! - a[0]!) * k;
      img.data[o + 1] = a[1]! + (b[1]! - a[1]!) * k;
      img.data[o + 2] = a[2]! + (b[2]! - a[2]!) * k;
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return finishTexture(cv);
}

/** Diffraction / holographic film: smooth rainbow sweeps with a hot center. */
function rainbowTexture(): THREE.CanvasTexture {
  const N = 512;
  const cv = document.createElement('canvas');
  cv.width = cv.height = N;
  const ctx = cv.getContext('2d')!;
  const img = ctx.createImageData(N, N);
  const c = new THREE.Color();
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const u = x / N;
      const v = y / N;
      const hue = (((u * 1.45 + 0.2 * Math.sin(v * 9 + u * 5) + 0.55 * v) % 1) + 1) % 1;
      const r = Math.hypot(u - 0.5, v - 0.5);
      // a small white-hot spot where the light comes through, saturated
      // spectral sweeps everywhere else
      const glow = Math.exp(-r * r * 70);
      c.setHSL(hue, 1 - 0.65 * glow, 0.46 + 0.5 * glow);
      const o = (y * N + x) * 4;
      img.data[o] = c.r * 255;
      img.data[o + 1] = c.g * 255;
      img.data[o + 2] = c.b * 255;
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return finishTexture(cv);
}

function finishTexture(cv: HTMLCanvasElement): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(cv);
  // mirrored wrap: sliding the slab never shows a tiling seam
  tex.wrapS = tex.wrapT = THREE.MirroredRepeatWrapping;
  tex.center.set(0.5, 0.5);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const textureCache: Partial<Record<ScopeObject, THREE.CanvasTexture>> = {};
function objectTexture(obj: ScopeObject): THREE.CanvasTexture | null {
  if (obj !== 'stone' && obj !== 'rainbow') return null;
  if (!textureCache[obj]) textureCache[obj] = obj === 'stone' ? stoneTexture() : rainbowTexture();
  return textureCache[obj]!;
}

/* ------------------------------------------------------------------ */
/* a polyhedron's piece of the cell                                    */
/* ------------------------------------------------------------------ */

const FACE_COLORS: Record<number, string> = {
  3: '#f472b6',
  4: '#fbbf24',
  5: '#60a5fa',
  6: '#34d399',
  8: '#a78bfa',
  10: '#2dd4bf',
  12: '#fb923c',
};

/** Keep the part of a convex polygon on the cell side (x·n ≥ 0) of a mirror. */
function clipPolygon(poly: THREE.Vector3[], n: THREE.Vector3): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const da = a.dot(n);
    const db = b.dot(n);
    if (da >= -1e-12) out.push(a);
    if (da >= -1e-12 !== db >= -1e-12) out.push(a.clone().lerp(b, da / (da - db)));
  }
  return out;
}

/** Keep the part of a segment on the cell side of every mirror, or null. */
function clipSegment(a0: THREE.Vector3, b0: THREE.Vector3, mirrors: THREE.Vector3[]): [THREE.Vector3, THREE.Vector3] | null {
  let a = a0.clone();
  let b = b0.clone();
  for (const n of mirrors) {
    const da = a.dot(n);
    const db = b.dot(n);
    if (da < 0 && db < 0) return null;
    if (da < 0) a = a.clone().lerp(b, da / (da - db));
    else if (db < 0) b = b.clone().lerp(a, db / (db - da));
  }
  return a.distanceToSquared(b) > 1e-14 ? [a, b] : null;
}

/**
 * The part of a polyhedron (unit circumradius) inside the cell, i.e. on the
 * inner side of all three mirrors. It is 1/|G| of the solid: the mirrors
 * rebuild the rest. Faces are fanned from their centers (so star faces work),
 * each triangle clipped against the three mirror planes, with lighting baked
 * in the cell's own frame so every image carries the same reflected shading.
 */
function polyhedronPiece(poly: UniformPolyhedron, mirrors: THREE.Vector3[], scale: number) {
  const pos: number[] = [];
  const col: number[] = [];
  const L = new THREE.Vector3(0.35, 0.55, 0.76).normalize();
  const white = new THREE.Color('#ffffff');
  const vs = poly.vertices;
  for (const f of poly.faces) {
    const pts = f.idx.map((i) => vs[i]!);
    const c = pts.reduce((acc, p) => acc.add(p), new THREE.Vector3()).divideScalar(pts.length);
    const base = new THREE.Color(FACE_COLORS[f.n] ?? '#94a3b8');
    if (f.d > 1) base.lerp(white, 0.3);
    for (let i = 0; i < pts.length; i++) {
      let tri = [c, pts[i]!, pts[(i + 1) % pts.length]!];
      for (const n of mirrors) {
        tri = clipPolygon(tri, n);
        if (tri.length < 3) break;
      }
      if (tri.length < 3) continue;
      const nrm = new THREE.Vector3().subVectors(tri[1]!, tri[0]!).cross(new THREE.Vector3().subVectors(tri[2]!, tri[0]!));
      if (nrm.lengthSq() < 1e-18) continue;
      const shade = 0.42 + 0.58 * Math.abs(nrm.normalize().dot(L));
      for (let k = 1; k < tri.length - 1; k++) {
        for (const p of [tri[0]!, tri[k]!, tri[k + 1]!]) {
          pos.push(p.x * scale, p.y * scale, p.z * scale);
          col.push(base.r * shade, base.g * shade, base.b * shade);
        }
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));

  const edges: [THREE.Vector3, THREE.Vector3][] = [];
  const seen = new Set<string>();
  for (const f of poly.faces) {
    for (let i = 0; i < f.n; i++) {
      const a = f.idx[i]!;
      const b = f.idx[(i + 1) % f.n]!;
      const k = a < b ? `${a},${b}` : `${b},${a}`;
      if (seen.has(k)) continue;
      seen.add(k);
      const seg = clipSegment(vs[a]!, vs[b]!, mirrors);
      if (seg) edges.push([seg[0].multiplyScalar(scale), seg[1].multiplyScalar(scale)]);
    }
  }
  return { geo, edges };
}

/* ------------------------------------------------------------------ */
/* the open wide end: room light, with your head in the way            */
/* ------------------------------------------------------------------ */

/**
 * A sphere at the mirror length (r = 1) standing in for "whatever is past
 * the open wide end of the cell". For each direction the shader folds the
 * point back into the fundamental cell — counting reflections, which in a
 * Coxeter group is exactly the bounce count — then shows room light, except
 * within the head's shadow around the sight axis. This produces the bright
 * polygons centered on the mirror corners in a daylight photo through a
 * real scope.
 */
function openEndMaterial(tri: SchwarzTriangle, axis: THREE.Vector3, headRadius: number, reflectivity: number) {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: {
      uN0: { value: tri.mirrors[0].clone() },
      uN1: { value: tri.mirrors[1].clone() },
      uN2: { value: tri.mirrors[2].clone() },
      uAxis: { value: axis.clone() },
      uHead: { value: headRadius },
      uRefl: { value: reflectivity },
    },
    vertexShader: /* glsl */ `
      varying vec3 vPos;
      void main() {
        vPos = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uN0, uN1, uN2, uAxis;
      uniform float uHead, uRefl;
      varying vec3 vPos;
      void main() {
        vec3 d = normalize(vPos);
        float bounces = 0.0;
        for (int i = 0; i < 64; i++) {
          float a = dot(d, uN0);
          if (a < 0.0) { d -= 2.0 * a * uN0; bounces += 1.0; continue; }
          a = dot(d, uN1);
          if (a < 0.0) { d -= 2.0 * a * uN1; bounces += 1.0; continue; }
          a = dot(d, uN2);
          if (a < 0.0) { d -= 2.0 * a * uN2; bounces += 1.0; continue; }
          break;
        }
        float ang = acos(clamp(dot(d, uAxis), -1.0, 1.0));
        float lit = smoothstep(uHead * 0.9, uHead * 1.08, ang);
        // a soft daylight gradient, identical in every image of the cell
        vec3 room = mix(vec3(0.70, 0.76, 0.86), vec3(0.98, 0.98, 1.0), smoothstep(uHead, uHead * 2.2, ang));
        vec3 head = vec3(0.025, 0.028, 0.035);
        gl_FragColor = vec4(mix(head, room, lit) * pow(uRefl, bounces), 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

/* ------------------------------------------------------------------ */
/* the scene                                                           */
/* ------------------------------------------------------------------ */

export interface ScopeOptions {
  /** fraction of light kept per bounce */
  reflectivity: number;
  /** how mirror joints look: dark hairlines (tight glass) or bright edges (acrylic) */
  seamStyle: 'dark' | 'bright';
  object: ScopeObject;
  /** for object 'polyhedron': a solid with the cell's symmetry */
  polyhedron?: UniformPolyhedron;
  /** circumradius of that solid, as a fraction of the mirror length */
  objectRadius?: number;
}

export interface ScopeUpdate {
  gen: THREE.Vector3;
  time: number;
  /** draw every virtual image (eyehole / x-ray), or only the real cell */
  showImages: boolean;
  /** draw the images of the mirror joints */
  showSeams: boolean;
  /** draw the lit open end (only meaningful from the eyehole) */
  showOpenEnd: boolean;
}

export class ScopeScene {
  readonly root = new THREE.Group();
  readonly cell: CellGeometry;
  private readonly tri: SchwarzTriangle;
  private readonly opts: ScopeOptions;
  private readonly g4: THREE.Matrix4[];
  private readonly shardMeshes: THREE.InstancedMesh[] = [];
  private readonly diffuser: THREE.InstancedMesh;
  private readonly texture: THREE.CanvasTexture | null;
  private readonly tileEdges: THREE.LineSegments;
  private readonly seams: THREE.LineSegments;
  private readonly openEnd: THREE.Mesh;
  /** the piece of a polyhedron inside the cell, and its edges */
  private readonly piece: THREE.InstancedMesh | null = null;
  private readonly pieceEdgesReal: THREE.LineSegments | null = null;
  private readonly pieceEdgesAll: THREE.LineSegments | null = null;
  /** in-plane basis of the cell window, for sliding a textured object */
  private readonly winE1: THREE.Vector3;
  private readonly winE2: THREE.Vector3;
  private readonly tmpM = new THREE.Matrix4();
  private readonly tmpL = new THREE.Matrix4();
  private readonly tmpQ = new THREE.Quaternion();
  private readonly tmpQ2 = new THREE.Quaternion();
  private readonly baseQ: THREE.Quaternion[];

  constructor(tri: SchwarzTriangle, group: GroupElement[], rTip: number, opts: ScopeOptions) {
    this.tri = tri;
    this.opts = opts;
    this.cell = cellGeometry(tri, rTip);
    this.g4 = group.map((g) => new THREE.Matrix4().setFromMatrix3(g.matrix));
    const n = group.length;
    const dim = group.map((g) => Math.pow(opts.reflectivity, g.depth));
    const col = new THREE.Color();

    // shards — one InstancedMesh per shard, one instance per group element
    const rndQ = seeded(42);
    this.baseQ = SHARDS.map(() =>
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rndQ() * 6.28, rndQ() * 6.28, rndQ() * 6.28)),
    );
    if (opts.object === 'shards') {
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
    }

    // diffuser / object face: a flat triangle at the back of the cell.
    // Textured objects get planar UVs in the window's own frame, so every
    // image carries the same (reflected) texture.
    const { rDiff, rTip: rt, axis } = this.cell;
    const [A, B, C] = tri.verts;
    const ref = Math.abs(axis.z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
    this.winE1 = new THREE.Vector3().crossVectors(axis, ref).normalize();
    this.winE2 = new THREE.Vector3().crossVectors(axis, this.winE1);
    const corners = [A, B, C].map((p) => p.clone().multiplyScalar(rDiff));
    const extent = Math.max(...corners.map((p) => Math.hypot(p.dot(this.winE1), p.dot(this.winE2))));
    const uvScale = 0.42 / extent; // the window covers ~84% of the texture
    const diffGeo = new THREE.BufferGeometry().setFromPoints(corners);
    diffGeo.setAttribute(
      'uv',
      new THREE.Float32BufferAttribute(
        corners.flatMap((p) => [0.5 + p.dot(this.winE1) * uvScale, 0.5 + p.dot(this.winE2) * uvScale]),
        2,
      ),
    );
    this.texture = objectTexture(opts.object);
    this.diffuser = new THREE.InstancedMesh(
      diffGeo,
      this.texture
        ? new THREE.MeshBasicMaterial({ map: this.texture, side: THREE.DoubleSide })
        : new THREE.MeshBasicMaterial({ color: 0xfff1d6, side: THREE.DoubleSide }),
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
    const lifted = corners.map((p) => p.clone().multiplyScalar(1.004));
    for (const m of this.g4) {
      for (let e = 0; e < 3; e++) {
        for (const p of [lifted[e]!, lifted[(e + 1) % 3]!]) {
          v.copy(p).applyMatrix4(m);
          edgePts.push(v.x, v.y, v.z);
        }
      }
    }
    const edgeGeo = new THREE.BufferGeometry();
    edgeGeo.setAttribute('position', new THREE.Float32BufferAttribute(edgePts, 3));
    this.tileEdges = new THREE.LineSegments(
      edgeGeo,
      new THREE.LineBasicMaterial({
        color: opts.seamStyle === 'bright' ? 0xf1f5fb : 0x3a2a1a,
        transparent: true,
        opacity: opts.seamStyle === 'bright' ? 0.4 : 0.35,
      }),
    );
    this.root.add(this.tileEdges);

    // mirror joints: the three seam lines of the cell and all their images.
    // Tight glass joints read as dark hairlines; the polished edge of
    // laser-cut acrylic catches light and reads bright.
    const seamDirs: THREE.Vector3[] = [];
    for (const corner of tri.verts) {
      for (const d of orbit(corner, tri)) {
        if (!seamDirs.some((s) => s.distanceToSquared(d) < 1e-8)) seamDirs.push(d);
      }
    }
    const seamPts: number[] = [];
    for (const d of seamDirs) seamPts.push(d.x * rt, d.y * rt, d.z * rt, d.x, d.y, d.z);
    const seamGeo = new THREE.BufferGeometry();
    seamGeo.setAttribute('position', new THREE.Float32BufferAttribute(seamPts, 3));
    this.seams = new THREE.LineSegments(
      seamGeo,
      new THREE.LineBasicMaterial({
        color: opts.seamStyle === 'bright' ? 0xe8eef7 : 0x000000,
        transparent: true,
        opacity: opts.seamStyle === 'bright' ? 0.6 : 0.7,
      }),
    );
    this.root.add(this.seams);

    // the open wide end. The head blocks a little more than the inscribed
    // circle, so the light comes in around the corners of the opening.
    this.openEnd = new THREE.Mesh(
      new THREE.SphereGeometry(1, 96, 48),
      openEndMaterial(tri, axis, this.cell.inradius * 1.25, opts.reflectivity),
    );
    this.openEnd.renderOrder = -1;
    this.root.add(this.openEnd);

    // a polyhedron's piece of the cell. It is sized against the mirror
    // length, not the tip: a star's spikes reach up into the mirror tube
    // along the cell's seams, and only the core sits down in the window.
    if (opts.object === 'polyhedron' && opts.polyhedron?.valid) {
      const { geo, edges } = polyhedronPiece(opts.polyhedron, tri.mirrors, opts.objectRadius ?? 0.55);
      this.piece = new THREE.InstancedMesh(
        geo,
        new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }),
        n,
      );
      for (let k = 0; k < n; k++) {
        this.piece.setMatrixAt(k, this.g4[k]!);
        this.piece.setColorAt(k, col.setScalar(dim[k]!));
      }
      this.piece.frustumCulled = false;
      this.root.add(this.piece);

      const edgeMat = new THREE.LineBasicMaterial({ color: 0x0b0e17, transparent: true, opacity: 0.85 });
      const segs = (mats: THREE.Matrix4[]) => {
        const pts: number[] = [];
        const w = new THREE.Vector3();
        for (const m of mats) {
          for (const [a, b] of edges) {
            for (const p of [a, b]) {
              w.copy(p).applyMatrix4(m);
              pts.push(w.x, w.y, w.z);
            }
          }
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
        return new THREE.LineSegments(g, edgeMat);
      };
      this.pieceEdgesReal = segs([this.g4[0]!]);
      this.pieceEdgesAll = segs(this.g4);
      this.root.add(this.pieceEdgesReal, this.pieceEdgesAll);
    }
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
    const count = u.showImages ? this.g4.length : 1;

    if (this.texture) {
      // dragging slides the slab under the tip; tumbling slowly turns it
      const k = 0.42 / Math.max(1e-6, inradius * 2.2);
      this.texture.offset.set(gen.dot(this.winE1) * k, gen.dot(this.winE2) * k);
      this.texture.rotation = u.time * 0.06;
    }

    if (this.shardMeshes.length > 0) {
      const ref = Math.abs(gen.z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
      const e1 = new THREE.Vector3().crossVectors(gen, ref).normalize();
      const e2 = new THREE.Vector3().crossVectors(gen, e1);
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
    }

    // a solid object needs no diffuser: it is lit from the open end
    const solid = this.piece !== null;
    this.diffuser.count = solid ? 0 : count;
    if (this.piece) this.piece.count = count;
    if (this.pieceEdgesReal) this.pieceEdgesReal.visible = !u.showImages;
    if (this.pieceEdgesAll) this.pieceEdgesAll.visible = u.showImages;
    this.tileEdges.visible = u.showImages && !solid;
    this.seams.visible = u.showSeams;
    this.openEnd.visible = u.showOpenEnd;
  }
}
