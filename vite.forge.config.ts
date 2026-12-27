import { defineConfig } from 'vite';

/** The files to copy into a forge. `bluediff.js` keeps its name; the others change name with their content. */
export default defineConfig({
  base: './',
  publicDir: false,
  worker: { format: 'es' },
  build: {
    outDir: 'dist/forge',
    modulePreload: false,
    // Browsers that know light-dark(). For older ones, the build replaces it with something that a forge's page does not support.
    cssTarget: ['chrome123', 'firefox121', 'safari17.5'],
    rollupOptions: {
      input: 'src/forge/main.ts',
      output: { entryFileNames: 'bluediff.js', chunkFileNames: '[name]-[hash].js', assetFileNames: '[name]-[hash][extname]' },
    },
  },
});
