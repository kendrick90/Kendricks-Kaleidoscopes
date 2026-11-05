/**
 * mirrors.ts — turn a Schwarz triangle into laser-ready mirror panels.
 *
 * A polyhedral kaleidoscope built on the triangle (p q r) has three planar
 * mirror panels, one in each mirror plane. Panel i (opposite corner i) is a
 * wedge whose apex sits where the three mirror planes meet:
 *
 *   - its two straight edges run from the apex toward the OTHER two triangle
 *     corners, so its apex angle equals the triangle's SIDE ARC between them;
 *   - along each straight edge (a "seam") it meets another panel at the
 *     dihedral angle θ = π/n — the Schwarz angle at the corner the seam
 *     points at;
 *   - its outer end is cut along the viewing sphere (arc) or straight across;
 *   - the tip is truncated to leave an object-cell window at the small end.
 *
 * Sheet thickness (second-surface acrylic mirror)
 * -----------------------------------------------
 * Acrylic mirror is silvered on the BACK: you look through clear acrylic at
 * the silver. So the silvered planes are the true mirrors, and they are what
 * must meet exactly on each seam line; each sheet's acrylic lies on the cell
 * side of its silver. Near a seam the two sheets would then overlap, so at
 * every seam one panel ("A") runs to the seam line and the other ("B") stops
 * short. In the cross-section perpendicular to the seam:
 *
 *   B is trimmed back from the seam by   s₀ = t·cot(θ/2)
 *   (exactly where B's inner corner lands on A's inner face; B's exposed
 *   end is the bright line you see along acrylic seams), and
 *
 *   B's tabs cross A's thickness at angle θ, sweeping a slot of width
 *   w = t·cot(θ/2) in A, starting at the seam line.
 *
 * (s₀ and w coincide: both are t(1 + cos θ)/sin θ.) The slotted strip of A
 * lies right behind B's end, so the joinery costs no visible mirror. Panels
 * cycle roles — each is "A" on one seam and "B" on the other — so all three
 * follow the same pattern.
 *
 * Joint styles:
 *   tabs    — B has tabs; A has a flange past the seam with closed slots
 *   fingers — B has fingers; A has open notches at its edge
 *   plain   — no joinery: A to the seam, B trimmed by s₀ (tape or glue)
 *
 * Exports: SVG (print/cut at 100%, cut lines red hairline, notes blue) and
 * DXF R12 (LINE/ARC on layer CUT, TEXT on layer NOTES), units mm. Every panel
 * is drawn as seen from its MIRROR side — the side facing into the scope —
 * so cut with the mirror side up.
 */
import type { SchwarzTriangle } from './wythoff';

export type JointStyle = 'tabs' | 'fingers' | 'plain';

export interface PanelEdge {
  /** corner label this seam points toward (A/B/C) */
  toward: string;
  /** the OTHER panel met along this seam */
  meets: string;
  /** dihedral angle between the two mirror planes, degrees */
  dihedralDeg: number;
  /** symmetric miter bevel for each pane (zero-thickness glass), degrees */
  bevelDeg: number;
}

export interface PanelSpec {
  name: string; // 'A' | 'B' | 'C'
  /** apex (wedge) angle of the flat panel, radians */
  apexAngle: number;
  /** edges[0]: seam where this panel is the slotted/full "A" side;
   *  edges[1]: seam where it is the trimmed/tabbed "B" side */
  edges: [PanelEdge, PanelEdge];
  /** true if edges[0] must be drawn on the RIGHT to show the mirror side */
  flip: boolean;
}

export interface TemplateOptions {
  /** radial mirror length from the apex, mm */
  mirrorLength: number;
  /** truncate the tip at this radial distance, mm (0 = razor tip) */
  tipCut: number;
  /** outer end: arc of the viewing sphere, or straight chord */
  capStyle: 'sphere' | 'straight';
  joint: JointStyle;
  /** sheet thickness, mm (0 = idealized, zero-thickness mirrors) */
  thickness: number;
  /** extra room in slots and notches for laser kerf and fit, mm */
  clearance: number;
  /** tab length along the seam, mm (tabs style) */
  tabLength: number;
}

