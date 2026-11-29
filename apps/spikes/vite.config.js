import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// One HTML entry per spike. Add new spikes here.
export default defineConfig({
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 1500, // Babylon core is ~1.3 MB before compression; we track size on purpose
    rollupOptions: {
      input: {
        home: resolve(import.meta.dirname, 'index.html'),
        yuhomeStream: resolve(import.meta.dirname, 'yuhome-stream/index.html'),
      },
    },
  },
});
