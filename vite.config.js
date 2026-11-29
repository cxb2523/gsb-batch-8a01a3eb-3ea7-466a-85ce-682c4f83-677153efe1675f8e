import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

export default defineConfig({
  base: '/',
  server: { port: 8137, strictPort: true },
  preview: { port: 8138, strictPort: true },
  // The page says which pulsr it is at the foot of its control list.
  define: { __PULSR_VERSION__: JSON.stringify(version) },
});
