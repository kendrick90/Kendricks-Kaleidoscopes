/**
 * uniform.ts — every Schwarz triangle, and every uniform polyhedron the
 * Wythoff construction builds from them, star polyhedra included.
 *
 * Schwarz triangles, generated rather than tabulated
 * --------------------------------------------------
 * A Schwarz triangle is a spherical triangle bounded by three mirror planes
 * of a finite reflection group. Its angles are then automatically rational
 * multiples of π: an angle π·d/n is written as the mark n/d. Marks with
 * d = 1 give the kaleidoscope cells (2 3 3), (2 3 4), (2 3 5); fractional
 * marks such as 5/2 give "star" triangles that wrap the sphere several
 * times (their density). We enumerate them by taking every triple of mirror
 * planes of the tetrahedral, octahedral and icosahedral groups and every
 * choice of the three corners — Coxeter's list falls out.
 *
 * Faces, built directly
 * ---------------------
 * A convex hull can't draw a star polyhedron, so faces come straight from
 * the construction: at each corner V of the triangle, the generator's
 * images under the two reflections through V trace one polygon — an n-gon
 * if the generator lies on one of those mirrors, a 2n-gon if on neither,
 * nothing if it sits at V — where n is the numerator of V's mark. A 5/2
 * corner gives a pentagram. The group then copies those polygons into
 * every face. A figure counts as a genuine polyhedron only if every edge
 * borders exactly two faces.
 */
import * as THREE from 'three';
import { generateGroup, schwarzTriangle, type GroupElement, type PositionId, type SchwarzTriangle } from './wythoff';

export interface Mark {
  n: number;
  d: number;
}
export const markStr = (m: Mark) => (m.d === 1 ? `${m.n}` : `${m.n}/${m.d}`);

export type Family = 'tetrahedral' | 'octahedral' | 'icosahedral';

export interface StarTriangle extends SchwarzTriangle {
  marks: [Mark, Mark, Mark];
  /** e.g. "5/2,3,3" — marks in ascending order of value */
  key: string;
  family: Family;
  /** how many times the triangle's images cover the sphere */
  density: number;
}

const FAMILY_BY_ORDER: Record<number, Family> = { 24: 'tetrahedral', 48: 'octahedral', 120: 'icosahedral' };

/* ------------------------------------------------------------------ */
/* enumerating Schwarz triangles                                       */
/* ------------------------------------------------------------------ */

function mirrorNormals(group: GroupElement[]): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  for (const g of group) {
    const e = g.matrix.elements; // column-major
    const det = g.matrix.determinant();
    const trace = e[0]! + e[4]! + e[8]!;
    if (det > 0 || Math.abs(trace - 1) > 1e-6) continue; // reflections only
    // M − I = −2nnᵀ: any nonzero column is parallel to n
    const cols = [0, 1, 2].map((c) => new THREE.Vector3(e[c * 3]! - (c === 0 ? 1 : 0), e[c * 3 + 1]! - (c === 1 ? 1 : 0), e[c * 3 + 2]! - (c === 2 ? 1 : 0)));
    const n = cols.reduce((a, b) => (b.lengthSq() > a.lengthSq() ? b : a)).normalize();
    if (!out.some((m) => Math.abs(m.dot(n)) > 1 - 1e-9)) out.push(n);
  }
  return out;
}

function toMark(angle: number): Mark | null {
  const x = angle / Math.PI; // = d / n
  for (let n = 1; n <= 12; n++) {
    const d = Math.round(x * n);
    if (d > 0 && d < n && Math.abs(x * n - d) < 1e-7) {
      const g = gcd(n, d);
      return { n: n / g, d: d / g };
    }
  }
  return null;
}
const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

