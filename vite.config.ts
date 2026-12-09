/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import { sitePlugin } from './site/plugin';

export default defineConfig({
  base: './',
  // German copies, landing and info pages, sitemap, offline (see site/plugin.ts)
  plugins: [sitePlugin()],
  worker: { format: 'es' },
  test: { setupFiles: ['tests/setup.ts'] },
  build: {
    target: 'es2022',
    // one page per tool of the suite
    rollupOptions: { input: { main: 'index.html', stack: 'stack.html', via: 'via.html', xtalk: 'xtalk.html', channel: 'channel.html', board: 'board.html' } },
  },
});
