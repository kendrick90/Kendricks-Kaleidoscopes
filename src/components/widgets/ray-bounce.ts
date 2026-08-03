/**
 * ray-bounce.ts — "where the images live" widget.
 *
 * Top-down view of a two-mirror wedge with an eye at the opening and a
 * draggable object inside. All virtual images of the object are shown as
 * ghosts; selecting one draws BOTH the straight sight-line your brain
 * assumes and the actual zigzag light path, bounce by bounce.
 *
 * Teaching point (after Wayne Schmidt): the image's position number equals
 * its number of reflections, and each bounce costs brightness.
 */

interface Ghost {
  angle: number; // polar angle of the image about the apex
  bounces: number;
  x: number;
  y: number;
}

export function mountRayBounce(root: HTMLElement): void {
  if (root.dataset['mounted']) return;
  root.dataset['mounted'] = '1';

  const canvas = root.querySelector('canvas')!;
  const ctx = canvas.getContext('2d')!;
  const slider = root.querySelector<HTMLInputElement>('.rb-angle')!;
  const label = root.querySelector<HTMLElement>('.rb-angle-label')!;
  const readout = root.querySelector<HTMLElement>('.rb-readout')!;

  let thetaDeg = Number(slider.value) || 60;
  // object position in wedge polar coordinates (angle relative to bisector)
  let objR = 0.62;
  let objPhi = 0.15; // fraction of half-angle, -1..1
  let selected = 1; // index into ghost list
  let hovered = -1;
  let ghosts: Ghost[] = [];
  let dragging = false;

  const geom = () => {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const apex = { x: 46, y: h / 2 };
    const L = Math.min(w - 90, (h / 2 - 14) / Math.sin(((thetaDeg / 2) * Math.PI) / 180));
    return { w, h, apex, L, half: ((thetaDeg / 2) * Math.PI) / 180 };
  };

  function objPos() {
    const { apex, L, half } = geom();
    const a = objPhi * half;
    return { x: apex.x + objR * L * Math.cos(a), y: apex.y + objR * L * Math.sin(a) };
  }

  function eyePos() {
    const { apex, L } = geom();
    return { x: apex.x + L * 0.97, y: apex.y };
  }

  /** count reflections needed to fold an image angle back into the wedge */
  function foldCount(a: number, half: number): number {
    let count = 0;
    for (let i = 0; i < 60 && Math.abs(a) > half + 1e-9; i++) {
      a = a > 0 ? 2 * half - a + 0 : -2 * half - a;
      // reflect across the nearer mirror line (+half or −half)
      count++;
    }
    return count;
  }

  function computeGhosts(): void {
    const { apex, L, half } = geom();
    const th = 2 * half;
    const phi = objPhi * half;
    const set = new Map<string, Ghost>();
    for (let m = -8; m <= 8; m++) {
      for (const a of [phi + 2 * m * th, 2 * half - phi + 2 * m * th]) {
        if (Math.abs(a) > Math.PI * 0.94) continue;
        if (Math.abs(a - phi) < 1e-9) continue; // the real object
        const key = a.toFixed(4);
        if (!set.has(key)) {
          set.set(key, {
            angle: a,
            bounces: foldCount(a, half),
            x: apex.x + objR * L * Math.cos(a),
            y: apex.y + objR * L * Math.sin(a),
          });
        }
      }
    }
    ghosts = [...set.values()].sort((g1, g2) => Math.abs(g1.angle) - Math.abs(g2.angle));
    selected = Math.min(selected, ghosts.length - 1);
  }

  /** physically bounce a ray from the eye aimed at a virtual image */
  function bouncePath(target: Ghost): { x: number; y: number }[] {
    const { apex, half } = geom();
    const O = objPos();
    const E = eyePos();
    let px = E.x;
    let py = E.y;
    let dx = target.x - E.x;
    let dy = target.y - E.y;
    const dlen = Math.hypot(dx, dy);
    dx /= dlen;
    dy /= dlen;
    const pts = [{ x: px, y: py }];
    const mirrors = [half, -half].map((a) => ({ nx: -Math.sin(a), ny: Math.cos(a) })); // normals of lines through apex
    for (let b = 0; b < 24; b++) {
      // does the current straight run reach the object first?
      const tO = (O.x - px) * dx + (O.y - py) * dy;
      const perp = Math.hypot(O.x - (px + tO * dx), O.y - (py + tO * dy));
      // nearest mirror intersection ahead
      let tHit = Infinity;
      let hitN: { nx: number; ny: number } | null = null;
      for (const mir of mirrors) {
        const denom = dx * mir.nx + dy * mir.ny;
        if (Math.abs(denom) < 1e-12) continue;
        const t = -((px - apex.x) * mir.nx + (py - apex.y) * mir.ny) / denom;
        if (t > 1e-6 && t < tHit) {
          tHit = t;
          hitN = mir;
        }
      }
      if (tO > 0 && perp < 1.5 && tO <= tHit + 1e-6) {
        pts.push({ x: O.x, y: O.y });
        return pts;
      }
      if (!hitN || !isFinite(tHit)) break;
      px += tHit * dx;
      py += tHit * dy;
      pts.push({ x: px, y: py });
      const d = dx * hitN.nx + dy * hitN.ny;
      dx -= 2 * d * hitN.nx;
      dy -= 2 * d * hitN.ny;
    }
    pts.push({ x: O.x, y: O.y }); // fallback close
    return pts;
  }

  /* ---------- drawing ---------- */

  function render(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const { apex, L, half } = geom();
    computeGhosts();
    const O = objPos();
    const E = eyePos();

    // faint virtual mirror lines
    const th = 2 * half;
    for (let m = -10; m <= 10; m++) {
      for (const base of [half, -half]) {
        const a = base + m * th;
        if (m === 0) continue;
        if (Math.abs(a) > Math.PI * 0.94) continue;
        ctx.strokeStyle = 'rgba(142, 205, 247, 0.13)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(apex.x, apex.y);
        ctx.lineTo(apex.x + L * Math.cos(a), apex.y + L * Math.sin(a));
        ctx.stroke();
      }
    }

    // wedge interior
    ctx.beginPath();
    ctx.moveTo(apex.x, apex.y);
    ctx.lineTo(apex.x + L * Math.cos(half), apex.y + L * Math.sin(half));
    ctx.arc(apex.x, apex.y, L, half, -half, true);
    ctx.closePath();
    ctx.fillStyle = 'rgba(96, 165, 250, 0.06)';
    ctx.fill();

    // the two real mirrors
    for (const a of [half, -half]) {
      ctx.strokeStyle = '#8ecdf7';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(apex.x, apex.y);
      ctx.lineTo(apex.x + L * Math.cos(a), apex.y + L * Math.sin(a));
      ctx.stroke();
    }

    // ghosts
    ghosts.forEach((g, i) => {
      const bright = Math.pow(0.82, g.bounces);
      const isSel = i === selected;
      const isHov = i === hovered;
      ctx.beginPath();
      ctx.arc(g.x, g.y, isSel || isHov ? 8 : 6, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(244, 114, 182, ${0.25 + 0.65 * bright})`;
      ctx.fill();
      if (isSel || isHov) {
        ctx.strokeStyle = '#f472b6';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(229, 233, 244, 0.75)';
      ctx.font = '11px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(String(g.bounces), g.x, g.y - 11);
    });

    const sel = ghosts[selected];
    if (sel) {
      // straight sight-line the brain assumes
      ctx.setLineDash([5, 5]);
      ctx.strokeStyle = 'rgba(229, 233, 244, 0.45)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(E.x, E.y);
      ctx.lineTo(sel.x, sel.y);
      ctx.stroke();
      ctx.setLineDash([]);

      // the actual folded light path
      const path = bouncePath(sel);
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      path.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.stroke();
      for (let i = 1; i < path.length - 1; i++) {
        ctx.beginPath();
        ctx.arc(path[i]!.x, path[i]!.y, 3.5, 0, Math.PI * 2);
        ctx.fillStyle = '#fbbf24';
        ctx.fill();
      }
      const pct = Math.round(Math.pow(0.85, sel.bounces) * 100);
      readout.innerHTML = `That image is <strong>${sel.bounces} reflection${sel.bounces === 1 ? '' : 's'}</strong> deep — with ordinary mirrors (~85% each) it keeps only <strong>${pct}%</strong> of the light. The dashed line is where your brain <em>thinks</em> the light came from; the gold path is where it really went.`;
    }

    // object gem
    ctx.save();
    ctx.translate(O.x, O.y);
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = '#34d399';
    ctx.fillRect(-7, -7, 14, 14);
    ctx.restore();

    // eye
    ctx.beginPath();
    ctx.ellipse(E.x, E.y, 11, 7, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#e5e9f4';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(E.x - 2, E.y, 3.4, 0, Math.PI * 2);
    ctx.fillStyle = '#0b0e17';
    ctx.fill();

    label.textContent = `mirror angle θ = ${thetaDeg}°`;
  }

  /* ---------- interaction ---------- */

  slider.addEventListener('input', () => {
    thetaDeg = Number(slider.value);
    render();
  });

  function pick(ev: PointerEvent): { x: number; y: number } {
    const r = canvas.getBoundingClientRect();
    return { x: ev.clientX - r.left, y: ev.clientY - r.top };
  }

  canvas.addEventListener('pointerdown', (ev) => {
    const p = pick(ev);
    const O = objPos();
    if (Math.hypot(p.x - O.x, p.y - O.y) < 16) {
      dragging = true;
      canvas.setPointerCapture(ev.pointerId);
      return;
    }
    ghosts.forEach((g, i) => {
      if (Math.hypot(p.x - g.x, p.y - g.y) < 12) {
        selected = i;
        render();
      }
    });
  });

  canvas.addEventListener('pointermove', (ev) => {
    const p = pick(ev);
    if (dragging) {
      const { apex, L, half } = geom();
      const dx = p.x - apex.x;
      const dy = p.y - apex.y;
      objR = Math.min(0.9, Math.max(0.2, Math.hypot(dx, dy) / L));
      objPhi = Math.min(0.86, Math.max(-0.86, Math.atan2(dy, dx) / half));
      render();
      return;
    }
    let hov = -1;
    ghosts.forEach((g, i) => {
      if (Math.hypot(p.x - g.x, p.y - g.y) < 12) hov = i;
    });
    if (hov !== hovered) {
      hovered = hov;
      canvas.style.cursor = hov >= 0 ? 'pointer' : 'default';
      render();
    }
  });

  canvas.addEventListener('pointerup', (ev) => {
    dragging = false;
    canvas.releasePointerCapture(ev.pointerId);
  });

  new ResizeObserver(render).observe(canvas);
  render();
}