export const DEFAULT_TEMPLATE_OPTIONS: TemplateOptions = {
  mirrorLength: 150,
  tipCut: 30,
  capStyle: 'sphere',
  joint: 'tabs',
  thickness: 3,
  clearance: 0.1,
  tabLength: 8,
};

const LABELS = ['A', 'B', 'C'] as const;

/* ------------------------------------------------------------------ */
/* panel specs                                                         */
/* ------------------------------------------------------------------ */

type V3 = { x: number; y: number; z: number };
const dot3 = (a: V3, b: V3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross3 = (a: V3, b: V3): V3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});

/** Compute the three panels' angular data from the triangle. */
export function panelSpecs(tri: SchwarzTriangle): PanelSpec[] {
  const marks = [tri.p, tri.q, tri.r];
  const specs: PanelSpec[] = [];
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3;
    const k = (i + 2) % 3;
    const vj = tri.verts[j]!;
    const vk = tri.verts[k]!;
    const apexAngle = Math.acos(Math.max(-1, Math.min(1, dot3(vj, vk))));
    const edge = (t: number, other: number): PanelEdge => {
      const dihedral = 180 / marks[t]!;
      return { toward: LABELS[t]!, meets: `panel ${LABELS[other]!}`, dihedralDeg: dihedral, bevelDeg: dihedral / 2 };
    };
    // Seen from inside the cell (from the +n side, looking along −n, with
    // "up" along the wedge bisector), is corner k on the right?
    const n = tri.mirrors[i]!;
    const up = { x: vj.x + vk.x, y: vj.y + vk.y, z: vj.z + vk.z };
    const right = cross3({ x: -n.x, y: -n.y, z: -n.z }, up);
    const kOnRight = dot3(vk, right) > 0;
    // panel i's seam toward j is shared with panel k (i is "A" there);
    // its seam toward k is shared with panel j (i is "B" there)
    specs.push({ name: LABELS[i]!, apexAngle, edges: [edge(j, k), edge(k, j)], flip: !kOnRight });
  }
  return specs;
}

/* ------------------------------------------------------------------ */
/* 2D contour geometry                                                 */
/* ------------------------------------------------------------------ */

type P = [number, number];

/** A closed contour: straight segments, plus an optional arc about a center. */
interface Seg {
  to: P;
  /** if set, this segment is a counter-clockwise arc about `arc.c` */
  arc?: { c: P; r: number };
}
interface Contour {
  start: P;
  segs: Seg[];
}
interface Label {
  at: P;
  size: number;
  text: string;
  anchor?: 'start' | 'middle' | 'end';
  /** rotation in degrees, counter-clockwise (y-up) */
  rot?: number;
}

/** Per-seam joint numbers, shared by both panels on that seam. */
interface SeamJoint {
  dihedral: number; // radians
  /** trim of the B side = slot width in the A side, mm */
  s0: number;
  /** tab / slot intervals along the seam, as distances from the apex, mm */
  tabs: [number, number][];
}

function seamJoint(dihedralDeg: number, opts: TemplateOptions): SeamJoint {
  const th = (dihedralDeg * Math.PI) / 180;
  const t = opts.thickness;
  const s0 = t > 0 ? t / Math.tan(th / 2) : 0;
  const tabs: [number, number][] = [];
  if (opts.joint !== 'plain' && t > 0) {
    // keep joinery clear of the tip window and the outer end
    const margin = 4 + 2 * t + s0;
    const lo = opts.tipCut + margin;
    const hi = opts.mirrorLength - margin;
    const span = hi - lo;
    if (span > 4) {
      const pitchWanted = opts.joint === 'tabs' ? Math.max(3 * opts.tabLength, 18) : Math.max(2 * opts.tabLength, 12);
      const n = Math.max(1, Math.round(span / pitchWanted));
      const pitch = span / n;
      const len = opts.joint === 'tabs' ? Math.min(opts.tabLength, pitch * 0.6) : pitch / 2;
      for (let k = 0; k < n; k++) {
        const c = lo + (k + 0.5) * pitch;
        tabs.push([c - len / 2, c + len / 2]);
      }
    }
  }
  return { dihedral: th, s0, tabs };
}

