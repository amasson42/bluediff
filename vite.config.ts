import { defineConfig } from 'vite';

export default defineConfig({
  // Relative addresses: a forge can serve the files from any folder.
  base: './',
  worker: { format: 'es' },
  server: { watch: { ignored: ['**/parser/**'] } },
});