function buildTriangle(verts: THREE.Vector3[], family: Family, groupOrder: number): StarTriangle | null {
  // inward normals: mirror i passes through the two corners other than i
  const mirrors = [0, 1, 2].map((i) => {
    const a = verts[(i + 1) % 3]!;
    const b = verts[(i + 2) % 3]!;
    const n = new THREE.Vector3().crossVectors(a, b).normalize();
    if (n.dot(verts[i]!) < 0) n.negate();
    return n;
  });
  // interior angle at corner i, between the two mirrors through it
  const angles = [0, 1, 2].map((i) => Math.PI - mirrors[(i + 1) % 3]!.angleTo(mirrors[(i + 2) % 3]!));
  const marks = angles.map(toMark);
  if (marks.some((m) => !m)) return null;
  // order corners by ascending mark value
  const order = [0, 1, 2].sort((i, j) => marks[i]!.n / marks[i]!.d - marks[j]!.n / marks[j]!.d);
  const ms = order.map((i) => marks[i]!) as [Mark, Mark, Mark];
  const vs = order.map((i) => verts[i]!.clone()) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
  const ns = order.map((i) => mirrors[i]!.clone()) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
  const area = angles.reduce((a, b) => a + b, 0) - Math.PI;
  const density = Math.round((groupOrder * area) / (4 * Math.PI));
  const val = (m: Mark) => m.n / m.d;
  return {
    p: val(ms[0]),
    q: val(ms[1]),
    r: val(ms[2]),
    verts: vs,
    mirrors: ns,
    groupOrder,
    marks: ms,
    key: ms.map(markStr).join(','),
    family,
    density,
  };
}

let triangleCache: StarTriangle[] | null = null;

/** Every polyhedral Schwarz triangle, density-1 cells first. */
export function allSchwarzTriangles(): StarTriangle[] {
  if (triangleCache) return triangleCache;
  const found = new Map<string, StarTriangle>();
  for (const base of [schwarzTriangle(2, 3, 3), schwarzTriangle(2, 3, 4), schwarzTriangle(2, 3, 5)]) {
    const normals = mirrorNormals(generateGroup(base));
    for (let a = 0; a < normals.length; a++) {
      for (let b = a + 1; b < normals.length; b++) {
        for (let c = b + 1; c < normals.length; c++) {
          const [na, nb, nc] = [normals[a]!, normals[b]!, normals[c]!];
          if (Math.abs(new THREE.Vector3().crossVectors(na, nb).dot(nc)) < 1e-9) continue; // share a line
          const lines = [
            new THREE.Vector3().crossVectors(nb, nc).normalize(),
            new THREE.Vector3().crossVectors(nc, na).normalize(),
            new THREE.Vector3().crossVectors(na, nb).normalize(),
          ];
          for (let s = 0; s < 8; s++) {
            const verts = lines.map((l, i) => (s & (1 << i) ? l.clone().negate() : l.clone()));
            // the subgroup these three mirrors generate decides the family
            const probe = buildTriangle(verts, 'icosahedral', 120);
            if (!probe || found.has(probe.key)) continue;
            const order = generateGroup(probe).length;
            const family = FAMILY_BY_ORDER[order];
            if (!family) continue; // a dihedral subgroup — handled elsewhere
            found.set(probe.key, buildTriangle(verts, family, order)!);
          }
        }
      }
    }
  }
  const famRank: Record<Family, number> = { tetrahedral: 0, octahedral: 1, icosahedral: 2 };
  triangleCache = [...found.values()].sort(
    (x, y) => x.density - y.density || famRank[x.family] - famRank[y.family] || x.key.localeCompare(y.key),
  );
  return triangleCache;
}

/* ------------------------------------------------------------------ */
/* the Wythoff construction, face by face                              */
/* ------------------------------------------------------------------ */

export interface Face {
  /** vertex indices, in order around the polygon */
  idx: number[];
  /** {n/d}: n vertices, winding density d (d = 1 for an ordinary polygon) */
  n: number;
  d: number;
}

