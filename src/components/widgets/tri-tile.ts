/**
 * tri-tile.ts — "three mirrors, no way out" widget.
 *
 * The classic toy kaleidoscope seen end-on: a triangular mirror cell whose
 * reflections tile the entire plane. Only three triangles can do it —
 * (3 3 3), (2 4 4), (2 3 6) — exactly the flat cousins of the Schwarz
 * triangles. "Shake" rerolls the glass shards; "spin" turns the scope.
 */

interface Xform {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

const IDENT: Xform = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

function apply(t: Xform, x: number, y: number): [number, number] {
  return [t.a * x + t.c * y + t.e, t.b * x + t.d * y + t.f];
}

function compose(t1: Xform, t2: Xform): Xform {
  // returns t1 ∘ t2
  return {
    a: t1.a * t2.a + t1.c * t2.b,
    b: t1.b * t2.a + t1.d * t2.b,
    c: t1.a * t2.c + t1.c * t2.d,
    d: t1.b * t2.c + t1.d * t2.d,
    e: t1.a * t2.e + t1.c * t2.f + t1.e,
    f: t1.b * t2.e + t1.d * t2.f + t1.f,
  };
}

/** reflection across the line through (px,py)→(qx,qy) */
function reflectLine(px: number, py: number, qx: number, qy: number): Xform {
  let dx = qx - px;
  let dy = qy - py;
  const len = Math.hypot(dx, dy);
  dx /= len;
  dy /= len;
  const a = dx * dx - dy * dy;
  const b = 2 * dx * dy;
  // R(v) = M(v - p) + p  with M = [[a, b], [b, -a]]
  return {
    a,
    b,
    c: b,
    d: -a,
    e: px - a * px - b * py,
    f: py - b * px + a * py,
  };
}

const PRESETS: Record<string, { label: string; verts: [number, number][]; note: string }> = {
  '333': {
    label: '(3 3 3) equilateral — 60° 60° 60°',
    verts: [
      [0, 0],
      [130, 0],
      [65, 112.583],
    ],
    note: '60° + 60° + 60° = 180° exactly — the tiles lie flat. This is the classic toy-scope cell.',
  },
  '244': {
    label: '(2 4 4) right isosceles — 90° 45° 45°',
    verts: [
      [0, 0],
      [150, 0],
      [0, 150],
    ],
    note: '90° + 45° + 45° = 180° — the square-grid kaleidoscope.',
  },
  '236': {
    label: '(2 3 6) half-equilateral — 90° 60° 30°',
    verts: [
      [0, 0],
      [105, 0],
      [0, 181.865],
    ],
    note: '90° + 60° + 30° = 180° — the richest flat mirror system.',
  },
};

interface Shard {
  kind: 'circle' | 'blob' | 'sliver';
  u: number;
  v: number; // barycentric-ish position
  size: number;
  color: string;
  rot: number;
  pts?: [number, number][];
}

const PALETTE = ['#f472b6', '#fbbf24', '#60a5fa', '#34d399', '#a78bfa', '#2dd4bf', '#fb923c', '#e879f9', '#facc15'];

export function mountTriTile(root: HTMLElement): void {
  if (root.dataset['mounted']) return;
  root.dataset['mounted'] = '1';

  const canvas = root.querySelector('canvas')!;
  const ctx = canvas.getContext('2d')!;
  const select = root.querySelector<HTMLSelectElement>('.tt-preset')!;
  const shakeBtn = root.querySelector<HTMLButtonElement>('.tt-shake')!;
  const spinBox = root.querySelector<HTMLInputElement>('.tt-spin')!;
  const note = root.querySelector<HTMLElement>('.tt-note')!;

  let preset = '333';
  let shards: Shard[] = [];
  let angle = 0;
  let spinning = true;
  let offscreen: HTMLCanvasElement | null = null;
  let raf = 0;

  function triVerts(): [number, number][] {
    return PRESETS[preset]!.verts;
  }

  function randomShards(): void {
    const [A, B, C] = triVerts() as [[number, number], [number, number], [number, number]];
    shards = [];
    for (let i = 0; i < 13; i++) {
      let u = Math.random();
      let v = Math.random();
      if (u + v > 1) {
        u = 1 - u;
        v = 1 - v;
      }
      const x = A[0] + u * (B[0] - A[0]) + v * (C[0] - A[0]);
      const y = A[1] + u * (B[1] - A[1]) + v * (C[1] - A[1]);
      const kinds: Shard['kind'][] = ['circle', 'blob', 'sliver'];
      const kind = kinds[Math.floor(Math.random() * kinds.length)]!;
      const shard: Shard = {
        kind,
        u: x,
        v: y,
        size: 7 + Math.random() * 16,
        color: PALETTE[Math.floor(Math.random() * PALETTE.length)]!,
        rot: Math.random() * Math.PI * 2,
      };
      if (kind === 'blob') {
        const n = 5 + Math.floor(Math.random() * 3);
        shard.pts = [];
        for (let k = 0; k < n; k++) {
          const a = (k / n) * Math.PI * 2;
          const r = shard.size * (0.6 + Math.random() * 0.55);
          shard.pts.push([r * Math.cos(a), r * Math.sin(a)]);
        }
      }
      shards.push(shard);
    }
  }

  function drawShards(c: CanvasRenderingContext2D): void {
    for (const s of shards) {
      c.save();
      c.translate(s.u, s.v);
      c.rotate(s.rot);
      c.fillStyle = s.color;
      c.globalAlpha = 0.88;
      c.beginPath();
      if (s.kind === 'circle') {
        c.arc(0, 0, s.size * 0.7, 0, Math.PI * 2);
      } else if (s.kind === 'sliver') {
        c.moveTo(0, -s.size);
        c.lineTo(s.size * 0.35, s.size);
        c.lineTo(-s.size * 0.35, s.size * 0.8);
        c.closePath();
      } else {
        s.pts!.forEach(([x, y], i) => (i === 0 ? c.moveTo(x, y) : c.lineTo(x, y)));
        c.closePath();
      }
      c.fill();
      c.restore();
    }
  }

  /** render the full tiling once into an offscreen canvas */
  function renderTiling(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const diag = Math.ceil(Math.hypot(w, h)) + 40;
    offscreen = document.createElement('canvas');
    offscreen.width = diag * dpr;
    offscreen.height = diag * dpr;
    const oc = offscreen.getContext('2d')!;
    oc.setTransform(dpr, 0, 0, dpr, 0, 0);
    oc.fillStyle = '#0e1322';
    oc.fillRect(0, 0, diag, diag);

    const verts = triVerts();
    const [A, B, C] = verts as [[number, number], [number, number], [number, number]];
    const cx0 = (A[0] + B[0] + C[0]) / 3;
    const cy0 = (A[1] + B[1] + C[1]) / 3;
    // center the seed triangle in the offscreen square
    const base: Xform = { ...IDENT, e: diag / 2 - cx0, f: diag / 2 - cy0 };

    // BFS over reflected images of the cell
    const tiles: Xform[] = [];
    const seen = new Set<string>();
    const queue: Xform[] = [base];
    const key = (t: Xform) => {
      const [x, y] = apply(t, cx0, cy0);
      return `${Math.round(x * 2) / 2},${Math.round(y * 2) / 2}`;
    };
    seen.add(key(base));
    const edges: [[number, number], [number, number]][] = [
      [A, B],
      [B, C],
      [C, A],
    ];
    while (queue.length > 0 && tiles.length < 1600) {
      const t = queue.shift()!;
      tiles.push(t);
      for (const [P, Q] of edges) {
        const [px, py] = apply(t, P[0], P[1]);
        const [qx, qy] = apply(t, Q[0], Q[1]);
        const next = compose(reflectLine(px, py, qx, qy), t);
        const [ncx, ncy] = apply(next, cx0, cy0);
        if (ncx < -170 || ncy < -170 || ncx > diag + 170 || ncy > diag + 170) continue;
        const k = key(next);
        if (!seen.has(k)) {
          seen.add(k);
          queue.push(next);
        }
      }
    }

    for (const t of tiles) {
      oc.save();
      oc.transform(t.a, t.b, t.c, t.d, t.e, t.f);
      oc.beginPath();
      oc.moveTo(A[0], A[1]);
      oc.lineTo(B[0], B[1]);
      oc.lineTo(C[0], C[1]);
      oc.closePath();
      oc.clip();
      drawShards(oc);
      oc.restore();
    }

    // faint mirror seams: redraw triangle outlines
    oc.strokeStyle = 'rgba(142, 205, 247, 0.10)';
    oc.lineWidth = 1;
    for (const t of tiles) {
      oc.save();
      oc.transform(t.a, t.b, t.c, t.d, t.e, t.f);
      oc.beginPath();
      oc.moveTo(A[0], A[1]);
      oc.lineTo(B[0], B[1]);
      oc.lineTo(C[0], C[1]);
      oc.closePath();
      oc.restore();
      oc.stroke();
    }
  }

  function blit(): void {
    if (!offscreen) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.rotate(angle);
    const s = offscreen.width / Math.min(window.devicePixelRatio || 1, 2);
    ctx.drawImage(offscreen, -s / 2, -s / 2, s, s);
    ctx.restore();
  }

  function loop(): void {
    if (spinning) {
      angle += 0.0016;
      blit();
    }
    raf = requestAnimationFrame(loop);
  }

  function rebuild(): void {
    renderTiling();
    note.textContent = PRESETS[preset]!.note;
    blit();
  }

  select.addEventListener('change', () => {
    preset = select.value;
    randomShards();
    rebuild();
  });
  shakeBtn.addEventListener('click', () => {
    randomShards();
    rebuild();
  });
  spinBox.addEventListener('change', () => {
    spinning = spinBox.checked;
  });

  new ResizeObserver(() => {
    rebuild();
  }).observe(canvas);

  // observe visibility to avoid spinning offscreen forever
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (e.isIntersecting) {
        if (!raf) raf = requestAnimationFrame(loop);
      } else if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    }
  });
  io.observe(canvas);

  randomShards();
  rebuild();
}
