import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base so the build works on GitHub Pages sub-paths and inside Capacitor.
  base: './',
  build: {
    target: 'es2020',
  },
  server: {
    host: true,
  },
});
