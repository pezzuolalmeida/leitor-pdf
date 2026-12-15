// Copia o motor de OCR e os idiomas para public/ocr, para o app hospedar tudo sozinho
// (sem depender de outro servidor, e funcionando sem internet depois do primeiro uso).
import { mkdirSync, copyFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const out = 'public/ocr';
mkdirSync(join(out, 'core'), { recursive: true });
mkdirSync(join(out, 'lang'), { recursive: true });
copyFileSync('node_modules/tesseract.js/dist/worker.min.js', join(out, 'worker.min.js'));
for (const f of readdirSync('node_modules/tesseract.js-core')) {
  if (f.endsWith('.wasm.js')) copyFileSync(join('node_modules/tesseract.js-core', f), join(out, 'core', f));
}
for (const lang of ['por', 'eng']) {
  copyFileSync(`node_modules/@tesseract.js-data/${lang}/4.0.0_best_int/${lang}.traineddata.gz`, join(out, 'lang', `${lang}.traineddata.gz`));
}
console.log('OCR copiado para', out);