interface PanelGeometry {
  spec: PanelSpec;
  contours: Contour[]; // [0] = outline, rest = holes (slots)
  labels: Label[];
  joints: [SeamJoint, SeamJoint];
  warnings: string[];
}

/**
 * Build one panel in its own frame: apex at the origin, wedge bisector along
 * +y, mirror side facing the viewer.
 */
function buildPanel(spec: PanelSpec, opts: TemplateOptions): PanelGeometry {
  const h = spec.apexAngle / 2;
  const R = opts.mirrorLength;
  const rT = Math.max(0, Math.min(opts.tipCut, R * 0.8));
  const t = opts.thickness;
  const c = opts.clearance;
  const warnings: string[] = [];

  // the two seam rays; edges[0] ("A" role) goes left unless flipped
  const left: P = [-Math.sin(h), Math.cos(h)];
  const right: P = [Math.sin(h), Math.cos(h)];
  // inward normals (pointing into the panel)
  const nLeft: P = [Math.cos(h), Math.sin(h)];
  const nRight: P = [-Math.cos(h), Math.sin(h)];
  const aOnLeft = !spec.flip;

  const jA = seamJoint(spec.edges[0].dihedralDeg, opts);
  const jB = seamJoint(spec.edges[1].dihedralDeg, opts);

  // base offset of each seam edge (positive = inward from the seam line)
  const flange = Math.max(2 * t, 4) + c;
  const dA = opts.joint === 'tabs' && t > 0 ? -flange : 0;
  const dB = t > 0 ? jB.s0 + c : 0;
  const protrude = opts.joint === 'tabs' ? 1 : 0.5; // tab tips past A's back
  const notchDepth = jA.s0 + c;

  const pt = (side: 'L' | 'R', r: number, d: number): P => {
    const e = side === 'L' ? left : right;
    const nn = side === 'L' ? nLeft : nRight;
    return [r * e[0] + d * nn[0], r * e[1] + d * nn[1]];
  };
  // where an offset seam line meets the tip chord (y = rT·cos h)
  const rAtTip = (d: number) => (rT * Math.cos(h) - d * Math.sin(h)) / Math.cos(h);
  // ... and the outer end
  const rAtCap = (d: number) =>
    opts.capStyle === 'sphere' ? Math.sqrt(Math.max(0, R * R - d * d)) : (R * Math.cos(h) - d * Math.sin(h)) / Math.cos(h);

  const sideA: 'L' | 'R' = aOnLeft ? 'L' : 'R';
  const sideB: 'L' | 'R' = aOnLeft ? 'R' : 'L';
  const dOf = (side: 'L' | 'R') => (side === sideA ? dA : dB);

  /**
   * Points along one seam edge, from r0 to r1 (either direction), including
   * the joint excursions. `bumps` are [r_from, r_to, d] rectangles.
   */
  const edgeRun = (side: 'L' | 'R', r0: number, r1: number, base: number, bumps: [number, number, number][]): P[] => {
    const out: P[] = [pt(side, r0, base)];
    const asc = r1 > r0;
    const sorted = [...bumps].sort((a, b) => (asc ? a[0] - b[0] : b[0] - a[0]));
    for (const [a, b, d] of sorted) {
      const [first, second] = asc ? [a, b] : [b, a];
      out.push(pt(side, first, base), pt(side, first, d), pt(side, second, d), pt(side, second, base));
    }
    out.push(pt(side, r1, base));
    return out;
  };

  // joint features on each side
  const bumpsA: [number, number, number][] =
    opts.joint === 'fingers' && t > 0 ? jA.tabs.map(([a, b]) => [a - c, b + c, notchDepth]) : [];
  const bumpsB: [number, number, number][] =
    opts.joint !== 'plain' && t > 0 ? jB.tabs.map(([a, b]) => [a, b, -protrude]) : [];

  const dL = dOf('L');
  const dR = dOf('R');
  const tipL = pt('L', rAtTip(dL), dL);
  const tipR = pt('R', rAtTip(dR), dR);
  if (tipR[0] - tipL[0] < 1) warnings.push(`Mirror ${spec.name}: tip window closes up — increase the tip cut`);

  // outline: tip chord → up the right seam → along the outer end → down the left seam
  const segs: Seg[] = [];
  const push = (p: P) => segs.push({ to: p });
  push(tipR);
  const rightRun = edgeRun('R', rAtTip(dR), rAtCap(dR), dR, sideA === 'R' ? bumpsA : bumpsB);
  rightRun.slice(1).forEach(push);
  const capR = pt('R', rAtCap(dR), dR);
  const capL = pt('L', rAtCap(dL), dL);
  if (opts.capStyle === 'sphere') segs.push({ to: capL, arc: { c: [0, 0], r: R } });
  else push(capL);
  const leftRun = edgeRun('L', rAtCap(dL), rAtTip(dL), dL, sideA === 'L' ? bumpsA : bumpsB);
  leftRun.slice(1).forEach(push);
  void capR;
  const outline: Contour = { start: tipL, segs };

  // closed slots for the tab style: in A's flange, from the seam line across
  // the swept width w = s₀, plus clearance all round
  const holes: Contour[] = [];
  if (opts.joint === 'tabs' && t > 0) {
    for (const [a, b] of jA.tabs) {
      const corners = [
        pt(sideA, a - c, -c),
        pt(sideA, b + c, -c),
        pt(sideA, b + c, jA.s0 + c),
        pt(sideA, a - c, jA.s0 + c),
      ];
      holes.push({ start: corners[0]!, segs: [...corners.slice(1), corners[0]!].map((p) => ({ to: p })) });
    }
  }

  // annotations, written along each seam
  const fmt1 = (v: number) => (Math.round(v * 10) / 10).toString();
  const seamLabel = (side: 'L' | 'R', role: 'A' | 'B'): Label => {
    const e = role === 'A' ? spec.edges[0] : spec.edges[1];
    const j = role === 'A' ? jA : jB;
    const mid = (rT + R) / 2;
    const inset = (role === 'A' ? Math.max(0, notchDepth) : dB) + 2.5;
    const p = pt(side, mid, inset);
    const ang = (Math.atan2(side === 'L' ? left[1] : right[1], side === 'L' ? left[0] : right[0]) * 180) / Math.PI;
    const what =
      opts.joint === 'plain' || t === 0
        ? role === 'A'
          ? 'full to seam'
          : `trimmed ${fmt1(j.s0)} mm`
        : role === 'A'
          ? `${opts.joint === 'tabs' ? 'slots' : 'notches'} ${fmt1(j.s0 + 2 * c)} mm wide`
          : `${opts.joint === 'tabs' ? 'tabs' : 'fingers'}, edge trimmed ${fmt1(j.s0)} mm`;
    return {
      at: p,
      size: 2.6,
      text: `→${e.toward} · meets ${e.meets} at ${fmt1(e.dihedralDeg)}° · ${what}`,
      anchor: 'middle',
      rot: side === 'L' ? ang - 180 : ang,
    };
  };
  const labels: Label[] = [
    { at: [0, rT * Math.cos(h) + (R - rT) * 0.38], size: 5, text: `Mirror ${spec.name}`, anchor: 'middle' },
    {
      at: [0, rT * Math.cos(h) + (R - rT) * 0.38 - 5],
      size: 2.6,
      text: `apex ${fmt1((spec.apexAngle * 180) / Math.PI)}° · mirror side up`,
      anchor: 'middle',
    },
    seamLabel(sideA, 'A'),
    seamLabel(sideB, 'B'),
  ];

  return { spec, contours: [outline, ...holes], labels, joints: [jA, jB], warnings };
}