export interface UniformPolyhedron {
  tri: StarTriangle;
  position: PositionId;
  /** Wythoff symbol, e.g. "5/2 | 2 3" */
  symbol: string;
  vertices: THREE.Vector3[];
  faces: Face[];
  /** every edge borders exactly two faces, and the figure is not flat */
  valid: boolean;
  reason?: string;
  /** vertex configuration in Coxeter's notation, e.g. "3.5/2.3.5/2" */
  config: string;
  name: string | null;
  convex: boolean;
  V: number;
  E: number;
  F: number;
  /** identifies the same polyhedron reached from different triangles */
  signature: string;
}

function reflMatrix(n: THREE.Vector3): THREE.Matrix3 {
  return new THREE.Matrix3().set(
    1 - 2 * n.x * n.x, -2 * n.x * n.y, -2 * n.x * n.z,
    -2 * n.y * n.x, 1 - 2 * n.y * n.y, -2 * n.y * n.z,
    -2 * n.z * n.x, -2 * n.z * n.y, 1 - 2 * n.z * n.z,
  );
}

/** The generator point for each of the six reflective Wythoff positions. */
export function generatorPoint(tri: SchwarzTriangle, pos: PositionId): THREE.Vector3 | null {
  const [mA, mB, mC] = tri.mirrors;
  const inside = (v: THREE.Vector3) => tri.mirrors.every((m) => v.dot(m) > -1e-7);
  const meet = (n1: THREE.Vector3, n2: THREE.Vector3) => {
    const dir = new THREE.Vector3().crossVectors(n1, n2).normalize();
    if (inside(dir)) return dir;
    dir.negate();
    return inside(dir) ? dir : null;
  };
  const sub = (a: THREE.Vector3, b: THREE.Vector3) => new THREE.Vector3().subVectors(a, b);
  switch (pos) {
    case 'A':
      return tri.verts[0].clone();
    case 'B':
      return tri.verts[1].clone();
    case 'C':
      return tri.verts[2].clone();
    case 'AB':
      return meet(mC, sub(mA, mB));
    case 'AC':
      return meet(mB, sub(mA, mC));
    case 'BC':
      return meet(mA, sub(mB, mC));
    case 'I':
      return meet(sub(mA, mB), sub(mB, mC));
  }
}

export function wythoffSymbol(tri: StarTriangle, pos: PositionId): string {
  const [p, q, r] = tri.marks.map(markStr);
  const table: Record<PositionId, string> = {
    A: `${p} | ${q} ${r}`,
    B: `${q} | ${r} ${p}`,
    C: `${r} | ${p} ${q}`,
    AB: `${p} ${q} | ${r}`,
    AC: `${p} ${r} | ${q}`,
    BC: `${q} ${r} | ${p}`,
    I: `${p} ${q} ${r} |`,
  };
  return table[pos];
}

/** Winding density of a planar polygon about its own center. */
function polygonDensity(pts: THREE.Vector3[]): number {
  const c = pts.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(pts.length);
  let nrm = c.clone();
  if (nrm.lengthSq() < 1e-12) nrm = new THREE.Vector3().subVectors(pts[1]!, pts[0]!).cross(new THREE.Vector3().subVectors(pts[2]!, pts[0]!));
  nrm.normalize();
  const e1 = new THREE.Vector3().subVectors(pts[0]!, c).normalize();
  const e2 = new THREE.Vector3().crossVectors(nrm, e1);
  // sum the turning about the center, each step unwrapped into (−π, π]
  let total = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = new THREE.Vector3().subVectors(pts[i]!, c);
    const b = new THREE.Vector3().subVectors(pts[(i + 1) % pts.length]!, c);
    let step = Math.atan2(b.dot(e2), b.dot(e1)) - Math.atan2(a.dot(e2), a.dot(e1));
    while (step > Math.PI) step -= 2 * Math.PI;
    while (step <= -Math.PI) step += 2 * Math.PI;
    total += step;
  }
  return Math.round(Math.abs(total) / (2 * Math.PI));
}

