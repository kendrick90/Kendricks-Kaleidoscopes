/**
 * wythoff.ts — the mathematical core of the site.
 *
 * Builds Schwarz triangles on the unit sphere, generates the associated
 * reflection (triangle) group, and computes vertex orbits for the Wythoff
 * construction of uniform polyhedra.
 *
 * All points live on the unit sphere; all mirrors are planes through the
 * origin, represented by their unit normals.
 */
import * as THREE from 'three';

const EPS = 1e-9;
const MATCH_EPS = 1e-6;

export interface SchwarzTriangle {
  p: number;
  q: number;
  r: number;
  /** Triangle corners on the unit sphere. verts[0] has angle π/p, etc. */
  verts: [THREE.Vector3, THREE.Vector3, THREE.Vector3];
  /**
   * Mirror plane unit normals. mirrors[i] is the plane through the two
   * corners OTHER than verts[i], oriented so dot(verts[i], mirrors[i]) > 0.
   * The fundamental domain is { x : dot(x, n_i) >= 0 for all i }.
   */
  mirrors: [THREE.Vector3, THREE.Vector3, THREE.Vector3];
  /** Order of the full reflection group (4/spherical-excess-fraction). */
  groupOrder: number;
}

/** Reflect x across the plane through the origin with unit normal n. */
export function reflect(x: THREE.Vector3, n: THREE.Vector3): THREE.Vector3 {
  return x.clone().addScaledVector(n, -2 * x.dot(n));
}

/**
 * Construct the Schwarz triangle (p q r): a spherical triangle with angles
 * π/p, π/q, π/r. Requires 1/p + 1/q + 1/r > 1 (the spherical condition).
 *
 * Side lengths come from the spherical law of cosines for angles:
 *   cos a = (cos α + cos β · cos γ) / (sin β · sin γ)
 * where side a (arc BC) is opposite the angle α at corner A.
 */
export function schwarzTriangle(p: number, q: number, r: number): SchwarzTriangle {
  const al = Math.PI / p; // angle at A
  const be = Math.PI / q; // angle at B
  const ga = Math.PI / r; // angle at C
  if (al + be + ga <= Math.PI + EPS) {
    throw new Error(`(${p} ${q} ${r}) is not spherical: 1/p + 1/q + 1/r must exceed 1`);
  }

  // arc lengths of the sides opposite each corner
  const cosB_side = (Math.cos(be) + Math.cos(ga) * Math.cos(al)) / (Math.sin(ga) * Math.sin(al)); // side b = arc CA
  const cosC_side = (Math.cos(ga) + Math.cos(al) * Math.cos(be)) / (Math.sin(al) * Math.sin(be)); // side c = arc AB
  const b = Math.acos(THREE.MathUtils.clamp(cosB_side, -1, 1));
  const c = Math.acos(THREE.MathUtils.clamp(cosC_side, -1, 1));

  // Place A at the north pole, B in the xz-plane, C rotated by the angle α at A.
  const A = new THREE.Vector3(0, 0, 1);
  const B = new THREE.Vector3(Math.sin(c), 0, Math.cos(c));
  const C = new THREE.Vector3(Math.sin(b) * Math.cos(al), Math.sin(b) * Math.sin(al), Math.cos(b));

  const mirrorOpposite = (vi: THREE.Vector3, va: THREE.Vector3, vb: THREE.Vector3): THREE.Vector3 => {
    const n = new THREE.Vector3().crossVectors(va, vb).normalize();
    if (n.dot(vi) < 0) n.negate();
    return n;
  };

  const mirrors: [THREE.Vector3, THREE.Vector3, THREE.Vector3] = [
    mirrorOpposite(A, B, C),
    mirrorOpposite(B, C, A),
    mirrorOpposite(C, A, B),
  ];

  // group order = sphere area / triangle area = 4π / (α + β + γ − π)
  const excess = al + be + ga - Math.PI;
  const groupOrder = Math.round((4 * Math.PI) / excess);

  return { p, q, r, verts: [A, B, C], mirrors, groupOrder };
}

/**
 * Fold an arbitrary point on the sphere into the fundamental domain by
 * repeatedly reflecting across any mirror it lies "behind". Because the
 * mirrors bound a fundamental domain of a finite reflection group, this
 * terminates.
 */
export function foldIntoDomain(x: THREE.Vector3, tri: SchwarzTriangle): THREE.Vector3 {
  const y = x.clone().normalize();
  for (let iter = 0; iter < 200; iter++) {
    let moved = false;
    for (const n of tri.mirrors) {
      const d = y.dot(n);
      if (d < -1e-12) {
        y.addScaledVector(n, -2 * d);
        moved = true;
      }
    }
    if (!moved) break;
  }
  return y;
}

function containsPoint(list: THREE.Vector3[], p: THREE.Vector3): boolean {
  for (const q of list) {
    if (q.distanceToSquared(p) < MATCH_EPS) return true;
  }
  return false;
}

/**
 * Orbit of a generator point under the reflection group: breadth-first
 * closure under the three generating mirror reflections.
 */
