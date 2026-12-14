import { defineConfig } from 'astro/config';
import mdx from '@astrojs/mdx';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';

// https://astro.build/config
export default defineConfig({
  site: 'https://kendrick90.github.io',
  base: '/Kendricks-Kaleidoscopes',
  integrations: [mdx()],
  redirects: {
    '/learn/schwarz-triangles': '/Kendricks-Kaleidoscopes/learn/spherical-kaleidoscopes/',
  },
  markdown: {
    remarkPlugins: [remarkMath],
    rehypePlugins: [rehypeKatex],
  },
});
