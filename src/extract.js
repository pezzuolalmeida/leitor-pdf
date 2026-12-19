// Transforma o texto de um PDF em um "livro": blocos de título, parágrafo e nota,
// sem cabeçalhos, rodapés, números de página e hifenização de fim de linha.
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export const MODEL_VERSION = 16;

export async function loadPdf(blob) {
  const data = new Uint8Array(await blob.arrayBuffer());
  return pdfjs.getDocument({ data, isEvalSupported: false }).promise;
}

export async function renderThumb(pdf, width = 160) {
  const page = await pdf.getPage(1);
  const vp1 = page.getViewport({ scale: 1 });
  const vp = page.getViewport({ scale: width / vp1.width });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(vp.width);
  canvas.height = Math.round(vp.height);
  await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
  page.cleanup();
  return canvas.toDataURL('image/jpeg', 0.75);
}

const LIG = { 'ﬀ': 'ff', 'ﬁ': 'fi', 'ﬂ': 'fl', 'ﬃ': 'ffi', 'ﬄ': 'ffl', 'ﬅ': 'ft', 'ﬆ': 'st' };
const SUP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };
const fixText = (s) => s.replace(/[ﬀ-ﬆ]/g, (c) => LIG[c] || c).replace(/\s+/g, ' ');
export const toSup = (d) => d.replace(/\d/g, (c) => SUP[c]);

// ---------- 0. Figuras e tabelas: onde a página tem imagens ou desenhos ----------
const PAINT = new Set(['stroke', 'closeStroke', 'fill', 'eoFill', 'fillStroke', 'eoFillStroke', 'closeFillStroke', 'closeEOFillStroke'].map((k) => pdfjs.OPS[k]));
const IMAGES = new Set(['paintImageXObject', 'paintInlineImageXObject', 'paintImageMaskXObject'].map((k) => pdfjs.OPS[k]));

function drawingBoxes(ops, W, H) {
  if (!ops) return [];
  const { fnArray, argsArray } = ops;
  const O = pdfjs.OPS;
  let m = [1, 0, 0, 1, 0, 0];
  const stack = [];
  const mul = (m, t) => [m[0] * t[0] + m[2] * t[1], m[1] * t[0] + m[3] * t[1], m[0] * t[2] + m[2] * t[3], m[1] * t[2] + m[3] * t[3], m[0] * t[4] + m[2] * t[5] + m[4], m[1] * t[4] + m[3] * t[5] + m[5]];
  const box = (x0, y0, x1, y1) => {
    const pts = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
  };
  const out = [];
  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i], a = argsArray[i];
    if (fn === O.save) stack.push(m);
    else if (fn === O.restore) m = stack.pop() || m;
    else if (fn === O.transform) m = mul(m, a);
    else if (fn === O.paintFormXObjectBegin) { stack.push(m); if (a?.[0]) m = mul(m, a[0]); }
    else if (fn === O.paintFormXObjectEnd) m = stack.pop() || m;
    else if (IMAGES.has(fn)) out.push(box(0, 0, 1, 1));
    else if (fn === O.constructPath && PAINT.has(fnArray[i + 1])) {
      const mm = a?.[2];
      if (mm && Number.isFinite(mm[0])) out.push(box(mm[0], mm[1], mm[2], mm[3]));
    }
  }
  // fundo da página inteira não conta
  const boxes = out.filter((b) => !(b.x1 - b.x0 > W * 0.85 && b.y1 - b.y0 > H * 0.8) && (b.x1 - b.x0 > 1 || b.y1 - b.y0 > 1));
  // junta desenhos próximos (barras de um gráfico, linhas de uma tabela)
  const regions = [];
  for (const b of boxes) {
    let r = { ...b };
    for (let k = regions.length - 1; k >= 0; k--) {
      const q = regions[k];
      if (r.x0 - 8 < q.x1 && q.x0 - 8 < r.x1 && r.y0 - 8 < q.y1 && q.y0 - 8 < r.y1) {
        r = { x0: Math.min(r.x0, q.x0), y0: Math.min(r.y0, q.y0), x1: Math.max(r.x1, q.x1), y1: Math.max(r.y1, q.y1) };
        regions.splice(k, 1);
        k = regions.length; // recomeça: a região cresceu
      }
    }
    regions.push(r);
  }
  return regions.filter((r) => r.x1 - r.x0 >= W * 0.15 && r.y1 - r.y0 >= H * 0.04 && r.y0 < H * 0.93 && r.y1 > H * 0.07);
}