export function orbit(gen: THREE.Vector3, tri: SchwarzTriangle, maxPoints = 1000): THREE.Vector3[] {
  const start = gen.clone().normalize();
  const pts: THREE.Vector3[] = [start];
  const queue: THREE.Vector3[] = [start];
  while (queue.length > 0 && pts.length < maxPoints) {
    const x = queue.pop()!;
    for (const n of tri.mirrors) {
      const y = reflect(x, n);
      if (!containsPoint(pts, y)) {
        pts.push(y);
        queue.push(y);
      }
    }
  }
  return pts;
}

export interface GroupElement {
  matrix: THREE.Matrix3;
  /** +1 for rotations (even word length), −1 for reflections (odd). */
  parity: 1 | -1;
  /**
   * Shortest word length in the generating reflections. Physically: how many
   * mirror bounces light takes to reach your eye from this image.
   */
  depth: number;
}

function reflectionMatrix(n: THREE.Vector3): THREE.Matrix3 {
  // I − 2 n nᵀ
  const m = new THREE.Matrix3();
  m.set(
    1 - 2 * n.x * n.x, -2 * n.x * n.y, -2 * n.x * n.z,
    -2 * n.y * n.x, 1 - 2 * n.y * n.y, -2 * n.y * n.z,
    -2 * n.z * n.x, -2 * n.z * n.y, 1 - 2 * n.z * n.z,
  );
  return m;
}

function matricesEqual(a: THREE.Matrix3, b: THREE.Matrix3): boolean {
  const ae = a.elements;
  const be = b.elements;
  for (let i = 0; i < 9; i++) {
    if (Math.abs(ae[i]! - be[i]!) > 1e-5) return false;
  }
  return true;
}

/**
 * Generate the full reflection group as explicit 3×3 matrices (with parity
 * and depth), by breadth-first search over words in the three generating
 * reflections — BFS so that `depth` is the true shortest word length.
 * elements[0] is always the identity. Order ≤ 120 for the polyhedral groups,
 * 4n for dihedral (2 2 n).
 */
export function generateGroup(tri: SchwarzTriangle): GroupElement[] {
  const gens = tri.mirrors.map(reflectionMatrix);
  const identity = new THREE.Matrix3().identity();
  const elements: GroupElement[] = [{ matrix: identity, parity: 1, depth: 0 }];
  const queue: GroupElement[] = [...elements];
  // run to closure: the finite reflection groups have order ≤ 120 (dihedral
  // 4n ≤ 96 here); area-based groupOrder is wrong for star triangles, which
  // cover the sphere several times
  while (queue.length > 0 && elements.length <= 240) {
    const g = queue.shift()!;
    for (const gen of gens) {
      const m = new THREE.Matrix3().multiplyMatrices(gen, g.matrix);
      if (!elements.some((e) => matricesEqual(e.matrix, m))) {
        const el: GroupElement = { matrix: m, parity: (g.parity * -1) as 1 | -1, depth: g.depth + 1 };
        elements.push(el);
        queue.push(el);
      }
    }
  }
  return elements;
}

/** The seven Wythoff generator positions inside a Schwarz triangle. */
export type PositionId = 'A' | 'B' | 'C' | 'AB' | 'AC' | 'BC' | 'I';

export interface WythoffPosition {
  id: PositionId;
  /** Wythoff symbol, e.g. "2 3 | 5". */
  symbol: string;
  /** Conventional name of the resulting polyhedron, when it has one. */
  name: string;
  point: THREE.Vector3;
  degenerate: boolean;
}

/**
 * Point on the line of intersection of two planes through the origin,
 * normalized to the sphere and sign-chosen to lie in the fundamental domain.
 */
function planeIntersectionPoint(n1: THREE.Vector3, n2: THREE.Vector3, tri: SchwarzTriangle): THREE.Vector3 {
  const dir = new THREE.Vector3().crossVectors(n1, n2).normalize();
  // choose the hemisphere that lies inside the fundamental domain
  const inDomain = (v: THREE.Vector3) => tri.mirrors.every((m) => v.dot(m) > -1e-7);
  if (inDomain(dir)) return dir;
  const neg = dir.clone().negate();
  if (inDomain(neg)) return neg;
  // numerical fallback: fold it in
  return foldIntoDomain(dir, tri);
}

/**
 * Compute all seven Wythoff generator positions:
 *  - the 3 triangle corners            →  p | q r   (regular & quasiregular)
 *  - 3 edge points equidistant from
 *    the two mirrors that flank them   →  p q | r   (truncations)
 *  - the incenter, equidistant from
 *    all three mirrors                 →  p q r |   (omnitruncation)
 */