/* ------------------------------------------------------------------ */
/* layout                                                              */
/* ------------------------------------------------------------------ */

function contourPoints(ct: Contour): P[] {
  const pts: P[] = [ct.start];
  let prev = ct.start;
  for (const s of ct.segs) {
    if (s.arc) {
      const a0 = Math.atan2(prev[1] - s.arc.c[1], prev[0] - s.arc.c[0]);
      let a1 = Math.atan2(s.to[1] - s.arc.c[1], s.to[0] - s.arc.c[0]);
      while (a1 < a0) a1 += Math.PI * 2;
      for (let k = 1; k <= 24; k++) {
        const a = a0 + ((a1 - a0) * k) / 24;
        pts.push([s.arc.c[0] + s.arc.r * Math.cos(a), s.arc.c[1] + s.arc.r * Math.sin(a)]);
      }
    } else pts.push(s.to);
    prev = s.to;
  }
  return pts;
}

interface Placed extends PanelGeometry {
  dx: number;
  dy: number;
}

function layout(tri: SchwarzTriangle, opts: TemplateOptions): { panels: Placed[]; width: number; height: number } {
  const gap = 14;
  const top = 26; // room for the title block
  let x = gap;
  let maxH = 0;
  const panels: Placed[] = [];
  for (const spec of panelSpecs(tri)) {
    const g = buildPanel(spec, opts);
    const pts = g.contours.flatMap(contourPoints);
    const minX = Math.min(...pts.map((p) => p[0]));
    const maxX = Math.max(...pts.map((p) => p[0]));
    const minY = Math.min(...pts.map((p) => p[1]));
    const maxY = Math.max(...pts.map((p) => p[1]));
    panels.push({ ...g, dx: x - minX, dy: gap - minY });
    x += maxX - minX + gap;
    maxH = Math.max(maxH, maxY - minY);
  }
  return { panels, width: x, height: maxH + gap + top };
}

