import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: { outDir: 'dist/production' },
  server: {
    host: '127.0.0.1',
    strictPort: true,
    cors: false,
    proxy: {
      '/api': 'http://127.0.0.1:3000',
    },
  },
});