export function wythoffPositions(tri: SchwarzTriangle): WythoffPosition[] {
  const [A, B, C] = tri.verts;
  const [mA, mB, mC] = tri.mirrors;
  const { p, q, r } = tri;

  // Edge point on the arc between corners i and j: it lies ON the mirror
  // opposite corner k, and is equidistant from the other two mirrors.
  // Two linear conditions → intersection line of two planes:
  //   x · n_k = 0   and   x · (n_i − n_j) = 0.
  const edgePoint = (nk: THREE.Vector3, ni: THREE.Vector3, nj: THREE.Vector3) =>
    planeIntersectionPoint(nk, new THREE.Vector3().subVectors(ni, nj), tri);

  // Incenter: x · (n_A − n_B) = 0 and x · (n_B − n_C) = 0.
  const incenter = planeIntersectionPoint(
    new THREE.Vector3().subVectors(mA, mB),
    new THREE.Vector3().subVectors(mB, mC),
    tri,
  );

  const names = positionNames(tri);

  return [
    { id: 'A', symbol: `${p} | ${q} ${r}`, name: names.A, point: A.clone(), degenerate: isDegeneratePos(tri, 'A') },
    { id: 'B', symbol: `${q} | ${r} ${p}`, name: names.B, point: B.clone(), degenerate: isDegeneratePos(tri, 'B') },
    { id: 'C', symbol: `${r} | ${p} ${q}`, name: names.C, point: C.clone(), degenerate: isDegeneratePos(tri, 'C') },
    { id: 'AB', symbol: `${p} ${q} | ${r}`, name: names.AB, point: edgePoint(mC, mA, mB), degenerate: isDegeneratePos(tri, 'AB') },
    { id: 'AC', symbol: `${p} ${r} | ${q}`, name: names.AC, point: edgePoint(mB, mA, mC), degenerate: isDegeneratePos(tri, 'AC') },
    { id: 'BC', symbol: `${q} ${r} | ${p}`, name: names.BC, point: edgePoint(mA, mB, mC), degenerate: isDegeneratePos(tri, 'BC') },
    { id: 'I', symbol: `${p} ${q} ${r} |`, name: names.I, point: incenter, degenerate: false },
  ];
}

/** Dihedral (2 2 n) triangles put some generators in degenerate (flat) positions. */
function isDegeneratePos(tri: SchwarzTriangle, id: PositionId): boolean {
  const twos = [tri.p, tri.q, tri.r].filter((v) => v === 2).length;
  if (twos < 2) return false; // polyhedral groups: all 7 positions are honest polyhedra
  // (2 2 n): corners and the edge between the two right angles collapse flat
  const flat: Record<string, boolean> = { A: true, B: true, C: true, AB: true, AC: false, BC: false, I: false };
  // which corners are the right angles depends on where n sits; corner orbits
  // are flat polygons or antipodal pairs in every case, so corners are always degenerate here.
  if (id === 'AB' || id === 'AC' || id === 'BC') {
    // the degenerate edge is the one between the two π/2 corners
    const pairs: Record<'AB' | 'AC' | 'BC', [number, number]> = { AB: [tri.p, tri.q], AC: [tri.p, tri.r], BC: [tri.q, tri.r] };
    const [a, b] = pairs[id];
    return a === 2 && b === 2;
  }
  return flat[id] ?? false;
}

function positionNames(tri: SchwarzTriangle): Record<PositionId, string> {
  const key = `${tri.p},${tri.q},${tri.r}`;
  const tables: Record<string, Record<PositionId, string>> = {
    '2,3,3': {
      A: 'Octahedron (tetratetrahedron)',
      B: 'Tetrahedron',
      C: 'Tetrahedron (dual)',
      AB: 'Truncated tetrahedron',
      AC: 'Truncated tetrahedron (dual)',
      BC: 'Cuboctahedron (rhombitetratetrahedron)',
      I: 'Truncated octahedron',
    },
    '2,3,4': {
      A: 'Cuboctahedron',
      B: 'Cube',
      C: 'Octahedron',
      AB: 'Truncated cube',
      AC: 'Truncated octahedron',
      BC: 'Rhombicuboctahedron',
      I: 'Truncated cuboctahedron',
    },
    '2,3,5': {
      A: 'Icosidodecahedron',
      B: 'Dodecahedron',
      C: 'Icosahedron',
      AB: 'Truncated dodecahedron',
      AC: 'Truncated icosahedron',
      BC: 'Rhombicosidodecahedron',
      I: 'Truncated icosidodecahedron',
    },
  };
  if (tables[key]) return tables[key];
  // dihedral (2 2 n)
  const n = Math.max(tri.p, tri.q, tri.r);
  return {
    A: 'Degenerate (flat polygon)',
    B: 'Degenerate (flat polygon)',
    C: 'Degenerate (antipodal pair)',
    AB: `Degenerate (flat ${2 * n}-gon)`,
    AC: `${n}-gonal prism`,
    BC: `${n}-gonal prism`,
    I: `${2 * n}-gonal prism`,
  };
}

/** The symmetry groups offered in the explorer UI. */
export const TRIANGLE_CHOICES = [
  { key: '2,3,3', label: '(2 3 3) — tetrahedral, order 24', p: 2, q: 3, r: 3 },
  { key: '2,3,4', label: '(2 3 4) — octahedral, order 48', p: 2, q: 3, r: 4 },
  { key: '2,3,5', label: '(2 3 5) — icosahedral, order 120', p: 2, q: 3, r: 5 },
  { key: '2,2,n', label: '(2 2 n) — dihedral, order 4n', p: 2, q: 2, r: 0 /* n from UI */ },
] as const;
