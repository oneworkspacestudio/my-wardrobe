import {defineConfig} from 'vite';
import {resolve} from 'node:path';

export default defineConfig({
  root: 'web',
  base: './',
  resolve: {alias: {'@': resolve('web/src')}},
  build: {outDir: resolve('internal/webui/dist'), emptyOutDir: true}
});
