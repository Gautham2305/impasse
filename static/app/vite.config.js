import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

// The page shares the pure domain code (compile, solver, explain, canvas) with
// the backend for live what-if. Those modules never call node:crypto; the shim
// only satisfies the import graph and throws if anything ever does.
export default defineConfig({
  base: './',
  plugins: [react()],
  resolve: { alias: { 'node:crypto': fileURLToPath(new URL('./src/crypto-shim.js', import.meta.url)) } },
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2020', assetsInlineLimit: 0, modulePreload: { polyfill: false } },
});
