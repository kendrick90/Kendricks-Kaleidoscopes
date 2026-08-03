# Kendrick's Kaleidoscopes

Interactive mathematics of kaleidoscopes — **Schwarz triangles**, the **Wythoff construction**,
**uniform polyhedra**, and **spherical symmetry** — with live 3D demonstrations and CAD export for
building physical polyhedral kaleidoscopes.

Built in the spirit of the great early-web hobbyist pages (Wayne Schmidt's kaleidoscope pages, the
Oaktree polyhedral kaleidoscopes page) that taught this material before they started disappearing.

## What's here

- **Learn** — lessons that are beginner-approachable but rigorous, with KaTeX math:
  - Schwarz triangles (mirror angles, spherical excess, the four families)
  - The Wythoff construction (generator points, orbit–stabilizer, symbols, face derivation)
- **Explore** — the **Wythoff Explorer**: drag a generator point inside a spherical mirror triangle
  and watch its reflection orbit become a live uniform polyhedron. Snap to the seven special
  positions, toggle the sphere tiling, and **download a watertight STL** of any solid.
- **Build** — (in progress) mirror-panel calculators, tapered-tube DXF flat patterns, and printable
  frames for physical kaleidoscopes.

## Stack

- [Astro](https://astro.build) — static site, MDX content, zero JS on prose pages
- [three.js](https://threejs.org) — 3D demos (loaded only on interactive pages)
- [KaTeX](https://katex.org) — math rendering at build time
- All math (triangle groups, orbits, hulls) computed client-side in `src/lib/wythoff.ts`

## Develop

```sh
npm install
npm run dev       # http://localhost:4321/Kendricks-Kaleidoscopes/
npm run build     # static output in dist/
```

## Deploy

Pushes to `main` deploy automatically to GitHub Pages via `.github/workflows/deploy.yml`.
One-time setup: in the repo settings, set **Pages → Source → GitHub Actions**.

The site is configured for `https://kendrick90.github.io/Kendricks-Kaleidoscopes` (see `site`/`base`
in `astro.config.mjs`); adjust if the repo is renamed or a custom domain is added.
