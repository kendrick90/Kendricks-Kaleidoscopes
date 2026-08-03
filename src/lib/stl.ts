/**
 * stl.ts — minimal ASCII STL export for triangle geometry.
 * The generated solids are watertight convex hulls, so they slice cleanly.
 */
import * as THREE from 'three';

/**
 * Serialize a BufferGeometry (indexed or not) to ASCII STL.
 * @param scale multiply the unit-sphere model up to printable size (mm).
 */
export function geometryToSTL(geometry: THREE.BufferGeometry, name = 'polyhedron', scale = 40): string {
  const geom = geometry.index ? geometry.toNonIndexed() : geometry;
  const pos = geom.getAttribute('position') as THREE.BufferAttribute;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const n = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();

  const lines: string[] = [`solid ${name}`];
  for (let i = 0; i < pos.count; i += 3) {
    a.fromBufferAttribute(pos, i).multiplyScalar(scale);
    b.fromBufferAttribute(pos, i + 1).multiplyScalar(scale);
    c.fromBufferAttribute(pos, i + 2).multiplyScalar(scale);
    ab.subVectors(b, a);
    ac.subVectors(c, a);
    n.crossVectors(ab, ac).normalize();
    lines.push(
      `  facet normal ${n.x.toExponential(6)} ${n.y.toExponential(6)} ${n.z.toExponential(6)}`,
      '    outer loop',
      `      vertex ${a.x.toExponential(6)} ${a.y.toExponential(6)} ${a.z.toExponential(6)}`,
      `      vertex ${b.x.toExponential(6)} ${b.y.toExponential(6)} ${b.z.toExponential(6)}`,
      `      vertex ${c.x.toExponential(6)} ${c.y.toExponential(6)} ${c.z.toExponential(6)}`,
      '    endloop',
      '  endfacet',
    );
  }
  lines.push(`endsolid ${name}`);
  return lines.join('\n');
}

/** Trigger a browser download of the given text. */
export function downloadText(text: string, filename: string): void {
  const blob = new Blob([text], { type: 'model/stl' });
  const url = URL.createObjectURL(blob);
  const aEl = document.createElement('a');
  aEl.href = url;
  aEl.download = filename;
  aEl.click();
  URL.revokeObjectURL(url);
}
