import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    // one page per tool of the suite
    rollupOptions: { input: { main: 'index.html', via: 'via.html', xtalk: 'xtalk.html', channel: 'channel.html' } },
  },
});