/* ------------------------------------------------------------------ */
/* exporters                                                           */
/* ------------------------------------------------------------------ */

const fmt = (v: number) => (Math.round(v * 1000) / 1000).toString();

function describe(tri: SchwarzTriangle, opts: TemplateOptions): string {
  const joint = opts.thickness > 0 ? `${opts.joint} joints, ${fmt(opts.thickness)} mm sheet` : 'zero-thickness';
  return `Schwarz (${tri.p} ${tri.q} ${tri.r}) kaleidoscope · ${joint} · ${opts.capStyle} end · L ${fmt(opts.mirrorLength)} mm, tip ${fmt(opts.tipCut)} mm`;
}

/** Print/cut-at-100% SVG (1 user unit = 1 mm). Red = cut, blue = notes. */
export function templatesSVG(tri: SchwarzTriangle, opts: TemplateOptions = DEFAULT_TEMPLATE_OPTIONS): string {
  const { panels, width, height } = layout(tri, opts);
  const Y = (y: number) => height - y; // y-up → SVG y-down
  const out: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(width)}mm" height="${fmt(height)}mm" viewBox="0 0 ${fmt(width)} ${fmt(height)}" font-family="sans-serif">`,
    `<style>.cut{fill:none;stroke:#ff0000;stroke-width:0.1}.note{fill:#0000ff}.ttl{fill:#0000ff;font-weight:bold}</style>`,
  ];
  for (const pnl of panels) {
    const T = (p: P): P => [p[0] + pnl.dx, p[1] + pnl.dy];
    for (const ct of pnl.contours) {
      const s = T(ct.start);
      let d = `M ${fmt(s[0])} ${fmt(Y(s[1]))}`;
      for (const seg of ct.segs) {
        const p = T(seg.to);
        // counter-clockwise in y-up is a negative-angle sweep in SVG's
        // y-down frame → sweep-flag 0
        d += seg.arc
          ? ` A ${fmt(seg.arc.r)} ${fmt(seg.arc.r)} 0 0 0 ${fmt(p[0])} ${fmt(Y(p[1]))}`
          : ` L ${fmt(p[0])} ${fmt(Y(p[1]))}`;
      }
      out.push(`<path class="cut" d="${d} Z"/>`);
    }
    for (const lb of pnl.labels) {
      const p = T(lb.at);
      const rot = lb.rot ? ` transform="rotate(${fmt(-lb.rot)} ${fmt(p[0])} ${fmt(Y(p[1]))})"` : '';
      out.push(
        `<text class="${lb.size >= 4 ? 'ttl' : 'note'}" font-size="${lb.size}" x="${fmt(p[0])}" y="${fmt(Y(p[1]))}" text-anchor="${lb.anchor ?? 'start'}"${rot}>${lb.text}</text>`,
      );
    }
  }
  const warn = panels.flatMap((p) => p.warnings);
  out.push(
    `<text class="ttl" font-size="4" x="${fmt(width / 2)}" y="8" text-anchor="middle">${describe(tri, opts)} — CUT AT 100%, MIRROR SIDE UP</text>`,
    `<path class="note" d="M 12 14 H 62 M 12 12 V 16 M 62 12 V 16" style="fill:none;stroke:#0000ff;stroke-width:0.3"/>`,
    `<text class="note" font-size="3" x="37" y="20" text-anchor="middle">50 mm</text>`,
    ...warn.map((w, i) => `<text class="note" font-size="3.2" x="70" y="${fmt(15 + i * 4)}">⚠ ${w}</text>`),
    `</svg>`,
  );
  return out.join('\n');
}

