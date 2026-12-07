import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // NAS 하위 경로(/taskstatus/) 배포를 위한 상대 경로 base
  base: './',
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://127.0.0.1:3001' },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
