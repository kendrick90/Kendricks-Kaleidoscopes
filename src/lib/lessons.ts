/**
 * lessons.ts — the ordered Learn path. The Lesson layout reads this to show
 * "Lesson k of N" and previous/next links, and the Learn index renders its
 * cards from it, so the order lives in exactly one place.
 */
export interface LessonInfo {
  slug: string;
  title: string;
  blurb: string;
}

export const LESSONS: LessonInfo[] = [
  {
    slug: 'what-is-a-kaleidoscope',
    title: 'What is a kaleidoscope?',
    blurb:
      "Brewster's 1816 invention, the makers who followed, and where mirror patterns sit among all the symmetry patterns there are. Start here.",
  },
  {
    slug: 'two-mirrors',
    title: 'Two mirrors',
    blurb:
      'The simplest kaleidoscope and the rule behind every other one: mirror angles of 180°/n, bounce counts, odd seams, and the dark open edge.',
  },
  {
    slug: 'the-third-mirror',
    title: 'The third mirror',
    blurb:
      'Where you put the third mirror decides everything: parallel gives an endless plane, square to both gives a prism, tilted gives a sphere.',
  },
  {
    slug: 'spherical-kaleidoscopes',
    title: 'Spherical kaleidoscopes',
    blurb:
      'Tapered mirrors, the three polyhedral cells, why one corner is always 90°, and how to read the corners as 2-, 3-, 4- and 5-fold axes.',
  },
  {
    slug: 'cutting-the-face',
    title: 'How much of a face?',
    blurb:
      'The same cube or octahedron can come from different mirror cells. Fewer mirrors means bigger face pieces, and more work for the object.',
  },
  {
    slug: 'wythoff-construction',
    title: 'The Wythoff construction',
    blurb:
      "One point, three mirrors, a polyhedron. Wythoff symbols, orbit counting, and reading a solid's faces straight off the kaleidoscope.",
  },
  {
    slug: 'what-mirrors-cannot-do',
    title: 'What mirrors cannot do',
    blurb:
      'Snub solids, star triangles that overlap themselves, and the glide and spin patterns that no arrangement of mirrors can make.',
  },
];

export function lessonIndex(pathname: string): number {
  return LESSONS.findIndex((l) => pathname.replace(/\/$/, '').endsWith(`/learn/${l.slug}`));
}
