import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const api = `http://127.0.0.1:${Number(process.env.API_PORT ?? 4480)}`;

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [react()],
  build: { outDir: '../dist', emptyOutDir: true },
  // /files serves uploaded images and logos straight off disk, so the dev
  // server has to proxy it as well as /api.
  server: { port: Number(process.env.WEB_PORT ?? 5174), strictPort: true, fs: { allow: ['..'] }, proxy: { '/api': api, '/files': api } },
});
