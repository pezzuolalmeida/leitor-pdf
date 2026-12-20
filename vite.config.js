import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';

// Gera o sw.js com a lista de arquivos do build, para o app abrir sem internet.
const swPlugin = {
  name: 'leitor-sw',
  apply: 'build',
  generateBundle(_opts, bundle) {
    const files = Object.keys(bundle).filter((f) => !f.endsWith('.map'));
    const extra = ['./', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png'];
    const src = readFileSync('src/sw.js', 'utf8')
      .replace('__VERSION__', Date.now().toString(36))
      .replace('__PRECACHE__', JSON.stringify([...extra, ...files]));
    this.emitFile({ type: 'asset', fileName: 'sw.js', source: src });
  },
};

export default defineConfig({
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
  worker: { format: 'es' },
  plugins: [swPlugin],
});
