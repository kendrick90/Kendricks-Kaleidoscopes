/**
 * mirrors.ts — turn a Schwarz triangle into shop-ready mirror panels.
 *
 * A polyhedral kaleidoscope built on the triangle (p q r) has three planar
 * mirror panels, one in each mirror plane. Panel i (opposite corner i) is a
 * wedge whose apex sits at the sphere's center:
 *
 *   - its two straight edges run from the apex toward the OTHER two triangle
 *     corners, so its apex angle equals the triangle's SIDE ARC between them;
 *   - along each straight edge it meets another panel at a dihedral angle of
 *     π/n — the Schwarz angle at the corner that edge points at;
 *   - its outer end can be cut as an arc ("sphere" cap — panels end on a
 *     common sphere) or straight across ("straight" cap — equal edge lengths);
 *   - the tip can be truncated near the apex to make room for an object cell
 *     or diffuser at the small end.
 *
 * Exports print-at-100% SVG templates and CAD-ready DXF (R12 polyline-free,
 * LINE/ARC/TEXT entities, units = mm).
 */
import type { SchwarzTriangle } from './wythoff';

export interface PanelEdge {
  /** corner label this edge points toward (A/B/C) */
  toward: string;
  /** the OTHER panel met along this edge */
  meets: string;
  /** dihedral angle between the two mirror planes, degrees */
  dihedralDeg: number;
  /** symmetric miter bevel for each pane, degrees off square */
  bevelDeg: number;
}

export interface PanelSpec {
  name: string; // 'A' | 'B' | 'C'
  /** apex (wedge) angle of the flat panel, radians */
  apexAngle: number;
  edges: [PanelEdge, PanelEdge];
}

export interface TemplateOptions {
  /** radial mirror length from sphere center, mm */
  mirrorLength: number;
  /** truncate the tip at this radial distance, mm (0 = razor tip) */
  tipCut: number;
  /** outer end: arc of the viewing sphere, or straight chord */
  capStyle: 'sphere' | 'straight';
}

export const DEFAULT_TEMPLATE_OPTIONS: TemplateOptions = {
  mirrorLength: 150,
  tipCut: 15,
  capStyle: 'sphere',
};

const LABELS = ['A', 'B', 'C'] as const;

/** Compute the three panels' angular data from the triangle. */
export function panelSpecs(tri: SchwarzTriangle): PanelSpec[] {
  const marks = [tri.p, tri.q, tri.r];
  const specs: PanelSpec[] = [];
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3;
    const k = (i + 2) % 3;
    const apexAngle = Math.acos(Math.max(-1, Math.min(1, tri.verts[j]!.dot(tri.verts[k]!))));
    const edge = (t: number, other: number): PanelEdge => {
      const dihedral = 180 / marks[t]!;
      return {
        toward: LABELS[t]!,
        meets: `panel ${LABELS[other]!}`,
        dihedralDeg: dihedral,
        bevelDeg: dihedral / 2,
      };
    };
    // panel i's edge pointing at corner j is shared with panel k, and vice versa
    specs.push({ name: LABELS[i]!, apexAngle, edges: [edge(j, k), edge(k, j)] });
  }
  return specs;
}

interface PanelOutline {
  spec: PanelSpec;
  /** apex position in layout coordinates (mm, y-up) */
  ox: number;
  oy: number;
  /** edge endpoints at tip radius and outer radius, both edges */
  e1t: [number, number];
  e1o: [number, number];
  e2t: [number, number];
  e2o: [number, number];
}