/** Names for the configurations we can identify with confidence. */
const NAMES: Record<string, string> = {
  '3.3.3': 'Tetrahedron',
  '4.4.4': 'Cube',
  '3.3.3.3': 'Octahedron',
  '5.5.5': 'Dodecahedron',
  '3.3.3.3.3': 'Icosahedron',
  '3.6.6': 'Truncated tetrahedron',
  '3.4.3.4': 'Cuboctahedron',
  '3.8.8': 'Truncated cube',
  '4.6.6': 'Truncated octahedron',
  '3.4.4.4': 'Rhombicuboctahedron',
  '4.6.8': 'Truncated cuboctahedron',
  '3.5.3.5': 'Icosidodecahedron',
  '3.10.10': 'Truncated dodecahedron',
  '5.6.6': 'Truncated icosahedron',
  '3.4.5.4': 'Rhombicosidodecahedron',
  '4.6.10': 'Truncated icosidodecahedron',
  '5/2.5/2.5/2.5/2.5/2': 'Small stellated dodecahedron',
  '(5.5.5.5.5)/2': 'Great dodecahedron',
  '5/2.5/2.5/2': 'Great stellated dodecahedron',
  '(3.3.3.3.3)/2': 'Great icosahedron',
  '5.5/2.5.5/2': 'Dodecadodecahedron',
  '3.5/2.3.5/2': 'Great icosidodecahedron',
  '3.5/2.3.5/2.3.5/2': 'Small ditrigonal icosidodecahedron',
  '5.5/3.5.5/3.5.5/3': 'Ditrigonal dodecadodecahedron',
  '(3.5.3.5.3.5)/2': 'Great ditrigonal icosidodecahedron',
  '10.10.5/2': 'Truncated great dodecahedron',
  '6.6.5/2': 'Truncated great icosahedron',
  '5.10/3.10/3': 'Small stellated truncated dodecahedron',
  '3.10/3.10/3': 'Great stellated truncated dodecahedron',
  '3.8/3.8/3': 'Stellated truncated hexahedron',
  '4.5/2.4.5': 'Rhombidodecadodecahedron',
  '4.3/2.4.3': 'Tetrahemihexahedron',
  '6.3/2.6.3': 'Octahemioctahedron',
  '6.4/3.6.4': 'Cubohemioctahedron',
  '3/2.4.4.4': 'Nonconvex great rhombicuboctahedron',
  '3/2.8.4.8': 'Small cubicuboctahedron',
  '3.8/3.4.8/3': 'Great cubicuboctahedron',
  '6.8.8/3': 'Cubitruncated cuboctahedron',
  '4.6/5.8/3': 'Great truncated cuboctahedron',
  '4.6.10/3': 'Great truncated icosidodecahedron',
  '4.10/9.10/3': 'Truncated dodecadodecahedron',
  '3/2.10.5.10': 'Small dodecicosidodecahedron',
  '5/2.6.3.6': 'Small icosicosidodecahedron',
  '3.10.5/3.10': 'Small ditrigonal dodecicosidodecahedron',
  '3.10/3.5.10/3': 'Great ditrigonal dodecicosidodecahedron',
  '5.6.5/3.6': 'Icosidodecadodecahedron',
  '3/2.6.5.6': 'Great icosicosidodecahedron',
  '3/2.10.3.10': 'Small icosihemidodecahedron',
  '5/4.10.5.10': 'Small dodecahemidodecahedron',
  '5/3.6.5/2.6': 'Small dodecahemicosahedron',
  '5/4.6.5.6': 'Great dodecahemicosahedron',
  '5/3.4.3.4': 'Nonconvex great rhombicosidodecahedron',
  '10.10/3.6': 'Icositruncated dodecadodecahedron',
  '10/3.3.10/3.5/2': 'Great dodecicosidodecahedron',
  '10/3.3.10/3.3/2': 'Great icosihemidodecahedron',
  '10/3.5/2.10/3.5/3': 'Great dodecahemidodecahedron',
};

