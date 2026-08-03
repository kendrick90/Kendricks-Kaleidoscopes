/**
 * mirror-angle.ts — "two mirrors, one rule" widget.
 *
 * A top-down view of a two-mirror kaleidoscope. Colored shards sit in the
 * wedge between the mirrors; the dihedral group of the mirror pair multiplies
 * them into a mandala. The angle slider shows why only θ = 360°/2n works:
 * at other angles the images tear at the seam opposite the wedge.
 *
 * Faithful touches:
 *  - each image is dimmed by its reflection count (real mirrors lose light)
 *  - dragging ANY image moves the real object (they are the same thing)
 */

interface Shard {
  kind: 'circle' | 'tri' | 'quad';
  rFrac: number; // 0..1 of radius
  phiFrac: number; // 0..1 of wedge angle
  size: number; // fraction of radius
  color: string;
  rot: number;
}

const DEFAULT_SHARDS: Shard[] = [
  { kind: 'circle', rFrac: 0.56, phiFrac: 0.45, size: 0.1, color: '#f472b6', rot: 0 },
  { kind: 'tri', rFrac: 0.78, phiFrac: 0.68, size: 0.12, color: '#60a5fa', rot: 0.4 },
  { kind: 'circle', rFrac: 0.82, phiFrac: 0.2, size: 0.065, color: '#fbbf24', rot: 0 },
  { kind: 'quad', rFrac: 0.42, phiFrac: 0.78, size: 0.085, color: '#34d399', rot: 1.1 },
  { kind: 'tri', rFrac: 0.3, phiFrac: 0.22, size: 0.075, color: '#a78bfa', rot: 2.2 },
  { kind: 'quad', rFrac: 0.66, phiFrac: 0.1, size: 0.06, color: '#2dd4bf', rot: 0.7 },
];