class DXF {
  private lines: string[] = [];
  line(a: P, b: P): void {
    this.lines.push('0', 'LINE', '8', 'CUT', '62', '1', '10', fmt(a[0]), '20', fmt(a[1]), '11', fmt(b[0]), '21', fmt(b[1]));
  }
  arc(c: P, r: number, a1: number, a2: number): void {
    this.lines.push('0', 'ARC', '8', 'CUT', '62', '1', '10', fmt(c[0]), '20', fmt(c[1]), '40', fmt(r), '50', fmt(a1), '51', fmt(a2));
  }
  text(p: P, h: number, value: string, rot = 0): void {
    this.lines.push('0', 'TEXT', '8', 'NOTES', '62', '5', '10', fmt(p[0]), '20', fmt(p[1]), '40', fmt(h), '50', fmt(rot), '1', value);
  }
  toString(): string {
    return ['0', 'SECTION', '2', 'ENTITIES', ...this.lines, '0', 'ENDSEC', '0', 'EOF'].join('\n');
  }
}

/** DXF R12: LINE/ARC on layer CUT (red), TEXT on layer NOTES (blue). mm, y-up. */
export function templatesDXF(tri: SchwarzTriangle, opts: TemplateOptions = DEFAULT_TEMPLATE_OPTIONS): string {
  const { panels, height } = layout(tri, opts);
  const d = new DXF();
  const ascii = (s: string) => s.replace(/°/g, 'deg').replace(/[→]/g, '->').replace(/·/g, '|').replace(/[^\x20-\x7e]/g, '');
  for (const pnl of panels) {
    const T = (p: P): P => [p[0] + pnl.dx, p[1] + pnl.dy];
    for (const ct of pnl.contours) {
      let prev = T(ct.start);
      for (const seg of ct.segs) {
        const p = T(seg.to);
        if (seg.arc) {
          const c = T(seg.arc.c);
          const a1 = (Math.atan2(prev[1] - c[1], prev[0] - c[0]) * 180) / Math.PI;
          const a2 = (Math.atan2(p[1] - c[1], p[0] - c[0]) * 180) / Math.PI;
          d.arc(c, seg.arc.r, a1, a2);
        } else d.line(prev, p);
        prev = p;
      }
      const s = T(ct.start);
      if (Math.hypot(prev[0] - s[0], prev[1] - s[1]) > 1e-6) d.line(prev, s);
    }
    for (const lb of pnl.labels) d.text(T(lb.at), lb.size, ascii(lb.text), lb.rot ?? 0);
  }
  d.text([10, height - 8], 4, ascii(`${describe(tri, opts)} - mirror side up`));
  return d.toString();
}

/** Seam-by-seam joint numbers, for the explorer's readout. */
export function jointSummary(tri: SchwarzTriangle, opts: TemplateOptions): { toward: string; dihedralDeg: number; s0: number; tabs: number }[] {
  return panelSpecs(tri).map((spec) => {
    const j = seamJoint(spec.edges[0].dihedralDeg, opts);
    return { toward: spec.edges[0].toward, dihedralDeg: spec.edges[0].dihedralDeg, s0: j.s0, tabs: j.tabs.length };
  });
}

/** Panel contours in each panel's own frame (apex at origin, bisector +y,
 *  mirror side toward the viewer) — for tests and previews. */
export function panelContours(tri: SchwarzTriangle, opts: TemplateOptions): { spec: PanelSpec; outline: P[]; holes: P[][] }[] {
  return panelSpecs(tri).map((spec) => {
    const g = buildPanel(spec, opts);
    return { spec, outline: contourPoints(g.contours[0]!), holes: g.contours.slice(1).map(contourPoints) };
  });
}