/** Canonical form of a cyclic configuration: min over rotations and reversals. */
function canonicalCycle(parts: string[]): string {
  // compare faces numerically (n, then d), so the cycle reads from its
  // smallest face the conventional way: 3.10.10, not 10.10.3
  const val = (s: string) => {
    const [n, d] = s.split('/').map(Number);
    return [n!, d ?? 1] as const;
  };
  const less = (a: string[], b: string[]) => {
    for (let i = 0; i < a.length; i++) {
      const [an, ad] = val(a[i]!);
      const [bn, bd] = val(b[i]!);
      if (an !== bn) return an < bn;
      if (ad !== bd) return ad < bd;
    }
    return false;
  };
  let best: string[] | null = null;
  for (const seq of [parts, [...parts].reverse()]) {
    for (let k = 0; k < seq.length; k++) {
      const s = [...seq.slice(k), ...seq.slice(0, k)];
      if (best === null || less(s, best)) best = s;
    }
  }
  return (best ?? []).join('.');
}
const NAME_LOOKUP = new Map<string, string>(
  Object.entries(NAMES).map(([cfg, name]) => {
    const m = cfg.match(/^\((.*)\)\/(\d+)$/);
    const key = m ? `(${canonicalCycle(m[1]!.split('.'))})/${m[2]}` : canonicalCycle(cfg.split('.'));
    return [key, name];
  }),
);