function layoutPanels(specs: PanelSpec[], opts: TemplateOptions): { outlines: PanelOutline[]; width: number; height: number } {
  const R = opts.mirrorLength;
  const r0 = Math.max(0, Math.min(opts.tipCut, R * 0.8));
  const gap = 24;
  let x = gap;
  const outlines: PanelOutline[] = [];
  let maxH = 0;
  for (const spec of specs) {
    const half = spec.apexAngle / 2;
    const w = 2 * R * Math.sin(half);
    const cx = x + w / 2;
    const oy = 12;
    const pt = (r: number, side: -1 | 1): [number, number] => [cx + side * r * Math.sin(half), oy + r * Math.cos(half)];
    outlines.push({
      spec,
      ox: cx,
      oy,
      e1t: pt(r0, -1),
      e1o: pt(R, -1),
      e2t: pt(r0, 1),
      e2o: pt(R, 1),
    });
    maxH = Math.max(maxH, R * Math.cos(half) + (opts.capStyle === 'sphere' ? R * (1 - Math.cos(half)) : 0));
    x += w + gap;
  }
  return { outlines, width: x, height: maxH + 70 };
}

const fmt = (v: number) => (Math.round(v * 100) / 100).toString();

/** Annotated, print-at-100% SVG (1 user unit = 1 mm). */
export function templatesSVG(tri: SchwarzTriangle, opts: TemplateOptions = DEFAULT_TEMPLATE_OPTIONS): string {
  const specs = panelSpecs(tri);
  const { outlines, width, height } = layoutPanels(specs, opts);
  const R = opts.mirrorLength;
  const parts: string[] = [];

  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(width)}mm" height="${fmt(height)}mm" viewBox="0 0 ${fmt(width)} ${fmt(height)}" font-family="sans-serif">`,
    `<style>path,line{fill:none;stroke:#000;stroke-width:0.35} text{fill:#000} .dim{font-size:3.2px} .ttl{font-size:4.2px;font-weight:bold}</style>`,
  );

  for (const o of outlines) {
    const { spec } = o;
    // outline: tip chord → edge 1 → cap → edge 2 → close
    const cap =
      opts.capStyle === 'sphere'
        ? `A ${fmt(R)} ${fmt(R)} 0 0 0 ${fmt(o.e2o[0])} ${fmt(height - o.e2o[1])}`
        : `L ${fmt(o.e2o[0])} ${fmt(height - o.e2o[1])}`;
    parts.push(
      `<path d="M ${fmt(o.e1t[0])} ${fmt(height - o.e1t[1])} L ${fmt(o.e1o[0])} ${fmt(height - o.e1o[1])} ${cap} L ${fmt(o.e2t[0])} ${fmt(height - o.e2t[1])} Z"/>`,
    );
    const apexDeg = (spec.apexAngle * 180) / Math.PI;
    const y0 = height - o.oy;
    parts.push(
      `<text class="ttl" x="${fmt(o.ox)}" y="${fmt(y0 - 2)}" text-anchor="middle">Mirror ${spec.name}</text>`,
      `<text class="dim" x="${fmt(o.ox)}" y="${fmt(y0 + 4)}" text-anchor="middle">apex ${fmt(apexDeg)}° · length ${fmt(R)} mm · tip cut ${fmt(Math.min(opts.tipCut, R * 0.8))} mm</text>`,
      `<text class="dim" x="${fmt((o.e1t[0] + o.e1o[0]) / 2 - 2)}" y="${fmt(height - (o.e1t[1] + o.e1o[1]) / 2)}" text-anchor="end">→${spec.edges[0].toward}: dihedral ${fmt(spec.edges[0].dihedralDeg)}° (bevel ${fmt(spec.edges[0].bevelDeg)}°) meets ${spec.edges[0].meets}</text>`,
      `<text class="dim" x="${fmt((o.e2t[0] + o.e2o[0]) / 2 + 2)}" y="${fmt(height - (o.e2t[1] + o.e2o[1]) / 2)}">→${spec.edges[1].toward}: dihedral ${fmt(spec.edges[1].dihedralDeg)}° (bevel ${fmt(spec.edges[1].bevelDeg)}°) meets ${spec.edges[1].meets}</text>`,
    );
  }

  // title block + scale bar
  parts.push(
    `<text class="ttl" x="${fmt(width / 2)}" y="10" text-anchor="middle">Schwarz (${tri.p} ${tri.q} ${tri.r}) kaleidoscope mirrors — ${opts.capStyle} cap — PRINT AT 100%</text>`,
    `<line x1="12" y1="16" x2="62" y2="16"/>`,
    `<line x1="12" y1="13.5" x2="12" y2="18.5"/>`,
    `<line x1="62" y1="13.5" x2="62" y2="18.5"/>`,
    `<text class="dim" x="37" y="22" text-anchor="middle">50 mm</text>`,
    `</svg>`,
  );
  return parts.join('\n');
}

