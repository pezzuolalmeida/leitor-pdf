// Reconhecimento de texto (OCR) de PDFs escaneados, feito no próprio aparelho.
import { createWorker } from 'tesseract.js';

const asset = (p) => new URL('./ocr/' + p, document.baseURI).href;

// Reconhece as páginas que faltam. `done[n]` guarda o resultado de cada página já feita,
// então dá para pausar e continuar depois.
export async function ocrPages(pdf, { lang, done, onStatus, onPage, shouldStop }) {
  onStatus?.('Preparando o reconhecimento…');
  const worker = await createWorker(lang === 'en' ? 'eng' : 'por', 1, {
    workerPath: asset('worker.min.js'),
    corePath: asset('core'),
    langPath: asset('lang'),
    gzip: true,
  });
  try {
    for (let n = 1; n <= pdf.numPages; n++) {
      if (shouldStop?.()) break;
      if (done[n]) continue;
      const page = await pdf.getPage(n);
      const vp1 = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale: Math.min(3, 1700 / vp1.width) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(vp.width);
      canvas.height = Math.round(vp.height);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      const { data } = await worker.recognize(canvas, {}, { blocks: true });
      done[n] = toParagraphs(data, canvas.height);
      canvas.width = canvas.height = 0;
      page.cleanup();
      await onPage?.(n, done);
    }
  } finally {
    await worker.terminate();
  }
  return done;
}

function toParagraphs(data, H) {
  const paras = [];
  for (const block of data.blocks || []) {
    for (const p of block.paragraphs || []) {
      const lines = (p.lines || [])
        .map((l) => ({ text: (l.text || '').trim(), h: l.bbox.y1 - l.bbox.y0, y0: l.bbox.y0 / H, y1: l.bbox.y1 / H, conf: Math.round(l.confidence) }))
        .filter((l) => l.text);
      if (lines.length) paras.push(lines);
    }
  }
  return paras;
}