export function buildUniform(
  tri: StarTriangle,
  pos: PositionId,
  group: GroupElement[] = generateGroup(tri),
  /** build from an arbitrary generator instead (not uniform in general) */
  generator?: THREE.Vector3,
): UniformPolyhedron {
  const symbol = wythoffSymbol(tri, pos);
  const fail = (reason: string): UniformPolyhedron => ({
    tri, position: pos, symbol, vertices: [], faces: [], valid: false, reason,
    config: '', name: null, convex: false, V: 0, E: 0, F: 0, signature: `invalid:${tri.key}:${pos}`,
  });
  const g = generator ? generator.clone().normalize() : generatorPoint(tri, pos);
  if (!g) return fail('no generator inside the triangle');

  // vertex orbit, with a tolerant index lookup
  const vertices: THREE.Vector3[] = [];
  const indexOf = (p: THREE.Vector3): number => {
    for (let i = 0; i < vertices.length; i++) if (vertices[i]!.distanceToSquared(p) < 1e-10) return i;
    vertices.push(p.clone());
    return vertices.length - 1;
  };
  indexOf(g);
  for (const el of group) indexOf(g.clone().applyMatrix3(el.matrix));

  // one base polygon per triangle corner
  const base: THREE.Vector3[][] = [];
  for (let k = 0; k < 3; k++) {
    const Ra = reflMatrix(tri.mirrors[(k + 1) % 3]);
    const Rb = reflMatrix(tri.mirrors[(k + 2) % 3]);
    const n = tri.marks[k]!.n;
    const pts: THREE.Vector3[] = [g.clone()];
    const X = new THREE.Matrix3().identity();
    for (let step = 1; step <= 4 * n + 2; step++) {
      X.multiply(step % 2 === 1 ? Ra : Rb);
      const p = g.clone().applyMatrix3(X);
      if (p.distanceToSquared(pts[pts.length - 1]!) < 1e-10) continue; // generator on that mirror
      if (p.distanceToSquared(pts[0]!) < 1e-10) break; // closed the loop
      pts.push(p);
    }
    if (pts.length >= 3) base.push(pts);
  }
  if (base.length === 0) return fail('no faces');

  // Coxeter's two exceptions. (1) If two of the faces meeting at the
  // generator coincide — two corners tracing the same polygon through the
  // same vertex — that pair cancels. (Two corners producing the same face
  // set globally is fine; only a doubling AT a vertex cancels.) (2) A
  // compound "face" like {6/2}, two triangles traced as one hexagon, is
  // degenerate and dropped. These rules produce the rhombihexahedra and kin.
  const setKey = (poly: THREE.Vector3[]) => poly.map((p) => indexOf(p)).sort((a, b) => a - b).join(',');
  const baseKeys = base.map(setKey);
  const live = base.map((_, k) => !baseKeys.some((key, j) => j !== k && key === baseKeys[k]));

  // copy every surviving base polygon by every group element, de-duplicating
  const faces: Face[] = [];
  const seen = new Set<string>();
  base.forEach((poly, corner) => {
    if (!live[corner]) return;
    const d0 = polygonDensity(poly);
    const d = d0 > poly.length / 2 ? poly.length - d0 : Math.max(1, d0);
    if (gcd(poly.length, d) !== 1) return;
    for (const el of group) {
      const idx = poly.map((p) => indexOf(p.clone().applyMatrix3(el.matrix)));
      if (new Set(idx).size !== idx.length) continue;
      const m = idx.indexOf(Math.min(...idx));
      const fwd = [...idx.slice(m), ...idx.slice(0, m)];
      const rev = [fwd[0]!, ...fwd.slice(1).reverse()];
      const key = (fwd[1]! < rev[1]! ? fwd : rev).join(',');
      if (seen.has(key)) continue;
      seen.add(key);
      faces.push({ idx, n: idx.length, d });
    }
  });
  if (faces.length === 0) return fail('all faces cancel');

  // every edge must border exactly two faces
  const edgeCount = new Map<string, number>();
  for (const f of faces) {
    for (let i = 0; i < f.n; i++) {
      const a = f.idx[i]!;
      const b = f.idx[(i + 1) % f.n]!;
      const k = a < b ? `${a},${b}` : `${b},${a}`;
      edgeCount.set(k, (edgeCount.get(k) ?? 0) + 1);
    }
  }
  const V = vertices.length;
  const E = edgeCount.size;
  const F = faces.length;
  const badEdge = [...edgeCount.values()].some((c) => c !== 2);
  const flat = isFlat(vertices);

  const config = badEdge || flat ? '' : vertexConfiguration(vertices, faces);
  const name = NAME_LOOKUP.get(config) ?? null;
  const counts = new Map<string, number>();
  for (const f of faces) {
    const k = f.d === 1 ? `${f.n}` : `${f.n}/${f.d}`;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const faceSig = [...counts.entries()].sort().map(([k, c]) => `${c}x{${k}}`).join(' ');
  return {
    tri, position: pos, symbol, vertices, faces,
    valid: !badEdge && !flat,
    reason: badEdge ? 'edges shared by more than two faces (coincident faces)' : flat ? 'flat' : undefined,
    config, name,
    convex: !badEdge && !flat && isConvex(vertices, faces),
    V, E, F,
    signature: `${V}|${E}|${faceSig}|${config}`,
  };
}

function isFlat(vs: THREE.Vector3[]): boolean {
  if (vs.length < 4) return true;
  const n = new THREE.Vector3().subVectors(vs[1]!, vs[0]!).cross(new THREE.Vector3().subVectors(vs[2]!, vs[0]!));
  if (n.lengthSq() < 1e-12) return true;
  n.normalize();
  const d = n.dot(vs[0]!);
  return vs.every((v) => Math.abs(n.dot(v) - d) < 1e-7);
}

function isConvex(vs: THREE.Vector3[], faces: Face[]): boolean {
  for (const f of faces) {
    if (f.d !== 1) return false;
    const pts = f.idx.map((i) => vs[i]!);
    const c = pts.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(pts.length);
    if (c.length() < 1e-6) return false; // face through the center
    const nrm = c.clone().normalize();
    const h = nrm.dot(c);
    if (vs.some((v) => nrm.dot(v) > h + 1e-7)) return false;
  }
  return true;
}

/**
 * Faces around vertex 0, in order, in Coxeter's notation. A face crossed in
 * the opposite rotational sense to its neighbors is "retrograde" and written
 * n/(n−d) — so 3/2 is a triangle doubling back. A vertex figure that winds
 * k > 1 times round the vertex is written (…)/k.
 */
function vertexConfiguration(vs: THREE.Vector3[], faces: Face[]): string {
  const at = faces.filter((f) => f.idx.includes(0));
  if (at.length < 3) return '';
  const nbrs = (f: Face) => {
    const i = f.idx.indexOf(0);
    return [f.idx[(i + f.n - 1) % f.n]!, f.idx[(i + 1) % f.n]!];
  };
  // walk the faces around vertex 0 across shared edges
  const order: { face: Face; from: number; to: number }[] = [];
  let face = at[0]!;
  let [from, to] = nbrs(face) as [number, number];
  for (let guard = 0; guard < at.length + 1; guard++) {
    order.push({ face, from: from!, to: to! });
    const next = at.find((f) => f !== face && nbrs(f).includes(to!));
    if (!next) return '';
    const [a, b] = nbrs(next);
    from = to!;
    to = a === to ? b! : a!;
    face = next;
    if (face === order[0]!.face) break;
  }
  if (order.length !== at.length) return '';

  // signed angle of each face at the vertex, seen from outside along v0
  const g = vs[0]!.clone().normalize();
  const e1 = new THREE.Vector3().subVectors(vs[order[0]!.from]!, g).addScaledVector(g, -vs[order[0]!.from]!.clone().sub(g).dot(g)).normalize();
  const e2 = new THREE.Vector3().crossVectors(g, e1);
  const ang = (v: THREE.Vector3) => {
    const t = new THREE.Vector3().subVectors(v, g);
    return Math.atan2(t.dot(e2), t.dot(e1));
  };
  const steps = order.map(({ from: a, to: b }) => {
    let s = ang(vs[b]!) - ang(vs[a]!);
    while (s > Math.PI) s -= 2 * Math.PI;
    while (s <= -Math.PI) s += 2 * Math.PI;
    return s;
  });
  // A face through the center (a "hemi" face) has no outside, so it is never
  // retrograde and takes no part in choosing the orientation.
  const hemi = order.map(({ face }) => {
    const c = face.idx.reduce((a, i) => a.add(vs[i]!), new THREE.Vector3());
    return c.lengthSq() < 1e-10;
  });
  const label = (flip: number) =>
    canonicalCycle(
      order.map((o, i) => {
        const { n, d } = o.face;
        const dd = hemi[i] || Math.sign(steps[i]!) * flip >= 0 ? d : n - d;
        return dd === 1 ? `${n}` : `${n}/${dd}`;
      }),
    );
  // orientation: let the larger faces read forward; break ties by taking the
  // lexically smaller form, so a polyhedron always gets the same name
  const score = order.reduce((acc, o, i) => acc + (hemi[i] ? 0 : Math.sign(steps[i]!) * o.face.n), 0);
  const fwd = label(1);
  const bwd = label(-1);
  const cyc = score > 0 ? fwd : score < 0 ? bwd : fwd < bwd ? fwd : bwd;
  const winding = Math.round(Math.abs(steps.reduce((a, b) => a + b, 0)) / (2 * Math.PI));
  return winding > 1 ? `(${cyc})/${winding}` : cyc;
}

/* ------------------------------------------------------------------ */
/* the catalog                                                         */
/* ------------------------------------------------------------------ */

export const POSITIONS: PositionId[] = ['A', 'B', 'C', 'AB', 'AC', 'BC', 'I'];

export interface CatalogEntry extends UniformPolyhedron {
  /** other Wythoff symbols that build the same polyhedron */
  alsoFrom: string[];
}

let catalogCache: CatalogEntry[] | null = null;

/** Every distinct uniform polyhedron the reflective Wythoff construction makes. */
export function uniformCatalog(): CatalogEntry[] {
  if (catalogCache) return catalogCache;
  const bySig = new Map<string, CatalogEntry>();
  for (const tri of allSchwarzTriangles()) {
    const group = generateGroup(tri);
    for (const pos of POSITIONS) {
      const poly = buildUniform(tri, pos, group);
      if (!poly.valid) continue;
      const prev = bySig.get(poly.signature);
      if (prev) prev.alsoFrom.push(poly.symbol);
      else bySig.set(poly.signature, { ...poly, alsoFrom: [] });
    }
  }
  catalogCache = [...bySig.values()];
  return catalogCache;
}
