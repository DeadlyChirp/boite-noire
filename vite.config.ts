import { defineConfig } from 'vite';

export default defineConfig({
  root: 'web',
  build: { outDir: '../dist', emptyOutDir: true, target: 'es2023' },
  server: { port: 8811, strictPort: true, proxy: { '/api': 'http://localhost:8812' }, fs: { allow: ['..'] } },
  preview: { port: 8811, strictPort: true },
});
