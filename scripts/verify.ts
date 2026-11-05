/**
 * verify.ts — check the site's polyhedron math. Run with `npm run verify`.
 *
 *  1. Schwarz triangles: exactly 44, with densities matching Coxeter's list.
 *  2. Uniformity: every catalog polyhedron has equal edges, regular planar
 *     faces whose measured star type matches its label, and identical
 *     vertices.
 *  3. Reference: names, V/E/F, Wythoff symbols and vertex configurations of
 *     all 56 match an independent table (scripts/uniform-reference.txt,
 *     transcribed from the standard list of uniform polyhedra).
 */
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { allSchwarzTriangles, uniformCatalog } from '../src/lib/uniform';

let failures = 0;
const fail = (msg: string) => {
  failures++;
  console.log('  ✗ ' + msg);
};

// 1. Schwarz triangles and densities (Coxeter's table)
const DENSITIES: Record<string, number> = {
  '2,3,3': 1, '3/2,3,3': 2, '3/2,2,3': 3, '3/2,3/2,2': 5, '3/2,3/2,3/2': 6,
  '2,3,4': 1, '3/2,4,4': 2, '4/3,3,4': 4, '3/2,2,4': 5, '4/3,2,3': 7, '4/3,3/2,2': 11, '4/3,4/3,3/2': 14,
  '2,3,5': 1, '3/2,5,5': 2, '5/2,3,3': 2, '2,5/2,5': 3, '5/3,3,5': 4, '3/2,3,5': 6, '5/2,5/2,5/2': 6,
  '5/4,5,5': 6, '2,5/2,3': 7, '3/2,5/2,5': 8, '5/3,2,5': 9, '5/3,5/2,3': 10, '5/4,3,5': 10, '3/2,2,5': 11,
  '5/3,2,3': 13, '3/2,5/2,5/2': 14, '5/4,3,3': 14, '5/4,5/2,3': 16, '3/2,2,5/2': 17, '3/2,5/3,3': 18,
  '5/3,5/3,5/2': 18, '5/4,2,3': 19, '5/4,2,5/2': 21, '3/2,3/2,5/2': 22, '3/2,5/3,2': 23, '3/2,5/3,5/3': 26,
  '5/4,5/3,2': 27, '5/4,3/2,2': 29, '5/4,3/2,5/3': 32, '5/4,3/2,3/2': 34, '5/4,5/4,3/2': 38, '5/4,5/4,5/4': 42,
};
console.log('Schwarz triangles');
const tris = allSchwarzTriangles();
if (tris.length !== 44) fail(`expected 44 triangles, found ${tris.length}`);
for (const t of tris) {
  if (DENSITIES[t.key] === undefined) fail(`unexpected triangle (${t.key})`);
  else if (DENSITIES[t.key] !== t.density) fail(`(${t.key}) density ${t.density}, expected ${DENSITIES[t.key]}`);
}

// 2. uniformity
console.log('Uniformity');
const cat = uniformCatalog();
for (const c of cat) {
  const vs = c.vertices;
  const lens: number[] = [];
  for (const f of c.faces) for (let i = 0; i < f.n; i++) lens.push(vs[f.idx[i]!]!.distanceTo(vs[f.idx[(i + 1) % f.n]!]!));
  if ((Math.max(...lens) - Math.min(...lens)) / Math.max(...lens) > 1e-6) fail(`${c.name}: unequal edges`);
  for (const f of c.faces) {
    const pts = f.idx.map((i) => vs[i]!);
    const cen = pts.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(f.n);
    const r = pts.map((p) => p.distanceTo(cen));
    const e = pts[0]!.distanceTo(pts[1]!);
    const dTrue = Math.round((f.n * Math.asin(Math.min(1, e / (2 * r[0]!)))) / Math.PI);
    if (Math.max(...r) - Math.min(...r) > 1e-6 || dTrue !== f.d) {
      fail(`${c.name}: face {${f.n}/${f.d}} is not regular as labeled`);
      break;
    }
  }
  const deg = new Array(vs.length).fill(0);
  for (const f of c.faces) for (const i of f.idx) deg[i]++;
  if (new Set(deg).size !== 1) fail(`${c.name}: vertices differ`);
}

// 3. reference table
console.log('Reference table');
const ref = readFileSync('scripts/uniform-reference.txt', 'utf8') // run from the repo root (npm run verify)
  .trim()
  .split('\n')
  .map((l) => {
    const [name, sym, cfg, V, E, F] = l.split(' ~ ').map((s) => s.trim());
    return { name: name!, sym: sym!, cfg: cfg!, V: +V!, E: +E!, F: +F! };
  });
const normSym = (s: string) => s.split('|').map((side) => side.trim().split(/\s+/).filter(Boolean).sort().join(' ')).join(' | ');
const splitCfg = (c: string) => {
  const m = c.match(/^\((.*)\)\/(\d+)$/);
  return { parts: (m ? m[1]! : c).split('.'), dens: m ? +m[2]! : 1 };
};
const sameCycle = (a: string[], b: string[]) => {
  if (a.length !== b.length) return false;
  const s = b.join('.');
  for (const seq of [a, [...a].reverse()])
    for (let k = 0; k < seq.length; k++) if ([...seq.slice(k), ...seq.slice(0, k)].join('.') === s) return true;
  return false;
};
const matched = new Set<string>();
for (const r of ref) {
  const cands = cat.filter(
    (c) => c.V === r.V && c.E === r.E && c.F === r.F && [c.symbol, ...c.alsoFrom].some((s) => normSym(s) === normSym(r.sym)),
  );
  if (cands.length !== 1) {
    fail(`${r.name}: ${cands.length} matches`);
    continue;
  }
  const c = cands[0]!;
  matched.add(c.signature);
  if (c.name !== r.name) fail(`${r.name}: named "${c.name}"`);
  const a = splitCfg(c.config);
  const b = splitCfg(r.cfg);
  if (a.dens !== b.dens || !sameCycle(a.parts, b.parts)) fail(`${r.name}: config ${c.config}, expected ${r.cfg}`);
}
for (const c of cat) if (!matched.has(c.signature)) fail(`extra polyhedron ${c.name ?? c.config} (${c.symbol})`);

console.log(failures === 0 ? `\nAll checks pass: ${tris.length} triangles, ${cat.length} polyhedra.` : `\n${failures} failure(s).`);
process.exit(failures === 0 ? 0 : 1);
