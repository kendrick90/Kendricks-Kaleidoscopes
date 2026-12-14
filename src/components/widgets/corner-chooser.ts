/**
 * corner-chooser.ts — "pick three corners" widget for the third-mirror lesson.
 *
 * Three mirrors meet pairwise at three corners. Each corner must obey the
 * two-mirror rule (180°/n), so the reader picks n at each corner and the
 * widget reports what kind of kaleidoscope that is:
 *   angle sum = 180°  → flat: an endless plane (straight, parallel mirrors)
 *   angle sum > 180°  → spherical: a closed ball of images (tapered mirrors)
 *   angle sum < 180°  → hyperbolic: no arrangement of flat mirrors works
 * For spherical cells it also gives the image count 4/(Σ1/n − 1) and the
 * angles between the mirror seams at the apex (the triangle's side arcs),
 * which is what a builder actually measures.
 */

const COLORS = ['#f472b6', '#60a5fa', '#34d399'];

interface Verdict {
  state: 'good' | 'warn' | 'bad';
  title: string;
  facts: string[];
}

function deg(x: number): string {
  const r = Math.round(x * 100) / 100;
  return `${Number.isInteger(r) ? r : r.toFixed(2)}°`;
}

/** side arc (radians) opposite angle al, from the spherical law of cosines for angles */
function sideArc(al: number, be: number, ga: number): number {
  const c = (Math.cos(al) + Math.cos(be) * Math.cos(ga)) / (Math.sin(be) * Math.sin(ga));
  return Math.acos(Math.max(-1, Math.min(1, c)));
}

function classify(ns: number[]): Verdict {
  const s = ns.reduce((a, n) => a + 1 / n, 0);
  const sorted = [...ns].sort((a, b) => a - b);
  const key = sorted.join(' ');
  const angles = ns.map((n) => 180 / n);
  const sum = angles.reduce((a, b) => a + b, 0);
  const axes = `Each corner is a rotation center: ${ns.map((n) => `${deg(180 / n)} → ${n}-fold`).join(', ')}.`;

  if (Math.abs(s - 1) < 1e-9) {
    const names: Record<string, string> = {
      '3 3 3': 'the classic toy scope: 60-60-60',
      '2 4 4': 'the square-grid scope: 90-45-45',
      '2 3 6': 'the half-equilateral scope: 90-60-30',
    };
    return {
      state: 'good',
      title: `Angles add to exactly 180° → a flat, endless plane of images`,
      facts: [
        `This is ${names[key] ?? 'a flat triangle'}. Build it with three straight mirrors in a parallel tube: there is nowhere for light to escape, so the pattern never ends.`,
        axes,
      ],
    };
  }

  if (s > 1) {
    const N = Math.round(4 / (s - 1));
    let family: string;
    if (sorted[0] === 2 && sorted[1] === 2) {
      family = `the prism (dihedral) family: a ${sorted[2]}-fold mandala doubled by a mirror floor`;
    } else if (key === '2 3 3') family = 'the tetrahedral cell';
    else if (key === '2 3 4') family = 'the octahedral cell (cube and octahedron)';
    else family = 'the icosahedral cell (dodecahedron and icosahedron)';
    const rad = ns.map((n) => Math.PI / n);
    const arcs = [0, 1, 2].map((i) => sideArc(rad[i], rad[(i + 1) % 3], rad[(i + 2) % 3]));
    return {
      state: 'good',
      title: `Angles add to ${deg(sum)}, more than 180° → a closed sphere of ${N} images`,
      facts: [
        `This is ${family}. The mirrors must taper and meet at a point; ${N} copies of the cell tile the whole sphere around that point.`,
        `Angles between the mirror seams at the apex: ${arcs.map((a) => deg((a * 180) / Math.PI)).join(', ')}. These are the triangle's sides, and what you measure when cutting tapered mirrors.`,
        axes,
      ],
    };
  }

  return {
    state: 'bad',
    title: `Angles add to only ${deg(sum)}, less than 180° → no flat mirrors can do this`,
    facts: [
      'A triangle with these angles exists only on a saddle-shaped (hyperbolic) surface. Straight mirrors give you 180°; tapering them adds angle, never removes it.',
      'Try making at least one corner larger.',
    ],
  };
}

export function mountCornerChooser(root: HTMLElement): void {
  if (root.dataset['mounted']) return;
  root.dataset['mounted'] = '1';

  const selects = Array.from(root.querySelectorAll<HTMLSelectElement>('.cc-n'));
  const bar = root.querySelector<SVGSVGElement>('.cc-bar svg')!;
  const verdictEl = root.querySelector<HTMLElement>('.cc-verdict')!;
  const factsEl = root.querySelector<HTMLElement>('.cc-list')!;

  function render(): void {
    const ns = selects.map((s) => Number(s.value));
    const angles = ns.map((n) => 180 / n);
    const sum = angles.reduce((a, b) => a + b, 0);
    const scale = Math.max(300, sum + 20);
    const W = 600;
    const H = 46;
    const px = (a: number) => (a / scale) * W;

    let x = 0;
    let svg = '';
    angles.forEach((a, i) => {
      const w = px(a);
      svg += `<rect x="${x}" y="8" width="${Math.max(0, w - 2)}" height="22" rx="4" fill="${COLORS[i]}" opacity="0.85"/>`;
      if (w > 34) {
        svg += `<text x="${x + w / 2 - 1}" y="23.5" text-anchor="middle" font-size="12" fill="#0b1020" font-weight="700">${deg(a)}</text>`;
      }
      x += w;
    });
    const m = px(180);
    svg += `<line x1="${m}" y1="2" x2="${m}" y2="38" stroke="#fbbf24" stroke-width="2" stroke-dasharray="4 3"/>`;
    svg += `<text x="${m + 5}" y="44" font-size="11" fill="#fbbf24">180° (flat)</text>`;
    bar.setAttribute('viewBox', `0 0 ${W} ${H}`);
    bar.setAttribute('preserveAspectRatio', 'xMinYMid meet');
    bar.innerHTML = svg;

    const v = classify(ns);
    verdictEl.textContent = v.title;
    verdictEl.dataset['state'] = v.state;
    factsEl.innerHTML = v.facts.map((f) => `<li>${f}</li>`).join('');
  }

  selects.forEach((s) => s.addEventListener('change', render));
  root.querySelectorAll<HTMLButtonElement>('.cc-preset').forEach((btn) => {
    btn.addEventListener('click', () => {
      const vals = (btn.dataset['ns'] ?? '').split(',');
      selects.forEach((s, i) => (s.value = vals[i]));
      render();
    });
  });
  render();
}
