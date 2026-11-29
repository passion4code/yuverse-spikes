import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// One HTML entry per spike. Add new spikes here.
export default defineConfig({
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 2000, // engines are big; we measure size on purpose
    rollupOptions: {
      input: {
        home: resolve(import.meta.dirname, 'index.html'),
        yuhome: resolve(import.meta.dirname, 'yuhome/index.html'),
        yuhomeBabylon: resolve(import.meta.dirname, 'yuhome-babylon/index.html'),
        yuhomeStream: resolve(import.meta.dirname, 'yuhome-stream/index.html'),
      },
    },
  },
});