/* ------------------------------------------------------------------ */
/* DXF                                                                 */
/* ------------------------------------------------------------------ */

class DXF {
  private lines: string[] = [];
  line(x1: number, y1: number, x2: number, y2: number): void {
    this.lines.push('0', 'LINE', '8', 'CUT', '10', fmt(x1), '20', fmt(y1), '11', fmt(x2), '21', fmt(y2));
  }
  arc(cx: number, cy: number, r: number, a1: number, a2: number): void {
    this.lines.push('0', 'ARC', '8', 'CUT', '10', fmt(cx), '20', fmt(cy), '40', fmt(r), '50', fmt(a1), '51', fmt(a2));
  }
  text(x: number, y: number, h: number, value: string): void {
    this.lines.push('0', 'TEXT', '8', 'NOTES', '10', fmt(x), '20', fmt(y), '40', fmt(h), '1', value);
  }
  toString(): string {
    return ['0', 'SECTION', '2', 'ENTITIES', ...this.lines, '0', 'ENDSEC', '0', 'EOF'].join('\n');
  }
}

/** DXF R12 (LINE/ARC/TEXT on layers CUT and NOTES), units mm, y-up. */
export function templatesDXF(tri: SchwarzTriangle, opts: TemplateOptions = DEFAULT_TEMPLATE_OPTIONS): string {
  const specs = panelSpecs(tri);
  const { outlines } = layoutPanels(specs, opts);
  const R = opts.mirrorLength;
  const d = new DXF();

  for (const o of outlines) {
    const half = o.spec.apexAngle / 2;
    // tip chord + two edges
    d.line(o.e1t[0], o.e1t[1], o.e2t[0], o.e2t[1]);
    d.line(o.e1t[0], o.e1t[1], o.e1o[0], o.e1o[1]);
    d.line(o.e2t[0], o.e2t[1], o.e2o[0], o.e2o[1]);
    if (opts.capStyle === 'sphere') {
      // arc centered on the apex from edge 1 endpoint to edge 2 endpoint
      const a1 = (Math.atan2(o.e2o[1] - o.oy, o.e2o[0] - o.ox) * 180) / Math.PI;
      const a2 = (Math.atan2(o.e1o[1] - o.oy, o.e1o[0] - o.ox) * 180) / Math.PI;
      d.arc(o.ox, o.oy, R, a1, a2);
    } else {
      d.line(o.e1o[0], o.e1o[1], o.e2o[0], o.e2o[1]);
    }
    const apexDeg = (o.spec.apexAngle * 180) / Math.PI;
    d.text(o.ox - 18, o.oy + R * Math.cos(half) + 8, 4, `Mirror ${o.spec.name} apex ${fmt(apexDeg)}deg`);
    d.text(
      o.ox - 18,
      o.oy + R * Math.cos(half) + 2,
      2.6,
      `edges: ->${o.spec.edges[0].toward} dihedral ${fmt(o.spec.edges[0].dihedralDeg)}deg, ->${o.spec.edges[1].toward} dihedral ${fmt(o.spec.edges[1].dihedralDeg)}deg`,
    );
  }
  d.text(10, 2, 3, `Schwarz (${tri.p} ${tri.q} ${tri.r}) kaleidoscope mirror panels, mm, ${opts.capStyle} cap`);
  return d.toString();
}
