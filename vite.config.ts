import { defineConfig } from 'vite';

export default defineConfig({
  // Relative addresses: a forge can serve the files from any folder.
  base: './',
  worker: { format: 'es' },
  build: { cssTarget: ['chrome123', 'firefox121', 'safari17.5'] },
  server: { watch: { ignored: ['**/parser/**'] } },
});
