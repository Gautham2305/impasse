// Local UI preview with sample data and no Atlassian: npx vite -c vite.mock.config.js
import { defineConfig, mergeConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import base from './vite.config.js';

export default mergeConfig(base, defineConfig({
  resolve: { alias: { '@forge/bridge': fileURLToPath(new URL('./mock/bridge.js', import.meta.url)) } },
  server: { port: 5199, strictPort: true, host: '127.0.0.1', fs: { allow: ['../..'] } },
}));