export function mountMirrorAngle(root: HTMLElement): void {
  if (root.dataset['mounted']) return;
  root.dataset['mounted'] = '1';

  const canvas = root.querySelector('canvas')!;
  const ctx = canvas.getContext('2d')!;
  const slider = root.querySelector<HTMLInputElement>('.ma-angle')!;
  const angleLabel = root.querySelector<HTMLElement>('.ma-angle-label')!;
  const readout = root.querySelector<HTMLElement>('.ma-readout')!;

  let thetaDeg = Number(slider.value) || 60;
  const shards: Shard[] = DEFAULT_SHARDS.map((s) => ({ ...s }));

  function theta(): number {
    return (thetaDeg * Math.PI) / 180;
  }

  /* ---------- drawing ---------- */

  function drawShard(s: Shard, R: number, th: number): void {
    const a = s.phiFrac * th;
    const x = s.rFrac * R * Math.cos(a);
    const y = s.rFrac * R * Math.sin(a);
    const sz = s.size * R;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(s.rot);
    ctx.fillStyle = s.color;
    ctx.beginPath();
    if (s.kind === 'circle') {
      ctx.arc(0, 0, sz, 0, Math.PI * 2);
    } else if (s.kind === 'tri') {
      ctx.moveTo(0, -sz);
      ctx.lineTo(sz * 0.9, sz * 0.7);
      ctx.lineTo(-sz * 0.9, sz * 0.7);
      ctx.closePath();
    } else {
      ctx.moveTo(-sz, -sz * 0.55);
      ctx.lineTo(sz * 0.8, -sz * 0.85);
      ctx.lineTo(sz, sz * 0.55);
      ctx.lineTo(-sz * 0.75, sz * 0.8);
      ctx.closePath();
    }
    ctx.fill();
    ctx.restore();
  }

  interface Copy {
    rotate: number; // canvas rotation to apply
    mirrored: boolean;
    sectorStart: number; // for clipping, relative before rotation: [0..th] rotated
    bounces: number;
  }

  function enumerateCopies(th: number): Copy[] {
    const copies: Copy[] = [];
    const seen = new Set<string>();
    const M = Math.ceil(Math.PI / th) + 2;
    const norm = (a: number) => {
      let x = a % (Math.PI * 2);
      if (x <= -Math.PI) x += Math.PI * 2;
      if (x > Math.PI) x -= Math.PI * 2;
      return x;
    };
    for (let m = -M; m <= M; m++) {
      // rotation copy: sector [2mθ, 2mθ+θ]
      const rotA = 2 * m * th;
      const keyR = `R${norm(rotA).toFixed(3)}`;
      if (Math.abs(norm(rotA)) <= Math.PI + th && !seen.has(keyR)) {
        seen.add(keyR);
        copies.push({ rotate: rotA, mirrored: false, sectorStart: 0, bounces: Math.round(Math.abs(norm(rotA)) / th) });
      }
      // mirrored copy: reflect across x-axis then rotate 2mθ: sector [2mθ−θ, 2mθ]
      const keyF = `F${norm(rotA).toFixed(3)}`;
      if (Math.abs(norm(rotA)) <= Math.PI + th && !seen.has(keyF)) {
        seen.add(keyF);
        copies.push({
          rotate: rotA,
          mirrored: true,
          sectorStart: -1, // sector [-θ, 0] before rotation
          bounces: Math.max(1, Math.round(Math.abs(norm(rotA - th / 2)) / th)),
        });
      }
    }
    // draw dim (far) copies first so bright ones sit on top
    copies.sort((a, b) => b.bounces - a.bounces);
    return copies;
  }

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

    const cx = w / 2;
    const cy = h / 2;
    const R = Math.min(w, h) / 2 - 8;
    const th = theta();

    // backdrop disc
    ctx.save();
    ctx.translate(cx, cy);
    ctx.beginPath();
    ctx.arc(0, 0, R, 0, Math.PI * 2);
    ctx.fillStyle = '#0e1322';
    ctx.fill();

    for (const c of enumerateCopies(th)) {
      ctx.save();
      ctx.rotate(c.rotate);
      if (c.mirrored) ctx.scale(1, -1);
      // clip to this copy's own wedge sector [0, θ]
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, R, 0, th);
      ctx.closePath();
      ctx.clip();
      ctx.globalAlpha = Math.pow(0.86, c.bounces);
      for (const s of shards) drawShard(s, R, th);
      ctx.restore();
    }

    // mirror lines: the two real ones bright, their images faint
    const M = Math.ceil((2 * Math.PI) / th) + 1;
    for (let m = -M; m <= M; m++) {
      const a = m * th;
      if (Math.abs(a) > Math.PI + th) continue;
      const real = m === 0 || m === 1;
      ctx.strokeStyle = real ? '#8ecdf7' : 'rgba(142, 205, 247, 0.18)';
      ctx.lineWidth = real ? 2 : 1;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(R * Math.cos(a), R * Math.sin(a));
      ctx.stroke();
    }

    // seam marker opposite the wedge bisector
    const seamA = th / 2 + Math.PI;
    ctx.strokeStyle = 'rgba(244, 114, 182, 0.5)';
    ctx.setLineDash([4, 5]);
    ctx.beginPath();
    ctx.moveTo(R * 0.62 * Math.cos(seamA), R * 0.62 * Math.sin(seamA));
    ctx.lineTo(R * 1.0 * Math.cos(seamA), R * 1.0 * Math.sin(seamA));
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.restore();
    updateReadout();
  }

  function updateReadout(): void {
    const n = 360 / thetaDeg;
    const nearInt = Math.abs(n - Math.round(n)) < 1e-9;
    angleLabel.textContent = `θ = ${thetaDeg}°`;
    if (nearInt && Math.round(n) % 2 === 0) {
      readout.innerHTML = `360° / ${thetaDeg}° = <strong>${Math.round(n)} images</strong> — even ✓ a seamless mandala`;
      readout.dataset['state'] = 'good';
    } else if (nearInt) {
      readout.innerHTML = `360° / ${thetaDeg}° = <strong>${Math.round(n)} images</strong> — odd ⚠ the seam only works for symmetric objects`;
      readout.dataset['state'] = 'warn';
    } else {
      readout.innerHTML = `360° / ${thetaDeg}° = <strong>${n.toFixed(2)} images</strong> ✗ not a whole number — the pattern tears at the seam (dashed line)`;
      readout.dataset['state'] = 'bad';
    }
  }

  /* ---------- interaction ---------- */

  slider.addEventListener('input', () => {
    thetaDeg = Number(slider.value);
    render();
  });

  root.querySelectorAll<HTMLButtonElement>('.ma-snap').forEach((btn) => {
    btn.addEventListener('click', () => {
      thetaDeg = Number(btn.dataset['angle']);
      slider.value = String(thetaDeg);
      render();
    });
  });

  let dragging: Shard | null = null;

  function pointerToWedge(ev: PointerEvent): { r: number; phi: number } {
    const rect = canvas.getBoundingClientRect();
    const x = ev.clientX - rect.left - rect.width / 2;
    const y = ev.clientY - rect.top - rect.height / 2;
    const R = Math.min(rect.width, rect.height) / 2 - 8;
    const th = theta();
    const r = Math.min(Math.hypot(x, y) / R, 0.96);
    let psi = Math.atan2(y, x);
    // fold the pointer angle into the base wedge [0, θ]
    psi = ((psi % (2 * th)) + 2 * th) % (2 * th);
    if (psi > th) psi = 2 * th - psi;
    return { r, phi: psi };
  }

  canvas.addEventListener('pointerdown', (ev) => {
    const { r, phi } = pointerToWedge(ev);
    const th = theta();
    let best: Shard | null = null;
    let bd = 0.18; // grab radius in rFrac units
    for (const s of shards) {
      const sa = s.phiFrac * th;
      const dx = r * Math.cos(phi) - s.rFrac * Math.cos(sa);
      const dy = r * Math.sin(phi) - s.rFrac * Math.sin(sa);
      const d = Math.hypot(dx, dy);
      if (d < bd) {
        bd = d;
        best = s;
      }
    }
    if (best) {
      dragging = best;
      canvas.setPointerCapture(ev.pointerId);
      ev.preventDefault();
    }
  });

  canvas.addEventListener('pointermove', (ev) => {
    if (!dragging) return;
    const { r, phi } = pointerToWedge(ev);
    dragging.rFrac = Math.max(0.12, r);
    dragging.phiFrac = Math.min(0.97, Math.max(0.03, phi / theta()));
    render();
  });

  canvas.addEventListener('pointerup', (ev) => {
    dragging = null;
    canvas.releasePointerCapture(ev.pointerId);
  });

  new ResizeObserver(render).observe(canvas);
  render();
}
