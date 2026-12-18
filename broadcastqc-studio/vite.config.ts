import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base './' permite publicar en https://usuario.github.io/<repo>/ sin configurar el nombre del repo.
export default defineConfig({
  base: './',
  plugins: [react()],
  optimizeDeps: {
    // @ffmpeg/ffmpeg crea su propio worker con new URL(...); no debe pre-empaquetarse.
    exclude: ['@ffmpeg/ffmpeg', '@ffmpeg/util'],
  },
  worker: {
    format: 'es',
  },
  server: {
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  },
  preview: {
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  },
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 1200,
  },
});