// ---------- 1. Linhas e segmentos de uma página ----------
function readPage(items, W, H, ops) {
  const its = [];
  for (const it of items) {
    if (typeof it.str !== 'string' || !it.str) continue;
    const [a, b, c, d, e, f] = it.transform;
    // texto girado (rotação mexe em b e c juntos); itálico só inclina (c), e esse fica
    if (Math.abs(b) > Math.abs(a) * 0.2) continue;
    const size = Math.abs(d) || Math.hypot(c, d) || it.height || 10;
    its.push({ x: e, y: f, w: it.width, size, str: it.str });
  }
  its.sort((p, q) => q.y - p.y || p.x - q.x);

  const lines = [];
  for (const it of its) {
    const line = lines[lines.length - 1];
    if (line && Math.abs(line.y - it.y) <= Math.max(line.size, it.size) * 0.5) {
      line.items.push(it);
      if (it.size > line.size) { line.size = it.size; line.y = it.y; }
    } else {
      lines.push({ y: it.y, size: it.size, items: [it] });
    }
  }

  const segs = [];
  for (const line of lines) {
    line.items.sort((p, q) => p.x - q.x);
    let cur = null;
    for (const it of line.items) {
      const end = cur ? cur.x2 : null;
      // corte de coluna: espaço grande perto do meio da página, ou enorme em qualquer lugar (tabelas).
      // Espaço largo de texto justificado numa coluna estreita não é corte.
      const gap = cur ? it.x - end : 0;
      const nearMiddle = cur && end < W * 0.62 && it.x > W * 0.38;
      if (!cur || (gap > line.size * 1.2 && nearMiddle) || gap > line.size * 3) {
        if (cur) segs.push(cur);
        // tamanho do próprio trecho: a mesma altura pode ter um título na outra coluna
        cur = { x: it.x, x2: it.x + it.w, y: it.y, size: it.size, text: '' };
      } else if (it.x - end > line.size * 0.15 && !cur.text.endsWith(' ') && !it.str.startsWith(' ')) {
        cur.text += ' ';
      }
      // número pequeno e elevado = chamada de nota de rodapé
      const t = it.str;
      // número menor e acima da linha = chamada de nota (cada programa desenha o "¹" de um tamanho)
      const raised = it.y - line.y > it.size * 0.12;
      if (cur.text && /^\s*\d{1,3}\s*$/.test(t) && (it.size < line.size * 0.78 || (it.size < line.size * 0.92 && raised))) cur.text += toSup(t.trim());
      else cur.text += t;
      cur.x2 = Math.max(cur.x2, it.x + it.w);
      if (it.size > cur.size && it.str.trim().length > 1) { cur.size = it.size; cur.y = it.y; }
    }
    if (cur) segs.push(cur);
  }
  for (const s of segs) s.text = fixText(s.text).trim();
  let kept = segs.filter((s) => s.text);

  // Figuras: o texto de dentro (rótulos, células de tabela) vira parte da imagem.
  // Uma caixa cheia de texto corrido é um quadro de texto, não figura: fica como texto.
  const inside = (s, r) => { const cx = (s.x + s.x2) / 2; return cx > r.x0 - 2 && cx < r.x1 + 2 && s.y > r.y0 - 2 && s.y < r.y1 + 2; };
  const figs = [];
  for (const r of drawingBoxes(ops, W, H)) {
    const txt = kept.filter((s) => inside(s, r));
    if (txt.filter((s) => s.text.length > 50).length >= 3) continue;
    figs.push(r);
    kept = kept.filter((s) => !inside(s, r));
  }
  for (const r of figs) {
    const seg = { fig: true, box: [r.x0, r.y0, r.x1, r.y1], x: r.x0, x2: r.x1, y: r.y1, size: 0, text: '' };
    const at = kept.findIndex((s) => s.y < r.y1);
    kept.splice(at < 0 ? kept.length : at, 0, seg);
  }

  // Colunas: só reordena se a página tiver de fato duas colunas.
  const mid = W / 2;
  for (const s of kept) {
    // primeiro onde o trecho começa: um pedaço curto no início da coluna direita é da direita
    if (s.x >= mid - W * 0.03) s.col = 'R';
    else if (s.x2 <= mid + W * 0.03) s.col = 'L';
    else s.col = 'F';
  }
  const nL = kept.filter((s) => s.col === 'L' && s.text.length > 15).length;
  const nR = kept.filter((s) => s.col === 'R' && s.text.length > 15).length;
  const twoCol = nL >= 6 && nR >= 6 && Math.min(nL, nR) / kept.length > 0.25;
  let ordered = kept;
  if (twoCol) {
    ordered = [];
    let L = [], R = [];
    const flush = () => { ordered.push(...L, ...R); L = []; R = []; };
    for (const s of kept) {
      if (s.col === 'F') { flush(); ordered.push(s); } else (s.col === 'L' ? L : R).push(s);
    }
    flush();
  } else {
    for (const s of kept) s.col = 'F';
  }
  return { W, H, segs: ordered };
}

// ---------- 2. Livro inteiro ----------
export async function extractBook(pdf, onProgress) {
  const pages = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    const ops = await page.getOperatorList().catch(() => null);
    const pg = readPage(tc.items, vp.width, vp.height, ops);
    pg.n = p;
    pages.push(pg);
    page.cleanup();
    if (onProgress && (p % 3 === 0 || p === pdf.numPages)) onProgress(p / pdf.numPages);
  }

  const totalChars = pages.reduce((n, pg) => n + pg.segs.reduce((m, s) => m + s.text.length, 0), 0);
  const scanned = totalChars / Math.max(1, pages.length) < 80;

  // Tamanho de letra do corpo do texto (mediana ponderada pelo tamanho do texto).
  const hist = new Map();
  for (const pg of pages) for (const s of pg.segs) {
    if (s.fig) continue;
    const k = Math.round(s.size * 2) / 2;
    hist.set(k, (hist.get(k) || 0) + s.text.length);
  }
  let body = 10, best = -1;
  for (const [k, v] of hist) if (v > best) { best = v; body = k; }

  // Linhas repetidas (cabeçalhos, rodapés, marcas d'água) e números de página.
  const norm = (t) => t.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
  const marginCount = new Map(), anyCount = new Map();
  for (const pg of pages) {
    const seenM = new Set(), seenA = new Set();
    for (const s of pg.segs) {
      if (s.fig) continue;
      const k = norm(s.text);
      if (s.y > pg.H * 0.9 || s.y < pg.H * 0.1) seenM.add(k);
      if (s.text.length < 70) seenA.add(k + '@' + Math.round((s.y / pg.H) * 40));
    }
    for (const k of seenM) marginCount.set(k, (marginCount.get(k) || 0) + 1);
    for (const k of seenA) anyCount.set(k, (anyCount.get(k) || 0) + 1);
  }
  const N = pages.length;
  const isJunk = (s, pg) => {
    const k = norm(s.text);
    const inMargin = s.y > pg.H * 0.9 || s.y < pg.H * 0.1;
    if (inMargin && /^[#\s\-–—|.·]*$/.test(k)) return true; // número de página
    if (inMargin && /^(página|page|p\.)?\s*[ivxlcdm]+$/i.test(s.text.trim())) return true;
    if (N >= 4 && inMargin && (marginCount.get(k) || 0) >= Math.max(3, N * 0.2)) return true;
    if (N >= 6 && (anyCount.get(k + '@' + Math.round((s.y / pg.H) * 40)) || 0) >= Math.max(3, N * 0.3)) return true;
    return false;
  };

  // Espaçamento típico entre linhas.
  const gaps = [];
  for (const pg of pages) for (let i = 1; i < pg.segs.length; i++) {
    const a = pg.segs[i - 1], b = pg.segs[i];
    const g = a.y - b.y;
    if (a.col === b.col && g > 0 && g < body * 3 && Math.abs(a.size - body) < 1 && Math.abs(b.size - body) < 1) gaps.push(g);
  }
  gaps.sort((a, b) => a - b);
  const lineGap = gaps.length ? gaps[Math.floor(gaps.length / 2)] : body * 1.2;

  const blocks = [];
  let para = null; // parágrafo em construção
  let prev = null; // linha anterior do corpo
  const numbered = (t) => /^(\d+(\.\d+)*\.?|[IVXLC]+\.)\s+\S/.test(t);
  // citações no fim ("… sono. [1, 2]" ou "(Silva, 2019)") não impedem de ver o fim da frase
  const stripCite = (t) => t.replace(/\s*(\[[\d,;\s–-]+\]|\([^()]{1,40}\d{4}[a-z]?\))$/, '');
  const endsSentence0 = (t) => /[.!?:…]["'”’»)\]]?$/.test(t) || /[.!?]["'”’»)\]]?[¹²³⁴⁵⁶⁷⁸⁹⁰]+$/.test(t);
  const endsSentence = (t) => endsSentence0(t) || endsSentence0(stripCite(t));
  const pushText = (blk, t) => {
    if (!blk.text) { blk.text = t; return; }
    if (/[A-Za-zÀ-ÿ][-\u00AD\u2010\u2011]$/.test(blk.text) && /^[a-zà-ÿ]/.test(t)) blk.text = blk.text.slice(0, -1) + t;
    else if (/\d[–—-]$/.test(blk.text) && /^\d/.test(t)) blk.text += t; // intervalos: 10–20
    else blk.text += ' ' + t;
  };
  let notes = []; // notas de rodapé esperam o parágrafo terminar
  const close = () => {
    if (para && para.text) blocks.push(para);
    para = null;
    for (const n of notes) blocks.push(n);
    notes = [];
  };

  // margens de cada coluna em cada página
  const pageBounds = pages.map((pg) => {
    const bounds = {};
    for (const s of pg.segs) {
      if (s.text.length < 30 || Math.abs(s.size - body) > 1) continue;
      const b = (bounds[s.col] ||= { l: Infinity, r: -Infinity, n: 0 });
      b.l = Math.min(b.l, s.x); b.r = Math.max(b.r, s.x2); b.n++;
    }
    // uma ou duas linhas não bastam para saber onde ficam as margens: usa as típicas do livro
    for (const k of Object.keys(bounds)) if (bounds[k].n < 3) delete bounds[k];
    return bounds;
  });
  // margens típicas do livro, para páginas sem linhas longas (créditos, dedicatória…)
  const med = (arr) => { const a = arr.filter(Number.isFinite).sort((x, y) => x - y); return a.length ? a[Math.floor(a.length / 2)] : null; };
  const typL = med(pageBounds.map((b) => b.F?.l)), typR = med(pageBounds.map((b) => b.F?.r));

  for (const [pi, pg] of pages.entries()) {
    const segs = pg.segs.filter((s) => s.fig || !isJunk(s, pg));
    const bounds = pageBounds[pi];
    for (const s of segs) {
      if (s.fig) {
        close();
        blocks.push({ t: 'f', text: '', page: pg.n, box: s.box });
        prev = null;
        continue;
      }
      const b = bounds[s.col]
        || (s.col === 'F' && typL != null && typR > typL ? { l: typL, r: typR } : { l: pg.W * 0.1, r: pg.W * 0.9 });
      const center = (s.x + s.x2) / 2;
      const isCaps = s.text.length >= 4 && s.text.length < 60 && s.text === s.text.toUpperCase() && /[A-ZÀ-Ý]{3}/.test(s.text);
      const centered = Math.abs(center - pg.W / 2) < pg.W * 0.08 && s.x > b.l + body * 2;
      let kind = 'p';
      const shortTitle = s.text.length <= 100 && !/[.,;]$/.test(s.text);
      if ((s.size >= body * 1.2 && s.text.length <= 150) || (isCaps && centered)
        || (shortTitle && s.size >= body * 1.1)
        || (shortTitle && numbered(s.text) && s.size >= body * 1.05)) kind = 'h';
      else if (s.size <= body * 0.88 && s.y < pg.H * 0.35) kind = 'n';

      if (kind === 'h') {
        const last = blocks[blocks.length - 1];
        if (!para && last && last.t === 'h' && last.page === pg.n && prev === null) { pushText(last, s.text); continue; }
        close();
        para = { t: 'h', text: '', page: pg.n };
        pushText(para, s.text);
        close();
        prev = null;
        continue;
      }
      if (kind === 'n') {
        let note = notes[notes.length - 1];
        if (!note || note.page !== pg.n || /^[¹²³⁴⁵⁶⁷⁸⁹⁰\d*†]/.test(s.text)) { note = { t: 'n', text: '', page: pg.n }; notes.push(note); }
        pushText(note, s.text);
        continue;
      }

      let fresh = !para;
      if (!fresh && prev) {
        const samePlace = prev.page === pg.n && prev.col === s.col;
        const indented = s.x > b.l + body * 0.8 && s.x < b.l + body * 6;
        const prevShort = prev.x2 < prev.r - body * 3;
        const curShort = s.x2 < b.r - body * 3;
        if (samePlace) {
          const gap = prev.y - s.y;
          if (gap > lineGap * 1.5 || gap < 0) fresh = true;
          else if (indented && endsSentence(prev.text)) fresh = true; // recuo deslocado (referências) continua
          else if (gap > lineGap * 1.25 && endsSentence(prev.text)) fresh = true; // parágrafos separados por espaço, sem recuo
          else if (prevShort && endsSentence(prev.text)) fresh = true;
          else if (prevShort && curShort) fresh = true; // linhas curtas seguidas: lista, créditos, endereço
          else if (prev.centered && centered) fresh = true;
        } else {
          // a página anterior terminou bem antes do fim (créditos, fim de capítulo): é outro parágrafo
          const endedEarly = prev.page !== pg.n && prev.y > prev.H * 0.3;
          fresh = endedEarly || (endsSentence(prev.text) && (indented || prevShort));
          if (/^[a-zà-ÿ]/.test(s.text) && !endsSentence(prev.text)) fresh = false; // começa minúscula: continua a frase
        }
      }
      if (fresh) { close(); para = { t: 'p', text: '', page: pg.n }; }
      pushText(para, s.text);
      if (fresh || !para.text) para.c = centered; else if (!centered) para.c = false;
      prev = { page: pg.n, col: s.col, y: s.y, x2: s.x2, r: b.r, text: s.text, centered, H: pg.H };
    }
  }
  close();

  // Junta títulos seguidos e remove blocos vazios
  const out = [];
  for (const b of blocks) {
    b.text = b.text.replace(/\s+/g, ' ').trim();
    if (!b.text && b.t !== 'f') continue;
    out.push(b);
  }

  const outline = await readOutline(pdf).catch(() => []);
  return finishModel(out, { scanned, numPages: pdf.numPages, outline });
}

// Seções (cortes em títulos ou a cada ~40 mil caracteres, para a tela ficar leve) e idioma.
export function finishModel(blocks, extra) {
  const sections = [0];
  let acc = 0;
  blocks.forEach((b, i) => {
    if (i === 0) return;
    if ((b.t === 'h' && acc > 3000) || acc > 40000) { sections.push(i); acc = 0; }
    acc += b.text.length;
  });
  const sample = blocks.slice(0, 200).map((b) => b.text).join(' ').toLowerCase();
  const count = (re) => (sample.match(re) || []).length;
  const lang = count(/\b(the|and|of|is|that|with)\b/g) > count(/\b(de|que|não|para|com|uma|os)\b/g) ? 'en' : 'pt-BR';
  return { v: MODEL_VERSION, blocks, sections, lang, outline: [], ...extra };
}

// ---------- Livro a partir do OCR (PDF escaneado) ----------
// pages[n] = parágrafos; cada parágrafo = linhas { text, h, y0, y1, conf } (y em fração da altura).
export function modelFromOcr(pages, numPages) {
  const all = [];
  for (let n = 1; n <= numPages; n++) for (const para of pages[n] || []) for (const l of para) all.push(l);
  const hs = all.map((l) => l.h).sort((a, b) => a - b);
  const body = hs.length ? hs[Math.floor(hs.length / 2)] : 20;
  // OCR erra uma letra ou outra: compara cabeçalhos pelo começo, só com letras
  const norm = (t) => t.toLowerCase().replace(/[^a-zà-ÿ]/g, '').slice(0, 16);
  const repeated = new Map();
  for (let n = 1; n <= numPages; n++) {
    const seen = new Set();
    for (const para of pages[n] || []) for (const l of para) if (l.y0 < 0.08 || l.y1 > 0.92) seen.add(norm(l.text));
    for (const k of seen) repeated.set(k, (repeated.get(k) || 0) + 1);
  }
  const junk = (l) => {
    const margin = l.y0 < 0.08 || l.y1 > 0.92;
    if (margin && /^[\divxlcdm\s\-–—.|]*$/i.test(l.text)) return true; // número de página
    if (margin && numPages >= 2 && norm(l.text).length >= 4 && (repeated.get(norm(l.text)) || 0) >= Math.max(2, Math.ceil(numPages * 0.25))) return true;
    if (l.conf != null && l.conf < 35 && l.text.length < 6) return true; // sujeira (manchas, bordas)
    if (!/[\p{L}\d]{2}/u.test(l.text)) return true; // sem duas letras seguidas: risco, mancha, borda
    return false;
  };
  const endsSentence = (t) => /[.!?:…]["'”’»)\]]?$/.test(t);
  const join = (a, t) => (!a ? t : /[A-Za-zÀ-ÿ][-\u00AD\u2010]$/.test(a) && /^[a-zà-ÿ]/.test(t) ? a.slice(0, -1) + t : a + ' ' + t);
  const blocks = [];
  for (let n = 1; n <= numPages; n++) {
    let first = true;
    for (const para of pages[n] || []) {
      const lines = para.filter((l) => !junk(l));
      if (!lines.length) continue;
      const text = lines.reduce((acc, l) => join(acc, l.text.trim()), '').replace(/\s+/g, ' ').trim();
      if (!text) continue;
      const tall = lines.every((l) => l.h > body * 1.3);
      if (tall && text.length <= 120 && !/[.,;]$/.test(text)) { blocks.push({ t: 'h', text, page: n }); first = false; continue; }
      const last = blocks[blocks.length - 1];
      // parágrafo que continua da página anterior: termina sem ponto e o próximo começa minúsculo
      if (first && last && last.t === 'p' && !endsSentence(last.text) && /^[a-zà-ÿ]/.test(text)) last.text = join(last.text, text);
      else blocks.push({ t: 'p', text, page: n });
      first = false;
    }
  }
  return finishModel(blocks, { scanned: false, ocr: true, numPages });
}

async function readOutline(pdf) {
  const items = (await pdf.getOutline()) || [];
  const res = [];
  const walk = async (list, depth) => {
    for (const it of list) {
      if (res.length > 300) return;
      let page = null;
      try {
        const dest = typeof it.dest === 'string' ? await pdf.getDestination(it.dest) : it.dest;
        if (dest && dest[0]) page = (await pdf.getPageIndex(dest[0])) + 1;
      } catch { /* destino inválido */ }
      if (page) res.push({ title: fixText(it.title || '').trim(), page, depth });
      if (it.items?.length && depth < 2) await walk(it.items, depth + 1);
    }
  };
  await walk(items, 0);
  return res;
}

// ---------- utilidades compartilhadas ----------
export function splitSentences(text) {
  const parts = text.split(/(?<=[.!?…]["'”’»)\]]?[¹²³⁴⁵⁶⁷⁸⁹⁰]*)\s+(?=["'“‘«(\[]?[A-ZÀ-Ý0-9¿¡—–-])/u);
  return parts.filter((p) => p.trim());
}

// Texto para a voz: tira chamadas de nota, referências e links.
export function speechText(t) {
  return t
    .replace(/[¹²³⁴⁵⁶⁷⁸⁹⁰]+/g, '')
    .replace(/\[(\d+[\s,–-]*)+\]/g, '')
    .replace(/https?:\/\/\S+|www\.\S+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
