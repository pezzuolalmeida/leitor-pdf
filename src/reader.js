import { h, icon, toast, sheet, applyTheme, closeAllSheets } from './ui.js';
import {
  getBookMeta, getFile, getModel, setModel, getPos, setPos, getHighlights, setHighlights,
  saveBookMeta, loadSettings, saveSettings, getTranslation, setTranslation, getOcr, setOcr,
} from './store.js';
import { lookup, searchUrl } from './dictionary.js';
import { bookMarkdown, download, share } from './export.js';
import { createEngine, batches, mozillaReady, builtInStatus } from './translate.js';
import { loadPdf, extractBook, splitSentences, speechText, MODEL_VERSION, modelFromOcr } from './extract.js';
import { extractEpub, EpubArchive } from './epub.js';
import { startTracking, markFinished } from './stats.js';
import { checkTranslation, applyGlossary, usesTerm } from './trcheck.js';
import { NATURAL_VOICES, isDownloaded, downloadVoice, removeVoice, voiceSizes, getEngine, currentEngine, disposeEngine } from './tts.js';

// 0,1 s de silêncio: destrava o áudio dentro do toque
const SILENCE = 'data:audio/wav;base64,UklGRmQGAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YUAGAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const THEMES = [
  ['papel', 'Papel'], ['sepia', 'Sépia'], ['noite', 'Noite'], ['eink', 'E-ink'], ['contraste', 'Contraste'],
];
const COLORS = [['amarelo', 'Amarelo'], ['verde', 'Verde'], ['azul', 'Azul'], ['rosa', 'Rosa']];
const colorName = (c) => (COLORS.find(([v]) => v === c) || COLORS[0])[1].toLowerCase();
const SUPS = '¹²³⁴⁵⁶⁷⁸⁹⁰';
const supToNum = (s) => [...s].map((c) => (SUPS.indexOf(c) === 9 ? 0 : SUPS.indexOf(c) + 1)).join('');
const ago = (t) => {
  const h = (Date.now() - t) / 36e5;
  if (h < 24) return `há ${Math.max(1, Math.round(h))} hora${Math.round(h) > 1 ? 's' : ''}`;
  const d = Math.round(h / 24);
  return d === 1 ? 'ontem' : `há ${d} dias`;
};

export async function openReader(root, id, opts = {}) {
  const meta = await getBookMeta(id);
  if (!meta) { location.hash = '#/'; return () => {}; }
  const file = await getFile(id);
  const S = loadSettings();
  let pdf = null;
  const getPdf = async () => (pdf ||= await loadPdf(file));
  const isEpub = meta.format === 'epub';
  let epubArc = null;
  const getEpub = async () => (epubArc ||= await EpubArchive.from(file));
  // "pág. 12 do PDF" ou "cap. 3" (EPUB não tem páginas fixas)
  const where = (b) => (isEpub ? `cap. ${blocks[b]?.page ?? 1}` : `pág. ${blocks[b]?.page ?? 1} do PDF`);
  let disposed = false;

  // ---------- estrutura da tela ----------
  const pagesEl = h('div', { class: 'pages' });
  const chapterEl = h('div', { class: 'chapter-name' });
  const ticks = h('div', { class: 'ticks', 'aria-hidden': 'true' });
  const viewport = h('main', { class: 'viewport', 'aria-label': 'Texto do livro' }, pagesEl);
  const pdfView = h('div', { class: 'pdfview', hidden: true });
  const status = h('div', { class: 'status', 'aria-live': 'polite' });
  const range = h('input', { type: 'range', min: 0, max: 1000, value: 0, 'aria-label': 'Posição no livro' });
  const trBtn = h('button', { class: 'icon-btn tr-btn', 'aria-label': 'Traduzir para português', 'aria-pressed': 'false', html: icon.translate, hidden: true });
  const listenBtn = h('button', { class: 'listen', 'aria-label': 'Ouvir a partir daqui', html: icon.headphones });
  const top = h('header', { class: 'bar top' },
    h('a', { class: 'icon-btn', href: '#/', 'aria-label': 'Voltar à biblioteca', html: icon.back }),
    h('div', { class: 'title' }, h('div', { class: 'book-name' }, meta.title), chapterEl),
    trBtn,
    h('button', { class: 'icon-btn aa', 'aria-label': 'Texto e luz', onClick: () => openSettings() }, 'Aa'),
    h('button', { class: 'icon-btn', 'aria-label': 'Mais opções', html: icon.more, onClick: () => openMore() }));
  const bottom = h('footer', { class: 'bar bottom' }, h('div', { class: 'range-wrap' }, ticks, range), listenBtn);
  const audio = buildAudioBar();
  const warm = h('div', { class: 'overlay warm', 'aria-hidden': 'true' });
  const dim = h('div', { class: 'overlay dim', 'aria-hidden': 'true' });
  // Régua de foco: uma faixa clara na linha que você está lendo; o resto da página esmaece.
  const ruler = (() => {
    const dimTop = h('div', { class: 'ruler-dim top' }), band = h('div', { class: 'ruler-band' }), dimBot = h('div', { class: 'ruler-dim bottom' });
    const el = h('div', { class: 'ruler', 'aria-hidden': 'true', hidden: true }, dimTop, band, dimBot);
    let y = null;
    const bandH = () => S.fontSize * S.lineHeight * 2 + 10;
    const place = (ny) => {
      const cs = getComputedStyle(viewport);
      const min = parseFloat(cs.paddingTop) - 6;
      const max = viewport.clientHeight - parseFloat(cs.paddingBottom) - bandH() + 6;
      y = Math.max(min, Math.min(max, ny));
      dimTop.style.height = y + 'px';
      band.style.top = y + 'px';
      band.style.height = bandH() + 'px';
      dimBot.style.top = y + bandH() + 'px';
    };
    return {
      el,
      on: () => !!S.ruler && mode === 'livro',
      update() { el.hidden = !this.on(); if (this.on()) place(y ?? 0); },
      reset() { if (this.on()) place(0); },
      moveTo(clientY) { place(clientY - viewport.getBoundingClientRect().top - bandH() / 2); },
      contains(clientY) { const r = band.getBoundingClientRect(); return clientY >= r.top && clientY <= r.bottom; },
      toSpan(sp) { const r = sp.getClientRects()[0]; if (r && this.on()) place(r.top - viewport.getBoundingClientRect().top - 6); },
      follow() {},
    };
  })();
  const app = h('div', { class: 'reader' }, top, viewport, ruler.el, pdfView, status, bottom, audio.el, warm, dim);
  root.replaceChildren(app);

  // ---------- modelo (modo livro) ----------
  let model = await getModel(id);
  if (model?.ocr && model.v !== MODEL_VERSION) {
    const saved = await getOcr(id);
    if (Object.keys(saved.pages || {}).length) { model = modelFromOcr(saved.pages, model.numPages); await setModel(id, model); }
  }
  if (!model || model.v !== MODEL_VERSION) {
    const bar = h('div', { class: 'bar-fill', style: { width: '0%' } });
    const label = h('div', {}, 'Preparando o modo livro…');
    const loading = h('div', { class: 'loading' }, h('div', { class: 'loading-box' }, label,
      h('div', { class: 'bar-track' }, bar), h('div', { class: 'muted' }, 'Isso só acontece na primeira vez que você abre este PDF.')));
    app.append(loading);
    try {
      const onP = (p) => {
        bar.style.width = Math.round(p * 100) + '%';
        label.textContent = `Preparando o modo livro… ${Math.round(p * 100)}%`;
      };
      model = isEpub ? await extractEpub(file, onP) : await extractBook(await getPdf(), onP);
      await setModel(id, model);
    } catch (err) {
      console.error(err);
      loading.remove();
      toast('Não consegui ler o texto deste PDF.');
      model = { v: MODEL_VERSION, blocks: [], sections: [0], scanned: true, lang: 'pt-BR', numPages: meta.pages, outline: [] };
    }
    loading.remove();
  }
  if (disposed) return () => {};
  const tracker = startTracking(id, {
    isListening: () => { try { return narr.isPlaying(); } catch { return false; } },
    goalMinutes: () => loadSettings().dailyGoal || 0,
    onGoal: () => toast(`Meta de hoje cumprida: ${loadSettings().dailyGoal} min de leitura!`, 4500),
  });
  const blocks = model.blocks;
  let lastH = -1;
  const chapterIdx = blocks.map((x, i) => (x.t === 'h' ? (lastH = i) : lastH));
  const cum = [0];
  for (const b of blocks) cum.push(cum[cum.length - 1] + b.text.length + 1);
  const total = cum[cum.length - 1] || 1;
  // ---------- tradução ----------
  const foreign = model.lang === 'en';
  let tr = foreign ? await getTranslation(id) : {};
  let trOn = false, engine = null, trGen = 0, trSaveTimer = null, engineError = null;
  const showsTr = (b) => trOn && tr[b] != null;
  // glossário (tr._gl) e parágrafos corrigidos à mão (tr._ed) ficam junto das traduções, e vão no backup
  const glossary = () => tr._gl || [];
  const isEdited = (b) => !!tr._ed?.[b];
  const issueCache = new Map();
  function trIssues(b) {
    if (!showsTr(b) || isEdited(b) || blocks[b].t === 'f') return [];
    const c = issueCache.get(b);
    if (c && c.t === tr[b] && c.g === glossary()) return c.v;
    const v = checkTranslation(blocks[b].text.replace(/[¹²³⁴⁵⁶⁷⁸⁹⁰]+/g, ''), tr[b], glossary());
    issueCache.set(b, { t: tr[b], g: glossary(), v });
    return v;
  }
  const textOf = (b) => (showsTr(b) ? tr[b] : blocks[b].text);
  const curLang = () => (trOn ? 'pt-BR' : model.lang);
  const hlKey = (b, s) => (showsTr(b) ? 't' : '') + b + ':' + s;

  const sentCache = new Map();
  const sentences = (b) => {
    // a tradução de um parágrafo pode mudar (glossário, correção à mão): o cache confere o texto
    const k = (showsTr(b) ? 't' : 'o') + b, text = textOf(b);
    const c = sentCache.get(k);
    if (c && c.text === text) return c.v;
    const v = blocks[b].t === 'f' ? [] : blocks[b].t === 'p' ? splitSentences(text) : [text];
    sentCache.set(k, { text, v });
    return v;
  };
  // Modo de leitura: páginas (colunas lado a lado) ou rolagem contínua
  let scrollMode = S.flow === 'scroll';
  // Na rolagem, o livro inteiro fica numa tela só (até um limite, para não pesar); nas páginas, em seções.
  const secs = () => (scrollMode && blocks.length <= 4000 ? [0] : model.sections);
  const sectionOf = (b) => {
    const list = secs();
    let lo = 0, hi = list.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (list[m] <= b) lo = m; else hi = m - 1; }
    return lo;
  };
  pagesEl.lang = model.lang;
  let hl = await getHighlights(id);

  // ---------- paginação ----------
  let sec = -1, page = 0, pageCount = 1, stride = 1, secStart = 0, blockEls = [];

  function renderSection(si) {
    sec = si;
    secStart = secs()[si];
    const end = secs()[si + 1] ?? blocks.length;
    const frag = document.createDocumentFragment();
    blockEls = [];
    for (let b = secStart; b < end; b++) {
      const el = document.createElement({ h: 'h2', f: 'figure' }[blocks[b].t] || 'p');
      el.dataset.b = b;
      fillBlock(el, b);
      frag.append(el);
      blockEls.push(el);
    }
    if (scrollMode && end < blocks.length) {
      frag.append(h('button', { class: 'btn next-part', onClick: () => { renderSection(sec + 1); showBlock(secs()[sec]); } }, 'Continuar na próxima parte ›'));
    }
    pagesEl.lang = curLang();
    pagesEl.replaceChildren(frag);
    measure();
    if (trOn) scheduleTranslation(); // o tradutor só carrega se faltar algum parágrafo
  }

  function fillBlock(el, b) {
    el.className = 'blk ' + blocks[b].t + (blocks[b].c ? ' c' : '') + (blocks[b].nc ? ' nc' : '') + (trOn && blocks[b].text && !showsTr(b) ? ' pending' : '') + (trIssues(b).length ? ' tr-warn' : '');
    el.replaceChildren();
    if (blocks[b].t === 'f') {
      const [x0, y0, x1, y1] = blocks[b].box || [0, 0, blocks[b].w || 4, blocks[b].h || 3];
      const img = h('img', { alt: `Figura · ${where(b)}`, class: blocks[b].box ? 'pdfcrop' : '', width: Math.round(x1 - x0), height: Math.round(y1 - y0) });
      el.append(img, h('figcaption', {}, `Figura · ${where(b).replace(' do PDF', '')} · toque para ampliar`));
      figureURL(b, 2).then((u) => { img.src = u; }).catch(() => {});
      return;
    }
    sentences(b).forEach((s, i) => {
      const sp = document.createElement('span');
      paintHl(sp, hl[hlKey(b, i)]);
      sp.dataset.s = i;
      sp.textContent = s;
      el.append(sp, ' ');
    });
  }

  function paintHl(sp, entry) {
    sp.className = entry ? `s hl c-${entry.color || 'amarelo'}` : 's';
  }

  // ---------- figuras: recorte da página do PDF ----------
  const figCache = new Map();
  function figureURL(b, scale) {
    if (blocks[b].src) { // EPUB: a imagem vem do próprio livro
      const key = 'src:' + blocks[b].src;
      if (!figCache.has(key)) {
        figCache.set(key, getEpub().then((arc) => {
          const data = arc.file(blocks[b].src);
          if (!data) throw new Error('imagem não encontrada');
          const type = /\.svg$/i.test(blocks[b].src) ? 'image/svg+xml' : /\.png$/i.test(blocks[b].src) ? 'image/png' : /\.gif$/i.test(blocks[b].src) ? 'image/gif' : /\.webp$/i.test(blocks[b].src) ? 'image/webp' : 'image/jpeg';
          return URL.createObjectURL(new Blob([data], { type }));
        }));
      }
      return figCache.get(key);
    }
    const key = b + '@' + scale;
    if (!figCache.has(key)) {
      figCache.set(key, (async () => {
        const doc = await getPdf();
        const pg = await doc.getPage(blocks[b].page);
        const [x0, y0, x1, y1] = blocks[b].box;
        const pad = 4, vb = pg.view;
        const vp = pg.getViewport({ scale, offsetX: -(x0 - pad - vb[0]) * scale, offsetY: -(vb[3] - (y1 + pad)) * scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.round((x1 - x0 + pad * 2) * scale);
        canvas.height = Math.round((y1 - y0 + pad * 2) * scale);
        await pg.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
        return canvas.toDataURL('image/jpeg', 0.9);
      })());
    }
    return figCache.get(key);
  }

  function openFigure(b) {
    let zoom = 1;
    const img = h('img', { alt: `Figura da página ${blocks[b].page}`, style: { width: '100%' } });
    figureURL(b, 4).then((u) => { img.src = u; });
    const setZoom = (z) => { zoom = Math.max(1, Math.min(4, z)); img.style.width = zoom * 100 + '%'; };
    const close = sheet(`Figura · pág. ${blocks[b].page}`, h('div', { class: 'figview' },
      h('div', { class: 'figscroll' }, img),
      h('div', { class: 'row' },
        h('button', { class: 'btn', 'aria-label': 'Diminuir zoom', onClick: () => setZoom(zoom - 1) }, '−'),
        h('button', { class: 'btn', 'aria-label': 'Aumentar zoom', onClick: () => setZoom(zoom + 1) }, '+'),
        isEpub ? null : h('button', { class: 'btn', onClick: () => { close(); goToPdfPage(blocks[b].page); } }, 'Ver a página inteira'))));
  }

  function measure() {
    const cs = getComputedStyle(viewport);
    const pl = parseFloat(cs.paddingLeft), pr = parseFloat(cs.paddingRight);
    const pt = parseFloat(cs.paddingTop), pb = parseFloat(cs.paddingBottom);
    const w = Math.floor(viewport.clientWidth - pl - pr);
    const hgt = Math.floor(viewport.clientHeight - pt - pb);
    const gap = pl + pr;
    app.classList.toggle('scroll', scrollMode);
    if (scrollMode) {
      Object.assign(pagesEl.style, { width: '', height: '', columnWidth: '', columnGap: '', transform: '', transition: '' });
      pagesEl.style.setProperty('--ph', hgt + 'px');
      app.classList.remove('spread');
      app.classList.toggle('justify', !!S.justify && Math.min(w, 680) / S.fontSize >= 17);
      page = 0; pageCount = 1; stride = 1;
      return;
    }
    const spread = w >= 820; // tablet ou celular deitado: duas páginas, como um livro aberto
    const colW = spread ? Math.floor((w - gap) / 2) : w;
    Object.assign(pagesEl.style, { width: w + 'px', height: hgt + 'px', columnWidth: colW + 'px', columnGap: gap + 'px' });
    pagesEl.style.setProperty('--ph', hgt + 'px');
    app.classList.toggle('spread', spread);
    // linhas curtas demais (letra grande) ficam feias justificadas: abre buracos entre as palavras
    app.classList.toggle('justify', !!S.justify && colW / S.fontSize >= 17);
    stride = w + gap;
    pageCount = Math.max(1, Math.round((pagesEl.scrollWidth + gap) / stride));
  }

  function goTo(p, animate) {
    page = Math.max(0, Math.min(pageCount - 1, p));
    const style = animate && S.theme !== 'eink' ? S.transition : 'none';
    pagesEl.style.transition = style === 'slide' ? 'transform .28s ease' : 'none';
    pagesEl.style.transform = `translateX(${-page * stride}px)`;
    if (style === 'fade') pagesEl.animate([{ opacity: 0.1 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' });
    ruler.reset();
    updateStatus();
    savePosSoon();
  }

  // ---------- posição na rolagem contínua ----------
  const contentTop = () => viewport.getBoundingClientRect().top + parseFloat(getComputedStyle(viewport).paddingTop);
  function scrollToEl(el, animate, offset = 0) {
    const y = viewport.scrollTop + el.getBoundingClientRect().top - contentTop() - offset;
    viewport.scrollTo({ top: Math.max(0, y), behavior: animate && S.transition !== 'none' ? 'smooth' : 'auto' });
  }
  function scrollTopBlock() {
    const t = contentTop();
    let lo = 0, hi = blockEls.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (blockEls[m].getBoundingClientRect().bottom > t + 1) hi = m; else lo = m + 1; }
    return secStart + lo;
  }
  function scrollFirstSentence(startsBelow) {
    const t = contentTop();
    for (let i = Math.max(0, scrollTopBlock() - secStart); i < blockEls.length; i++) {
      for (const sp of blockEls[i].querySelectorAll('.s')) {
        const r = sp.getBoundingClientRect();
        if (startsBelow ? r.top >= t - 2 : r.bottom > t + 1) return { b: secStart + i, s: +sp.dataset.s };
      }
    }
    return { b: scrollTopBlock(), s: 0 };
  }

  const colOf = (el) => {
    const r = el.getClientRects()[0];
    if (!r) return 0;
    return Math.max(0, Math.floor((r.left - pagesEl.getBoundingClientRect().left + 2) / stride));
  };

  const endColOf = (el) => {
    const rs = el.getClientRects();
    const r = rs[rs.length - 1];
    if (!r) return 0;
    return Math.max(0, Math.floor((r.left - pagesEl.getBoundingClientRect().left + 2) / stride));
  };

  // Primeiro bloco visível na página: o primeiro que termina nesta página ou depois.
  function topBlock() {
    if (!blockEls.length) return 0;
    if (scrollMode) return scrollTopBlock();
    let lo = 0, hi = blockEls.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (endColOf(blockEls[m]) >= page) hi = m; else lo = m + 1; }
    return secStart + lo;
  }

  // Âncora estável: a primeira frase que COMEÇA nesta página (usada para salvar e reposicionar).
  function anchor() {
    if (scrollMode) return scrollFirstSentence(true);
    for (let i = Math.max(0, topBlock() - secStart); i < blockEls.length; i++) {
      for (const sp of blockEls[i].querySelectorAll('.s')) {
        const c = colOf(sp);
        if (c === page) return { b: secStart + i, s: +sp.dataset.s };
        if (c > page) break;
      }
    }
    return firstSentenceOnPage();
  }

  function firstSentenceOnPage() {
    if (scrollMode) return scrollFirstSentence(false);
    const b = topBlock();
    const spans = blockEls[b - secStart]?.querySelectorAll('.s') || [];
    for (const sp of spans) if (endColOf(sp) >= page) return { b, s: +sp.dataset.s };
    return { b: Math.min(b + 1, blocks.length - 1), s: 0 };
  }

  function showBlock(b, s, animate = false) {
    if (!blocks.length) return;
    b = Math.max(0, Math.min(blocks.length - 1, b));
    const si = sectionOf(b);
    if (si !== sec) renderSection(si);
    let el = blockEls[b - secStart];
    if (s != null) el = el.querySelector(`[data-s="${s}"]`) || el;
    if (scrollMode) { scrollToEl(el, animate); updateStatus(); savePosSoon(); return; }
    goTo(colOf(el), animate);
  }

  function next() {
    narr.detach();
    if (scrollMode) {
      const line = S.fontSize * S.lineHeight;
      viewport.scrollBy({ top: viewport.clientHeight - parseFloat(getComputedStyle(viewport).paddingTop) - parseFloat(getComputedStyle(viewport).paddingBottom) - line, behavior: S.transition === 'none' ? 'auto' : 'smooth' });
      return;
    }
    if (page < pageCount - 1) goTo(page + 1, true);
    else if (sec < secs().length - 1) { renderSection(sec + 1); goTo(0, false); }
  }
  function prev() {
    narr.detach();
    if (scrollMode) {
      const line = S.fontSize * S.lineHeight;
      viewport.scrollBy({ top: -(viewport.clientHeight - parseFloat(getComputedStyle(viewport).paddingTop) - parseFloat(getComputedStyle(viewport).paddingBottom) - line), behavior: S.transition === 'none' ? 'auto' : 'smooth' });
      return;
    }
    if (page > 0) goTo(page - 1, true);
    else if (sec > 0) { renderSection(sec - 1); goTo(pageCount - 1, false); }
  }
  let scrollTick = null;
  viewport.addEventListener('scroll', () => {
    if (!scrollMode) return;
    tracker.activity();
    if (!scrollTick) scrollTick = requestAnimationFrame(() => { scrollTick = null; updateStatus(); savePosSoon(); ruler.follow(); });
  }, { passive: true });

  function updateStatus() {
    if (mode === 'pdf') return;
    const b = topBlock();
    const pct = cum[b] / total;
    range.value = Math.round(pct * 1000);
    let rest;
    if (scrollMode) {
      // rolagem não tem páginas: estima o tempo até o fim do capítulo (~1.100 caracteres por minuto)
      let e = b + 1;
      while (e < blocks.length && blocks[e].t !== 'h') e++;
      const min = Math.round((cum[e] - cum[b]) / 1100);
      rest = min < 1 ? 'menos de 1 min até o fim do capítulo' : `${min} min até o fim do capítulo`;
    } else {
      const left = pageCount - 1 - page;
      rest = left === 0 ? 'fim do capítulo' : left === 1 ? '1 pág. até o fim do capítulo' : `${left} págs. até o fim do capítulo`;
    }
    status.textContent = `${trOn ? 'Em português · ' : ''}${Math.round(pct * 100)}% · ${where(b)} · ${rest}`;
    const ci = chapterIdx[b];
    const name = ci >= 0 ? textOf(ci) : '';
    if (chapterEl.textContent !== name) chapterEl.textContent = name;
  }

  // última página do último trecho (ou fim da rolagem)
  function atEnd() {
    if (secs()[sec + 1] != null) return false;
    if (scrollMode) return viewport.scrollTop + viewport.clientHeight >= viewport.scrollHeight - 8;
    return page >= pageCount - 1;
  }
  let saveTimer = null, lastChars = null, finishedNow = meta.shelf === 'lido';
  function savePosNow() {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (disposed || mode !== 'livro' || !blocks.length || !pagesEl.isConnected) return;
    const { b, s } = anchor();
    setPos(id, { b, s, tr: showsTr(b) });
    const progress = cum[b] / total;
    const upd = { id, progress, openedAt: Date.now() };
    // quem volta a ler um livro da estante "Quero ler" ou "Pausados" passa a "Lendo"
    if (lastChars != null && cum[b] > lastChars && (!meta.shelf || meta.shelf === 'quero' || meta.shelf === 'pausado')) { upd.shelf = 'lendo'; meta.shelf = 'lendo'; }
    if (lastChars != null) tracker.progress(cum[b] - lastChars);
    lastChars = cum[b];
    // chegou ao fim: vai para "Lidos" e conta no ano
    if (!finishedNow && (progress >= 0.985 || atEnd())) {
      finishedNow = true;
      upd.shelf = 'lido'; upd.finishedAt = Date.now(); meta.shelf = 'lido';
      markFinished(id);
      toast('Fim do livro! Ele foi para a estante Lidos.', 4000);
    }
    saveBookMeta(upd);
  }
  function savePosSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(savePosNow, 400);
  }

  range.addEventListener('change', () => {
    const target = (range.value / 1000) * total;
    let lo = 0, hi = blocks.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (cum[m] <= target) lo = m; else hi = m - 1; }
    narr.detach();
    showBlock(lo);
  });

  // ---------- aparência ----------
  function effectiveWarm() {
    if (!S.autoWarm) return S.warm;
    const hr = new Date().getHours();
    if (hr >= 21 || hr < 6) return Math.max(S.warm, 45);
    if (hr >= 18) return Math.max(S.warm, 25);
    return S.warm;
  }
  function applySettings(relayout = true) {
    applyTheme(S.theme);
    app.style.setProperty('--fs', S.fontSize + 'px');
    app.style.setProperty('--lh', S.lineHeight);
    app.style.setProperty('--margin', S.margin + 'px');
    app.dataset.font = S.font;
    if (S.font === 'legivel') import('@fontsource/atkinson-hyperlegible/latin-400.css').then(() => import('@fontsource/atkinson-hyperlegible/latin-700.css'));
    if (S.font === 'dislexia') import('@fontsource/opendyslexic/latin-400.css').then(() => import('@fontsource/opendyslexic/latin-700.css'));
    app.style.setProperty('--ls', S.letterSpacing || 0);
    ruler.update();
    warm.style.opacity = (effectiveWarm() / 100) * 0.32;
    dim.style.opacity = (S.dim / 100) * 0.6;
    if (relayout && sec >= 0 && mode === 'livro') {
      const a = anchor();
      if (scrollMode !== (S.flow === 'scroll')) {
        scrollMode = S.flow === 'scroll';
        app.classList.toggle('scroll', scrollMode);
        viewport.scrollTop = 0;
        renderSection(sectionOf(a.b));
      } else {
        measure();
      }
      // fontes novas chegam depois: remede quando carregarem
      document.fonts?.ready.then(() => { if (!disposed && mode === 'livro') { const a2 = anchor(); measure(); showBlock(a2.b, a2.s); } });
      showBlock(a.b, a.s);
      ruler.reset();
    }
  }

  // ---------- toques e gestos ----------
  let down = null, pressTimer = null, longPressed = false, notePop = null, swallowTap = false;

  // ---------- notas de rodapé e referências em pop-up ----------
  function caretAt(x, y) {
    if (document.caretRangeFromPoint) { const r = document.caretRangeFromPoint(x, y); return r && { node: r.startContainer, off: r.startOffset }; }
    if (document.caretPositionFromPoint) { const p = document.caretPositionFromPoint(x, y); return p && { node: p.offsetNode, off: p.offset }; }
    return null;
  }
  function noteAt(x, y) {
    const pos = caretAt(x, y);
    if (!pos || pos.node?.nodeType !== 3) return null;
    const blk = pos.node.parentElement?.closest('.blk');
    if (!blk || blk.classList.contains('n')) return null;
    const b = +blk.dataset.b, t = pos.node.textContent;
    const isSup = (c) => !!c && SUPS.includes(c);
    let i = pos.off;
    if (!isSup(t[i])) i = isSup(t[i - 1]) ? i - 1 : isSup(t[i + 1]) ? i + 1 : -1;
    if (i >= 0) {
      let a = i, z = i;
      while (a > 0 && isSup(t[a - 1])) a--;
      while (z < t.length && isSup(t[z])) z++;
      const k = findNote(b, supToNum(t.slice(a, z)), 'sup');
      return k == null ? null : { k, label: `Nota ${supToNum(t.slice(a, z))}` };
    }
    // referência entre colchetes: [12] ou [3, 4]
    const from = Math.max(0, pos.off - 8);
    for (const m of t.slice(from, pos.off + 8).matchAll(/\[(\d{1,3})(?:[,;–-]\s*\d{1,3})*\]/g)) {
      if (from + m.index <= pos.off + 1 && pos.off <= from + m.index + m[0].length) {
        const k = findNote(b, m[1], 'ref');
        return k == null ? null : { k, label: `Referência [${m[1]}]` };
      }
    }
    return null;
  }
  function findNote(b, num, kind) {
    if (kind === 'ref') {
      const re = new RegExp('^\\s*\\[' + num + '\\]');
      const k = blocks.findIndex((x, i) => i !== b && re.test(x.text));
      return k < 0 ? null : k;
    }
    const pg = blocks[b].page;
    const sup = num.replace(/\d/g, (d) => SUPS[(+d + 9) % 10]);
    const re = new RegExp('^\\s*(' + num + '|' + sup + ')(?=[\\s.):\\]]|$)');
    const isNote = (k) => blocks[k].t === 'n' && re.test(blocks[k].text);
    // 1) na mesma página (rodapé)  2) até o fim do capítulo  3) notas no fim do livro
    for (let k = Math.max(0, b - 40); k < Math.min(blocks.length, b + 250); k++) if (Math.abs(blocks[k].page - pg) <= 1 && isNote(k)) return k;
    for (let k = b + 1; k < blocks.length && blocks[k].t !== 'h'; k++) if (isNote(k)) return k;
    for (let k = blocks.length - 1; k > b; k--) if (isNote(k) && blocks.slice(k + 1).every((x) => x.t !== 'h' || x.page === blocks[k].page)) return k;
    // EPUB: notas costumam vir sem número; usa a n-ésima nota do capítulo
    const notes = [];
    blocks.forEach((x, k) => { if (x.t === 'n' && x.page === pg) notes.push(k); });
    return notes.length ? notes[Math.min(notes.length - 1, Math.max(0, +num - 1))] : null;
  }
  function showNotePop({ k, label }, y) {
    notePop?.remove();
    const above = y > window.innerHeight * 0.55;
    notePop = h('div', { class: 'note-pop', role: 'dialog', 'aria-label': label, style: above ? { bottom: window.innerHeight - y + 16 + 'px' } : { top: y + 16 + 'px' } },
      h('div', { class: 'note-pop-label' }, label),
      // o número já está no título do pop-up: tira do começo do texto ("1 A nota…", "[12] SILVA…")
      h('div', { class: 'note-pop-text' }, textOf(k).replace(/^\s*(\[\d{1,3}\]|[\d¹²³⁴⁵⁶⁷⁸⁹⁰]{1,3}[.)]?)\s+/, '')));
    app.append(notePop);
  }
  viewport.addEventListener('contextmenu', (e) => e.preventDefault());
  viewport.addEventListener('pointerdown', (e) => {
    tracker.activity();
    if (notePop) { notePop.remove(); notePop = null; down = null; swallowTap = true; return; }
    down = { x: e.clientX, y: e.clientY };
    longPressed = false;
    const sp = e.target.closest?.('.s');
    clearTimeout(pressTimer);
    if (sp) {
      const bb = sp.closest('.blk').dataset.b, ss = sp.dataset.s;
      const word = wordAt(e.clientX, e.clientY);
      pressTimer = setTimeout(() => {
        // a tradução pode ter redesenhado o parágrafo nesse meio tempo
        const cur = sp.isConnected ? sp : pagesEl.querySelector(`.blk[data-b="${bb}"] .s[data-s="${ss}"]`);
        if (!cur) return;
        longPressed = true;
        sentenceMenu(cur, word);
      }, 480);
    }
  });
  viewport.addEventListener('pointermove', (e) => {
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 10) clearTimeout(pressTimer);
  });
  viewport.addEventListener('pointerup', (e) => {
    clearTimeout(pressTimer);
    if (swallowTap) { swallowTap = false; return; }
    if (!down || longPressed) { down = null; return; }
    const dx = e.clientX - down.x, dy = e.clientY - down.y;
    down = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) { dx < 0 ? next() : prev(); return; }
    if (Math.abs(dx) > 10 || Math.abs(dy) > 10) return;
    const r = viewport.getBoundingClientRect();
    const rel = (e.clientX - r.left) / r.width;
    const fig = e.target.closest?.('.blk.f');
    const note = noteAt(e.clientX, e.clientY);
    if (note) { showNotePop(note, e.clientY); return; }
    if (rel < 0.3) prev();
    else if (rel > 0.7) next();
    else if (fig) openFigure(+fig.dataset.b);
    else if (ruler.on() && !ruler.contains(e.clientY)) ruler.moveTo(e.clientY);
    else app.classList.toggle('immersive');
  });
  let wheelAt = 0;
  viewport.addEventListener('wheel', (e) => {
    if (scrollMode || Date.now() - wheelAt < 350 || Math.abs(e.deltaY) < 10) return;
    wheelAt = Date.now();
    e.deltaY > 0 ? next() : prev();
  }, { passive: true });
  const onKey = (e) => {
    tracker.activity();
    if (document.querySelector('.sheet-wrap') || mode !== 'livro') return;
    if (['ArrowRight', 'PageDown', ' '].includes(e.key)) { e.preventDefault(); next(); }
    if (['ArrowLeft', 'PageUp'].includes(e.key)) { e.preventDefault(); prev(); }
  };
  document.addEventListener('keydown', onKey);
  let resizeTimer = null;
  // Recalcula as páginas sempre que a área de leitura muda de tamanho: girar a tela,
  // esconder as barras, abrir a barra de áudio.
  let lastBox = '';
  const onResize = () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      const box = viewport.clientWidth + 'x' + viewport.clientHeight + ':' + getComputedStyle(viewport).paddingBottom + getComputedStyle(viewport).paddingTop;
      if (box === lastBox || mode !== 'livro' || sec < 0) { lastBox = box; return; }
      lastBox = box;
      const a = anchor();
      measure();
      showBlock(a.b, a.s);
      if (narr.isPlaying()) narr.refollow();
    }, 120);
  };
  const resizeObs = new ResizeObserver(onResize);
  resizeObs.observe(viewport);
  window.addEventListener('resize', onResize);

  // ---------- destaques ----------
  function wordAt(x, y) {
    let node = null, off = 0;
    if (document.caretRangeFromPoint) {
      const r = document.caretRangeFromPoint(x, y);
      if (r) { node = r.startContainer; off = r.startOffset; }
    } else if (document.caretPositionFromPoint) {
      const p = document.caretPositionFromPoint(x, y);
      if (p) { node = p.offsetNode; off = p.offset; }
    }
    if (!node || node.nodeType !== 3) return '';
    const t = node.textContent;
    const isW = (c) => /[\p{L}\p{M}'’-]/u.test(c || '');
    let i = off, j = off;
    while (i > 0 && isW(t[i - 1])) i--;
    while (j < t.length && isW(t[j])) j++;
    return t.slice(i, j).replace(/^['’-]+|['’-]+$/g, '');
  }

  // ---------- dicionário ----------
  async function openDictionary(word, lang) {
    const body = h('div', { class: 'menu dict' }, h('p', { class: 'muted' }, 'Buscando…'));
    sheet(`“${word}”`, body);
    const extra = [];
    if (lang === 'en' && !engine && (await mozillaReady())) await ensureEngine();
    if (lang === 'en' && engine) {
      engine.translate([word]).then(([t]) => { if (t && body.isConnected) body.prepend(h('p', { class: 'note-box' }, `Em português: ${t}`)); }).catch(() => {});
    }
    let defs = null, offline = false;
    try { defs = await lookup(word, lang); } catch { offline = true; }
    if (!body.isConnected) return;
    const list = [];
    let lastPos = null;
    for (const d of defs || []) {
      const pos = d.base ? `${d.pos || ''} (de “${d.base}”)`.trim() : d.pos;
      if (pos && pos !== lastPos) { list.push(h('div', { class: 'dict-pos' }, pos)); lastPos = pos; }
      list.push(h('div', { class: 'dict-def' }, d.text));
    }
    body.replaceChildren(
      ...(body.querySelector('.note-box') ? [body.querySelector('.note-box')] : []),
      ...(list.length ? list : [h('p', { class: 'muted' }, offline ? 'Sem conexão: o dicionário precisa de internet.' : 'Não encontrei esta palavra no dicionário.')]),
      ...extra,
      h('a', { class: 'btn', href: searchUrl(word, lang), target: '_blank', rel: 'noopener' }, 'Pesquisar no Google'),
      h('p', { class: 'muted' }, 'Definições do Wiktionary, o dicionário livre.'));
  }

  function sentenceMenu(sp, word = '') {
    const b = +sp.closest('.blk').dataset.b, s = +sp.dataset.s;
    const key = hlKey(b, s);
    const text = sentences(b)[s];
    const translated = showsTr(b);
    const wordLang = translated || model.lang !== 'en' ? 'pt' : 'en';
    const issues = trIssues(b);
    const close = sheet('Trecho', h('div', { class: 'menu' },
      h('blockquote', { class: 'quote' }, text),
      issues.length ? h('div', { class: 'tr-issues', role: 'note' }, h('b', {}, 'Confira a tradução deste parágrafo'), issues.map((i) => h('span', {}, i.text))) : null,
      word.length > 1 ? h('button', { class: 'menu-item', onClick: () => { close(); openDictionary(word, wordLang); } },
        h('span', { html: icon.dict }), `Significado de “${word}”`) : null,
      h('div', { class: 'color-row', role: 'group', 'aria-label': 'Destacar com cor' },
        h('span', { class: 'color-label' }, hl[key] ? 'Cor do destaque' : 'Destacar'),
        COLORS.map(([c, label]) => h('button', {
          class: `color-dot c-${c}` + ((hl[key]?.color || (hl[key] ? 'amarelo' : '')) === c ? ' on' : ''),
          'aria-label': `Destacar em ${label.toLowerCase()}`,
          onClick: async () => {
            hl[key] = { ...(hl[key] || { b, s, text, at: Date.now(), tr: translated }), color: c };
            paintHl(sp, hl[key]);
            navigator.vibrate?.(8);
            await setHighlights(id, hl); close();
          },
        }))),
      hl[key] ? h('button', { class: 'menu-item', onClick: async () => { delete hl[key]; paintHl(sp, null); await setHighlights(id, hl); close(); } }, 'Remover destaque') : null,
      h('button', { class: 'menu-item', onClick: () => { close(); editNote({ b, s, key, text, translated, sp }); } },
        hl[key]?.note ? 'Editar nota' : 'Adicionar nota'),
      h('button', { class: 'menu-item', onClick: () => { close(); narr.play(b, s); } }, 'Ouvir daqui'),
      translated ? h('button', { class: 'menu-item', onClick: () => {
        close();
        sheet('Original em inglês', h('div', { class: 'menu' }, h('blockquote', { class: 'quote', lang: model.lang }, blocks[b].text)));
      } }, 'Ver o original em inglês') : null,
      translated ? h('button', { class: 'menu-item', onClick: () => { close(); editTranslation(b); } }, isEdited(b) ? 'Editar tradução (corrigida por você)' : 'Corrigir tradução') : null,
      h('button', { class: 'menu-item', onClick: async () => {
        await navigator.clipboard?.writeText(text).catch(() => {}); toast('Trecho copiado'); close();
      } }, 'Copiar')));
  }

  // corrigir à mão a tradução de um parágrafo; a versão do usuário não é mais substituída
  function editTranslation(b) {
    const ta = h('textarea', { class: 'text-input note-input', rows: 7, 'aria-label': 'Tradução do parágrafo' }, tr[b]);
    const issues = trIssues(b);
    const close = sheet('Corrigir tradução', h('div', { class: 'settings' },
      h('div', { class: 'muted' }, 'Original'),
      h('blockquote', { class: 'quote', lang: model.lang }, blocks[b].text),
      issues.length ? h('div', { class: 'tr-issues' }, issues.map((i) => h('span', {}, i.text))) : null,
      h('div', { class: 'muted' }, 'Tradução'),
      ta,
      h('div', { class: 'row' },
        isEdited(b) ? h('button', { class: 'btn', onClick: () => {
          delete tr._ed[b]; delete tr[b]; close(); saveTrNow(); fillVisible([b]); scheduleTranslation(); toast('Voltou para a tradução automática');
        } }, 'Desfazer correção') : h('button', { class: 'btn', onClick: () => close() }, 'Cancelar'),
        h('button', { class: 'btn primary', onClick: () => {
          const v = ta.value.trim();
          if (!v) return;
          tr[b] = v; (tr._ed ||= {})[b] = 1;
          close(); saveTrNow(); applyTranslated([b]); toast('Tradução corrigida');
        } }, 'Salvar'))));
    setTimeout(() => ta.focus(), 50);
  }

  function fillVisible(bs) {
    for (const b of bs) if (b >= secStart && b < secStart + blockEls.length) fillBlock(blockEls[b - secStart], b);
    measure();
  }

  // lista dos parágrafos traduzidos com algo a conferir
  function openTrReview() {
    const list = [];
    for (let b = 0; b < blocks.length; b++) { const v = trIssues(b); if (v.length) list.push({ b, v }); }
    const close = sheet('Conferir tradução', h('div', { class: 'menu' },
      h('p', { class: 'muted pad' }, list.length
        ? `${list.length} parágrafo(s) traduzido(s) com números, porcentagens, negações ou termos do glossário diferentes do original. Toque para ir até lá; no trecho, “Corrigir tradução” ajusta o texto.`
        : 'Nada a conferir nos parágrafos já traduzidos: números, porcentagens, negações e termos do glossário batem com o original.'),
      list.slice(0, 200).map(({ b, v }) => h('button', { class: 'menu-item review-item', onClick: () => { close(); narr.detach(); showBlock(b); } },
        h('span', { class: 'review-text' }, h('b', {}, v.map((i) => i.text).join(' · ')), h('span', { class: 'muted' }, `${where(b)} · ${tr[b].slice(0, 90)}${tr[b].length > 90 ? '…' : ''}`))))));
  }

  // glossário do livro: termo em inglês -> como deve ficar em português
  function openGlossary() {
    const listEl = h('div', { class: 'gl-list' });
    const draw = () => listEl.replaceChildren(...(glossary().length ? glossary().map((g, i) => h('div', { class: 'gl-row' },
      h('span', { lang: model.lang }, g.src), h('span', { class: 'muted' }, '→'), h('b', {}, g.dst),
      h('button', { class: 'icon-btn', 'aria-label': `Remover ${g.src}`, html: icon.close, onClick: () => { const old = glossary()[i]; tr._gl = glossary().filter((_, k) => k !== i); changed(old.src); } })))
      : [h('p', { class: 'muted' }, 'Nenhum termo ainda. Exemplo: “revenue” → “receita”.')]));
    const src = h('input', { class: 'text-input', placeholder: 'Em inglês (ex.: revenue)', 'aria-label': 'Termo em inglês', lang: model.lang, autocapitalize: 'none' });
    const dst = h('input', { class: 'text-input', placeholder: 'Em português (ex.: receita)', 'aria-label': 'Como traduzir', autocapitalize: 'none',
      onKeydown: (e) => { if (e.key === 'Enter') add(); } });
    // retraduz os parágrafos que usam o termo (menos os corrigidos à mão)
    const changed = (term) => {
      draw();
      const redo = [];
      for (let b = 0; b < blocks.length; b++) if (tr[b] != null && !isEdited(b) && usesTerm(blocks[b].text, term)) { delete tr[b]; redo.push(b); }
      saveTrNow();
      if (trOn) { fillVisible(redo); scheduleTranslation(); }
      if (redo.length) toast(`${redo.length} parágrafo(s) com “${term}” serão traduzidos de novo`);
    };
    const add = () => {
      const a = src.value.trim().replace(/\s+/g, ' '), b = dst.value.trim().replace(/\s+/g, ' ');
      if (!a || !b) { (a ? dst : src).focus(); return; }
      tr._gl = [...glossary().filter((g) => g.src.toLowerCase() !== a.toLowerCase()), { src: a, dst: b }];
      src.value = dst.value = '';
      changed(a);
      src.focus();
    };
    sheet('Glossário do livro', h('div', { class: 'settings' },
      h('p', { class: 'muted' }, 'Fixe como certos termos devem ser traduzidos neste livro. Útil em livros técnicos e de negócios.'),
      listEl,
      h('div', { class: 'gl-add' }, src, dst, h('button', { class: 'btn primary', onClick: add }, 'Adicionar termo'))));
    draw();
  }

  function editNote({ b, s, key, text, translated, sp }) {
    const ta = h('textarea', { class: 'text-input note-input', rows: 5, 'aria-label': 'Sua nota', placeholder: 'Escreva sua nota…' }, hl[key]?.note || '');
    const close = sheet('Nota', h('div', { class: 'settings' },
      h('blockquote', { class: 'quote' }, text),
      ta,
      h('div', { class: 'row' },
        h('button', { class: 'btn', onClick: () => close() }, 'Cancelar'),
        h('button', { class: 'btn primary', onClick: async () => {
          hl[key] = { ...(hl[key] || { b, s, text, at: Date.now(), tr: translated }), note: ta.value.trim() };
          const cur = sp.isConnected ? sp : pagesEl.querySelector(`.blk[data-b="${b}"] .s[data-s="${s}"]`);
          if (cur) paintHl(cur, hl[key]);
          await setHighlights(id, hl);
          close();
          toast('Nota salva');
        } }, 'Salvar'))));
    setTimeout(() => ta.focus(), 80);
  }

  // ---------- busca no livro ----------
  const fold = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  function openSearch() {
    const input = h('input', { type: 'search', class: 'text-input', placeholder: 'Palavra ou frase', 'aria-label': 'Buscar no livro', enterkeyhint: 'search' });
    const list = h('div', { class: 'menu' });
    const info = h('p', { class: 'muted' }, trOn ? 'Buscando no texto em português.' : 'Acentos e maiúsculas não importam.');
    let timer = null;
    const run = () => {
      const q = fold(input.value.trim());
      list.replaceChildren();
      if (q.length < 2) return;
      const found = [];
      for (let b = 0; b < blocks.length && found.length < 100; b++) {
        if (blocks[b].t === 'f') continue;
        sentences(b).forEach((t, i) => {
          const at = fold(t).indexOf(q);
          if (at >= 0 && found.length < 100) found.push({ b, s: i, t, at });
        });
      }
      info.textContent = found.length ? (found.length === 100 ? 'Mais de 100 resultados; mostrando os primeiros.' : `${found.length} resultado(s).`) : 'Nada encontrado.';
      for (const f of found) {
        const start = Math.max(0, f.at - 50);
        const pre = (start ? '…' : '') + f.t.slice(start, f.at);
        const hit = f.t.slice(f.at, f.at + q.length);
        const post = f.t.slice(f.at + q.length, f.at + q.length + 70) + (f.at + q.length + 70 < f.t.length ? '…' : '');
        list.append(h('button', { class: 'hl-item', onClick: () => {
          close();
          setMode('livro').then(() => {
            narr.detach();
            showBlock(f.b, f.s);
            const sp = blockEls[f.b - secStart]?.querySelector(`[data-s="${f.s}"]`);
            sp?.classList.add('found');
            setTimeout(() => sp?.classList.remove('found'), 2500);
          });
        } }, h('span', { class: 'hl-text' }, pre, h('mark', {}, hit), post), h('span', { class: 'muted' }, where(f.b))));
      }
    };
    input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, 250); });
    const close = sheet('Buscar no livro', h('div', { class: 'settings' }, input, info, list));
    setTimeout(() => input.focus(), 80);
  }

  function openHighlights(filter = null) {
    const all = Object.entries(hl).map(([k, v]) => ({ k, ...v, color: v.color || 'amarelo' })).sort((a, b) => a.b - b.b || a.s - b.s);
    const items = filter ? all.filter((i) => i.color === filter) : all;
    const used = COLORS.filter(([c]) => all.some((i) => i.color === c));
    const toMd = () => bookMarkdown(meta, hl, blocks);
    const close = sheet('Destaques', items.length
      ? h('div', { class: 'menu' },
          h('div', { class: 'export-row' },
            h('button', { class: 'btn primary', onClick: async () => { if (!(await share(toMd(), meta.title))) { download(toMd(), meta.title); toast('Arquivo salvo em Downloads'); } } }, h('span', { html: icon.share }), 'Compartilhar'),
            h('button', { class: 'btn', onClick: () => { download(toMd(), meta.title); toast('Arquivo salvo em Downloads'); } }, 'Baixar .md'),
            h('button', { class: 'btn', onClick: async () => { await navigator.clipboard?.writeText(toMd()).catch(() => {}); toast('Destaques copiados'); } }, 'Copiar')),
          h('p', { class: 'muted' }, 'O arquivo .md abre no Notion, Obsidian, Google Docs e e-mail.'),
          used.length > 1 ? h('div', { class: 'chips' },
            h('button', { class: 'chip' + (filter ? '' : ' on'), onClick: () => { close(); openHighlights(null); } }, 'Todas'),
            used.map(([c, label]) => h('button', { class: `chip c-${c}` + (filter === c ? ' on' : ''), onClick: () => { close(); openHighlights(c); } }, h('span', { class: `dot c-${c}` }), label))) : null,
          items.map((i) => h('button', { class: 'hl-item', onClick: () => { close(); setMode('livro'); showBlock(i.b, !!i.tr === showsTr(i.b) ? i.s : null); } },
            h('span', { class: 'hl-text' }, h('span', { class: `dot c-${i.color}` }), i.text),
            i.note ? h('span', { class: 'hl-note' }, i.note) : null,
            h('span', { class: 'muted' }, where(i.b)))))
      : h('p', { class: 'muted pad' }, 'Ainda não há destaques. Toque e segure uma frase para destacar.'));
  }

  function tocEntries() {
    let entries = [];
    if (model.outline?.length) {
      entries = model.outline.map((o) => {
        const b = blocks.findIndex((x) => x.page >= o.page);
        return { title: o.title, b: b < 0 ? blocks.length - 1 : b, depth: o.depth, page: o.page };
      });
    } else {
      blocks.forEach((x, i) => { if (x.t === 'h' && entries.length < 300) entries.push({ title: x.text, b: i, depth: 0, page: x.page }); });
    }
    return entries;
  }
  function openToc() {
    const entries = tocEntries();
    const close = sheet('Sumário', entries.length
      ? h('div', { class: 'menu' }, entries.map((e) => h('button', { class: 'toc-item', style: { paddingLeft: 12 + e.depth * 16 + 'px' },
          onClick: () => { close(); setMode('livro'); showBlock(e.b); } }, h('span', {}, e.title), h('span', { class: 'muted' }, String(e.page)))))
      : h('p', { class: 'muted pad' }, 'Não encontrei capítulos neste PDF.'));
  }

  // ---------- ajustes ----------
  function openSettings() {
    const rerender = () => { close(); openSettings(); };
    const set = (k, v, again = false) => { S[k] = v; saveSettings(S); applySettings(); if (again) rerender(); };
    const seg = (k, opts) => h('div', { class: 'seg' }, opts.map(([v, label]) =>
      h('button', { class: S[k] === v ? 'on' : '', 'aria-pressed': S[k] === v ? 'true' : 'false', onClick: () => set(k, v, true) }, label)));
    const toggle = (k, label, hint) => h('label', { class: 'toggle' },
      h('span', {}, h('span', { class: 'tl' }, label), hint ? h('span', { class: 'muted' }, hint) : null),
      h('input', { type: 'checkbox', checked: !!S[k], onChange: (e) => set(k, e.target.checked) }));
    const slider = (k, label, min, max) => {
      const out = h('span', { class: 'muted' }, S[k] + '%');
      return h('label', { class: 'slider' }, h('span', { class: 'row' }, h('span', {}, label), out),
        h('input', { type: 'range', min, max, value: S[k], onInput: (e) => { out.textContent = e.target.value + '%'; set(k, +e.target.value); } }));
    };
    const close = sheet('Texto e luz', h('div', { class: 'settings' },
      h('div', { class: 'themes' }, THEMES.map(([v, label]) =>
        h('button', { class: 'theme-btn t-' + v + (S.theme === v ? ' on' : ''), 'aria-pressed': S.theme === v ? 'true' : 'false', onClick: () => set('theme', v, true) },
          h('span', { class: 'aa-big' }, 'Aa'), label))),
      h('h3', { class: 'set-h' }, 'Texto'),
      h('div', { class: 'row' }, h('span', {}, 'Tamanho da letra'),
        h('span', { class: 'stepper' },
          h('button', { 'aria-label': 'Diminuir letra', onClick: () => set('fontSize', Math.max(13, S.fontSize - 1), true) }, 'A−'),
          h('b', {}, String(S.fontSize)),
          h('button', { 'aria-label': 'Aumentar letra', onClick: () => set('fontSize', Math.min(34, S.fontSize + 1), true) }, 'A+'))),
      h('div', { class: 'col' }, h('span', {}, 'Fonte'), h('div', { class: 'font-grid' }, [['serif', 'Serifada', 'f-serif'], ['sans', 'Sem serifa', 'f-sans'], ['legivel', 'Legível', 'f-legivel'], ['dislexia', 'Dislexia', 'f-dislexia']].map(([v, label, cls]) =>
        h('button', { class: `font-btn ${cls}` + (S.font === v ? ' on' : ''), 'aria-pressed': S.font === v ? 'true' : 'false', onClick: () => set('font', v, true) }, label)))),
      h('div', { class: 'row' }, h('span', {}, 'Espaço entre letras'), seg('letterSpacing', [[0, 'Normal'], [1, 'Mais'], [2, 'Amplo']])),
      h('div', { class: 'row' }, h('span', {}, 'Espaço entre linhas'), seg('lineHeight', [[1.4, 'Justo'], [1.6, 'Médio'], [1.85, 'Amplo']])),
      h('div', { class: 'row' }, h('span', {}, 'Margens'), seg('margin', [[16, 'P'], [24, 'M'], [36, 'G']])),
      toggle('justify', 'Texto justificado'),
      h('h3', { class: 'set-h' }, 'Leitura'),
      h('div', { class: 'row' }, h('span', {}, 'Modo'), seg('flow', [['page', 'Páginas'], ['scroll', 'Rolagem']])),
      S.flow === 'scroll' ? null : h('div', { class: 'row' }, h('span', {}, 'Virar página'), seg('transition', [['slide', 'Deslizar'], ['fade', 'Esmaecer'], ['none', 'Nenhum']])),
      toggle('ruler', 'Régua de foco', 'Esmaece o resto da página; toque numa linha para mover a régua'),
      h('h3', { class: 'set-h' }, 'Luz'),
      slider('warm', 'Luz quente', 0, 100),
      slider('dim', 'Escurecer além do mínimo', 0, 100),
      toggle('autoWarm', 'Luz automática', 'Mais quente à noite'),
      h('p', { class: 'muted' }, 'Dica: toque nas laterais ou deslize para virar a página. Toque e segure uma frase para destacar.')));
  }

  // ---------- "onde parei" ----------
  function openRecap(pos, lastOpened) {
    const ci = chapterIdx[pos.b];
    // últimas frases antes do ponto onde a pessoa parou
    const parts = [];
    let len = 0, b = pos.b, sIdx = (pos.s ?? 0) - 1;
    while (b >= 0 && len < 320 && pos.b - b < 12) {
      const ss = sentences(b);
      if (sIdx < 0) sIdx = ss.length - 1;
      for (; sIdx >= 0 && len < 320; sIdx--) { parts.unshift(ss[sIdx]); len += ss[sIdx].length; }
      b--; sIdx = -1;
    }
    const recent = Object.values(hl).filter((x) => (x.at || 0) > lastOpened - 6 * 36e5).slice(-3);
    const close = sheet('Onde você parou', h('div', { class: 'settings recap' },
      h('p', { class: 'muted' }, `Última leitura ${ago(lastOpened)} · ${Math.round((meta.progress || 0) * 100)}% do livro`),
      ci >= 0 ? h('h3', { class: 'recap-ch' }, textOf(ci)) : null,
      parts.length ? h('blockquote', { class: 'quote' }, '… ' + parts.join(' ')) : null,
      recent.length ? h('div', { class: 'col' }, h('span', { class: 'muted' }, 'Seus destaques da última vez'),
        recent.map((x) => h('p', { class: 'recap-hl' }, h('span', { class: `dot c-${x.color || 'amarelo'}` }), x.text))) : null,
      h('button', { class: 'btn primary', onClick: () => close() }, 'Continuar a ler')));
  }

  // ---------- dicas de primeiro uso ----------
  function showTips() {
    const done = () => { el.remove(); S.tipsSeen = true; saveSettings(S); };
    const el = h('div', { class: 'coach', role: 'dialog', 'aria-label': 'Como usar' },
      h('div', { class: 'coach-zones' },
        h('div', {}, h('span', { class: 'coach-ic', html: icon.back }), h('span', {}, 'Toque aqui para voltar')),
        h('div', {}, h('span', { class: 'coach-ic', html: icon.list }), h('span', {}, 'Toque no meio para mostrar ou esconder as barras')),
        h('div', {}, h('span', { class: 'coach-ic flip', html: icon.back }), h('span', {}, 'Toque aqui para avançar'))),
      h('div', { class: 'coach-card' },
        h('p', {}, 'Toque e segure uma frase para destacar, ver o significado de uma palavra ou ouvir a partir dali.'),
        h('button', { class: 'btn primary', onClick: done }, 'Entendi')));
    app.append(el);
  }

  function buildTicks() {
    const hs = [];
    blocks.forEach((x, i) => { if (x.t === 'h' && i > 0) hs.push(cum[i] / total); });
    if (hs.length < 2 || hs.length > 80) return;
    ticks.replaceChildren(...hs.map((p) => h('i', { style: { left: (p * 100).toFixed(2) + '%' } })));
  }

  // ---------- modo PDF original ----------
  let mode = 'livro', pdfBuilt = false, pdfObserver = null;
  async function setMode(m) {
    if (m === mode) return;
    if (m === 'livro' && model.scanned) { openOcrSheet(); return; }
    if (m === 'pdf') {
      const b = topBlock();
      mode = 'pdf';
      app.classList.add('pdf-mode');
      viewport.hidden = true; pdfView.hidden = false;
      await buildPdfView();
      const target = pdfView.querySelector(`[data-p="${blocks[b]?.page || 1}"]`);
      if (target) pdfView.scrollTop = target.offsetTop - 8;
      updatePdfStatus();
    } else {
      const p = currentPdfPage();
      mode = 'livro';
      app.classList.remove('pdf-mode');
      pdfView.hidden = true; viewport.hidden = false;
      const b = blocks.findIndex((x) => x.page >= p);
      measure();
      showBlock(b < 0 ? 0 : b);
    }
  }

  function openMore() {
    const item = (label, ic, fn) => h('button', { class: 'menu-item', onClick: () => { close(); fn(); } }, h('span', { html: ic }), label);
    const close = sheet('Opções', h('div', { class: 'menu' },
      item('Buscar no livro', icon.search, openSearch),
      item('Sumário', icon.list, openToc),
      item('Destaques e notas', icon.mark, openHighlights),
      isEpub ? null : mode === 'livro'
        ? item('Ver PDF original', icon.file, () => setMode('pdf'))
        : item('Voltar ao modo livro', icon.book, () => setMode('livro')),
      foreign ? item('Tradução', icon.translate, openTranslateSheet) : null,
      foreign && trOn ? item('Conferir tradução', icon.search, openTrReview) : null,
      foreign ? item('Glossário da tradução', icon.dict, openGlossary) : null,
      model.scanned ? item('Reconhecer texto (OCR)', icon.scan, openOcrSheet) : null,
      item('Voz da narração', icon.voice, openVoiceSheet),
      item('Audiolivro em MP3', icon.headphones, openAudiobook),
      item('Ouvir com a tela apagada', icon.help, openVoiceHelp)));
  }

  async function goToPdfPage(p) {
    await setMode('pdf');
    const target = pdfView.querySelector(`[data-p="${p}"]`);
    if (target) pdfView.scrollTop = target.offsetTop - 8;
  }

  async function buildPdfView() {
    if (pdfBuilt) return;
    pdfBuilt = true;
    const doc = await getPdf();
    const first = await doc.getPage(1);
    const vp = first.getViewport({ scale: 1 });
    const ratio = vp.height / vp.width;
    for (let p = 1; p <= doc.numPages; p++) {
      pdfView.append(h('div', { class: 'pdfpage', 'data-p': p, style: { aspectRatio: `1 / ${ratio}` } }, h('span', { class: 'pnum' }, String(p))));
    }
    pdfObserver = new IntersectionObserver((entries) => {
      for (const en of entries) {
        const div = en.target;
        if (en.isIntersecting && !div.dataset.rendered) renderPdfPage(doc, div);
        else if (!en.isIntersecting && div.dataset.rendered) { div.querySelector('canvas')?.remove(); delete div.dataset.rendered; }
      }
    }, { root: pdfView, rootMargin: '1200px 0px' });
    pdfView.querySelectorAll('.pdfpage').forEach((d) => pdfObserver.observe(d));
    pdfView.addEventListener('scroll', updatePdfStatus, { passive: true });
  }
  async function renderPdfPage(doc, div) {
    div.dataset.rendered = '1';
    const page = await doc.getPage(+div.dataset.p);
    const base = page.getViewport({ scale: 1 });
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const vp = page.getViewport({ scale: (div.clientWidth * dpr) / base.width });
    const canvas = h('canvas', { width: Math.round(vp.width), height: Math.round(vp.height) });
    div.style.aspectRatio = `${base.width} / ${base.height}`;
    await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise.catch(() => {});
    if (div.dataset.rendered) div.prepend(canvas);
  }
  function currentPdfPage() {
    const pages = pdfView.querySelectorAll('.pdfpage');
    const y = pdfView.scrollTop + pdfView.clientHeight / 3;
    let p = 1;
    for (const d of pages) { if (d.offsetTop <= y) p = +d.dataset.p; else break; }
    return p;
  }
  function updatePdfStatus() {
    status.textContent = `Página ${currentPdfPage()} de ${model.numPages}`;
  }

  // ---------- narração ----------
  const narr = buildNarrator();

  // voz natural (Piper): pronta quando escolhida e baixada; só para texto em português
  let natReady = false;
  const refreshNatural = () => isDownloaded(S.naturalVoice).then((v) => { natReady = v; }).catch(() => { natReady = false; });
  refreshNatural();

  function buildNarrator() {
    const N = { playing: false, b: 0, s: 0, chunk: 0, token: 0, lock: null, sleepAt: 0, speaking: null, fails: 0, detached: false, natBroken: false };
    const player = new Audio();
    player.preload = 'auto';
    const useNat = () => S.voiceEngine === 'natural' && natReady && !N.natBroken && curLang().toLowerCase().startsWith('pt');
    const RATES = [0.8, 1, 1.15, 1.3, 1.5, 1.75, 2];
    const voice = () => {
      const voices = speechSynthesis.getVoices();
      const lang = curLang();
      const want = S.voices?.[lang];
      const pref = lang === 'en' ? 'en' : 'pt-br';
      return voices.find((v) => v.voiceURI === want)
        || voices.find((v) => v.lang.replace('_', '-').toLowerCase() === pref)
        || voices.find((v) => v.lang.toLowerCase().startsWith(pref.slice(0, 2)))
        || null;
    };
    const chunks = (t) => {
      if (t.length <= 220) return t ? [t] : [];
      const out = [];
      let rest = t;
      while (rest.length > 220) {
        let cut = Math.max(rest.lastIndexOf(', ', 220), rest.lastIndexOf('; ', 220), rest.lastIndexOf(': ', 220), rest.lastIndexOf(' — ', 220));
        if (cut < 80) cut = rest.lastIndexOf(' ', 220);
        if (cut < 1) cut = 220;
        out.push(rest.slice(0, cut + 1).trim());
        rest = rest.slice(cut + 1);
      }
      if (rest.trim()) out.push(rest.trim());
      return out;
    };
    // Acompanha a voz virando as páginas, a não ser que a pessoa tenha ido ler em outro lugar.
    function follow() {
      N.speaking?.classList.remove('speaking');
      if (mode !== 'livro') return;
      if (sectionOf(N.b) !== sec) { if (N.detached) return; renderSection(sectionOf(N.b)); }
      const sp = blockEls[N.b - secStart]?.querySelector(`[data-s="${N.s}"]`);
      if (!sp) return;
      sp.classList.add('speaking');
      N.speaking = sp;
      if (scrollMode) {
        const r = sp.getBoundingClientRect(), vr = viewport.getBoundingClientRect();
        if (!N.detached && (r.top < contentTop() || r.bottom > vr.bottom - parseFloat(getComputedStyle(viewport).paddingBottom))) scrollToEl(sp, true, viewport.clientHeight * 0.2);
      } else {
        const c = colOf(sp);
        if (c !== page && !N.detached) goTo(c, true);
      }
      if (!N.detached) ruler.toSpan(sp);
    }
    function speak() {
      if (!N.playing || disposed) return;
      if (N.sleepAt && Date.now() > N.sleepAt) { stop(); toast('Timer: narração pausada'); return; }
      for (;;) {
        if (N.b >= blocks.length) { stop(); toast('Fim do livro'); return; }
        if (S.skipNotes && blocks[N.b].t === 'n') { N.b++; N.s = 0; N.chunk = 0; continue; }
        if (trOn && !showsTr(N.b)) {
          const my = N.token;
          ensureTranslated(N.b, Math.min(blocks.length, N.b + 12), trGen)
            .then(() => { if (my === N.token) speak(); })
            .catch(() => stop());
          return;
        }
        const sents = sentences(N.b);
        if (N.s >= sents.length) { N.b++; N.s = 0; N.chunk = 0; continue; }
        const parts = chunks(speechText(sents[N.s]));
        if (N.chunk >= parts.length) { N.s++; N.chunk = 0; continue; }
        follow();
        if (useNat()) { natSpeak(parts[N.chunk]); return; }
        const u = new SpeechSynthesisUtterance(parts[N.chunk]);
        const v = voice();
        if (v) { u.voice = v; u.lang = v.lang; } else u.lang = curLang() === 'en' ? 'en-US' : 'pt-BR';
        u.rate = S.rate;
        const my = ++N.token;
        const advance = () => { if (my !== N.token || !N.playing) return; N.chunk++; speak(); };
        u.onstart = () => { N.fails = 0; };
        u.onend = advance;
        u.onerror = (e) => {
          if (e.error === 'interrupted' || e.error === 'canceled' || my !== N.token) return;
          if (++N.fails >= 3) {
            stop();
            toast('A voz do aparelho não respondeu. Confira em Configurações do Android › Texto para voz se há uma voz instalada.', 6000);
            return;
          }
          advance();
        };
        speechSynthesis.speak(u);
        return;
      }
    }
    // ---- voz natural ----
    // os próximos trechos, sem mexer na posição (para gerar o áudio antes da hora)
    function upcoming(n) {
      const out = [];
      let b = N.b, s = N.s, c = N.chunk + 1;
      while (out.length < n && b < blocks.length) {
        if (S.skipNotes && blocks[b].t === 'n') { b++; s = 0; c = 0; continue; }
        if (trOn && !showsTr(b)) break;
        const sents = sentences(b);
        if (s >= sents.length) { b++; s = 0; c = 0; continue; }
        const parts = chunks(speechText(sents[s]));
        if (c >= parts.length) { s++; c = 0; continue; }
        out.push(parts[c]);
        c++;
      }
      return out;
    }
    function natSpeak(text) {
      const my = ++N.token;
      const eng = getEngine(S.naturalVoice);
      const advance = () => { if (my !== N.token || !N.playing) return; N.chunk++; speak(); };
      const slow = setTimeout(() => { if (my === N.token && N.playing) toast('Preparando a voz natural…', 3000); }, 900);
      eng.synth(text, S.rate, true).then((r) => {
        clearTimeout(slow);
        if (my !== N.token || !N.playing) return;
        player.onended = advance;
        player.onerror = () => natFail(my);
        player.src = r.url;
        player.play().then(() => { N.fails = 0; media('playing'); }).catch((err) => natFail(my, err));
        for (const t of upcoming(3)) eng.synth(t, S.rate).catch(() => {});
      }).catch((err) => { clearTimeout(slow); if (err?.canceled || my !== N.token) return; natFail(my, err); });
    }
    function natFail(my, err) {
      if (my !== N.token || !N.playing) return;
      console.warn('voz natural', err);
      N.natBroken = true;
      toast('A voz natural não funcionou agora. Seguindo com a voz do aparelho.', 4500);
      speak();
    }
    // controles na tela de bloqueio e no fone Bluetooth (só com a voz natural, que toca como áudio)
    function media(state) {
      if (!('mediaSession' in navigator)) return;
      const ci = chapterIdx[N.b];
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: ci >= 0 ? textOf(ci).slice(0, 80) : meta.title,
          artist: meta.title,
          album: 'Leitor',
          artwork: meta.cover ? [{ src: meta.cover, sizes: '256x256', type: meta.cover.startsWith('data:image/png') ? 'image/png' : 'image/jpeg' }] : [],
        });
      } catch { /* sem suporte */ }
      navigator.mediaSession.playbackState = state;
      if (!N.mediaSet) {
        N.mediaSet = true;
        const on = (a, fn) => { try { navigator.mediaSession.setActionHandler(a, fn); } catch { /* ação sem suporte */ } };
        on('play', () => { if (!N.playing) play(N.b, N.s); });
        on('pause', () => stop());
        on('stop', () => stop());
        on('nexttrack', () => skip(1));
        on('previoustrack', () => skip(-1));
      }
    }

    // Tela escura: preta e travada, mas acesa (a voz não para). Dois toques para voltar.
    async function enterPocket() {
      if (N.pocketEl) return;
      let lastTap = 0;
      const el = h('div', { class: 'pocket', role: 'dialog', 'aria-label': 'Tela escura. Toque duas vezes para voltar.' },
        h('div', { class: 'pocket-hint' }, 'Ouvindo · toque duas vezes para voltar'));
      el.addEventListener('pointerup', () => { const now = Date.now(); if (now - lastTap < 400) exitPocket(); lastTap = now; });
      el.addEventListener('contextmenu', (e) => e.preventDefault());
      document.body.append(el);
      N.pocketEl = el;
      if (!N.lock && 'wakeLock' in navigator) { try { N.lock = await navigator.wakeLock.request('screen'); } catch { /* sem permissão */ } }
    }
    function exitPocket() {
      N.pocketEl?.remove();
      N.pocketEl = null;
      if (!S.keepAwake && N.lock) { N.lock.release?.().catch(() => {}); N.lock = null; }
    }

    async function lockScreen() {
      if (!S.keepAwake || !('wakeLock' in navigator)) return;
      try { N.lock = await navigator.wakeLock.request('screen'); } catch { /* sem permissão */ }
    }
    function play(b, s) {
      if (!('speechSynthesis' in window) && !useNat()) { toast('Este navegador não tem leitura em voz alta.'); return; }
      if (!blocks.length) { toast('Não há texto para ler neste PDF.'); return; }
      N.b = b; N.s = s; N.chunk = 0; N.playing = true; N.fails = 0; N.detached = false;
      N.token++;
      window.speechSynthesis?.cancel();
      player.pause();
      if (useNat()) {
        currentEngine()?.dropPending();
        // destrava o áudio dentro do toque (o navegador exige um gesto para tocar som)
        if (!N.unlocked) { N.unlocked = true; player.src = SILENCE; player.play().catch(() => {}); }
      }
      app.classList.add('listening');
      lockScreen();
      ui();
      setTimeout(speak, 60);
      if (!S.voiceHelpSeen) { S.voiceHelpSeen = true; saveSettings(S); setTimeout(openVoiceHelp, 800); }
    }
    function stop() {
      N.playing = false;
      N.token++;
      window.speechSynthesis?.cancel();
      player.pause();
      if (currentEngine()) { currentEngine().dropPending(); media('paused'); }
      N.lock?.release?.().catch(() => {});
      N.lock = null;
      ui();
    }
    function skip(d) {
      let { b, s } = N;
      s += d;
      if (s < 0) { b = Math.max(0, b - 1); s = Math.max(0, sentences(b).length - 1); }
      else if (s >= sentences(b).length) { b = Math.min(blocks.length - 1, b + 1); s = 0; }
      if (N.playing) play(b, s); else { N.b = b; N.s = s; follow(); }
    }
    function ui() {
      audio.play.innerHTML = N.playing ? icon.pause : icon.play;
      audio.play.setAttribute('aria-label', N.playing ? 'Pausar' : 'Tocar');
      audio.rate.textContent = String(S.rate).replace('.', ',') + '×';
      const mins = N.sleepAt ? Math.max(0, Math.round((N.sleepAt - Date.now()) / 60000)) : 0;
      audio.timer.textContent = N.sleepAt ? `${mins} min` : 'Timer';
      audio.back.hidden = !(N.playing && N.detached);
      if (!N.playing && N.pocketEl) exitPocket();
    }
    return {
      play, stop, skip, ui,
      toggle: () => (N.playing ? stop() : play(N.b, N.s)),
      startHere: () => { const p = firstSentenceOnPage(); play(p.b, p.s); },
      cycleRate: () => { S.rate = RATES[(RATES.indexOf(S.rate) + 1) % RATES.length] || 1; saveSettings(S); ui(); if (N.playing) play(N.b, N.s); },
      cycleTimer: () => {
        const opts = [0, 15, 30, 60];
        const cur = N.sleepAt ? Math.round((N.sleepAt - Date.now()) / 60000) : 0;
        const nextOpt = opts.find((o) => o > cur + 1) ?? 0;
        N.sleepAt = nextOpt ? Date.now() + nextOpt * 60000 : 0;
        ui();
      },
      close: () => { stop(); N.speaking?.classList.remove('speaking'); app.classList.remove('listening'); },
      relock: () => { if (N.playing && document.visibilityState === 'visible') lockScreen(); },
      isPlaying: () => N.playing,
      natural: () => useNat(),
      partsOf: (b) => (blocks[b].t === 'f' || (S.skipNotes && blocks[b].t === 'n') ? [] : sentences(b).flatMap((x) => chunks(speechText(x)))),
      resetNatural: () => { N.natBroken = false; },
      restart: () => { if (N.playing) play(N.b, 0); },
      refollow: () => follow(),
      pocket: () => enterPocket(),
      detach: () => { if (N.playing && !N.detached) { N.detached = true; ui(); } },
      reattach: () => { N.detached = false; follow(); ui(); },
    };
  }

  function buildAudioBar() {
    const btn = (label, html, onClick, cls = 'icon-btn') => h('button', { class: cls, 'aria-label': label, html, onClick });
    const play = btn('Tocar', icon.play, () => narr.toggle(), 'play-btn');
    const rate = h('button', { class: 'chip-btn', 'aria-label': 'Velocidade', onClick: () => narr.cycleRate() }, '1×');
    const timer = h('button', { class: 'chip-btn', 'aria-label': 'Timer para parar', onClick: () => narr.cycleTimer() }, 'Timer');
    const back = h('button', { class: 'chip-btn back-to-voice', hidden: true, onClick: () => narr.reattach() }, 'Voltar para onde a voz está');
    const el = h('div', { class: 'audiobar', role: 'region', 'aria-label': 'Narração' },
      back,
      rate,
      btn('Frase anterior', icon.prev, () => narr.skip(-1)),
      play,
      btn('Próxima frase', icon.next, () => narr.skip(1)),
      timer,
      btn('Voz da narração', icon.voice, () => openVoiceSheet()),
      btn('Tela escura (a voz continua)', icon.moon, () => narr.pocket()),
      btn('Fechar narração', icon.close, () => narr.close()));
    return { el, play, rate, timer, back };
  }
  listenBtn.addEventListener('click', () => narr.startHere());
  // voz natural escolhida: carrega o modelo em segundo plano, para a primeira frase sair rápido
  setTimeout(() => { if (!disposed && narr.natural()) getEngine(S.naturalVoice); }, 1500);
  narr.ui();
  if ('speechSynthesis' in window) speechSynthesis.getVoices();
  const onVis = () => narr.relock();
  document.addEventListener('visibilitychange', onVis);

  // ---------- tradução: funcionamento ----------
  function saveTrSoon() {
    clearTimeout(trSaveTimer);
    trSaveTimer = setTimeout(() => setTranslation(id, tr), 800);
  }
  // correções e glossário: o usuário acabou de digitar, salva na hora
  function saveTrNow() {
    clearTimeout(trSaveTimer);
    trSaveTimer = null;
    return setTranslation(id, tr);
  }

  function updateTrBtn() {
    trBtn.hidden = !foreign;
    trBtn.classList.toggle('on', trOn);
    trBtn.setAttribute('aria-pressed', trOn ? 'true' : 'false');
    trBtn.setAttribute('aria-label', trOn ? 'Mostrar o original em inglês' : 'Traduzir para português');
  }

  async function ensureEngine() {
    if (engine) return engine;
    try {
      engineError = null;
      engine = await createEngine({
        source: model.lang,
        onStatus: (m) => { status.textContent = m; },
        onDownload: (p) => { status.textContent = `Baixando o tradutor (só na primeira vez)… ${Math.round(p * 100)}%`; },
      });
    } catch (err) {
      console.error(err);
      engineError = err;
      engine = null;
    }
    return engine;
  }

  // Traduz os blocos [from, to) que faltam. O primeiro lote é pequeno para a página aparecer logo.
  async function ensureTranslated(from, to, gen) {
    const items = [];
    // chamadas de nota (¹²³) saem antes de traduzir: o tradutor as transforma em números grudados no texto
    for (let b = from; b < to; b++) if (tr[b] == null && blocks[b].text.trim()) items.push({ b, text: applyGlossary(blocks[b].text.replace(/[¹²³⁴⁵⁶⁷⁸⁹⁰]+/g, ''), glossary()) });
    if (!items.length) return;
    // traduções guardadas (ou vindas de um backup) aparecem sem o tradutor; ele só carrega se faltar algo
    if (!engine && !(await ensureEngine())) throw engineError || new Error('o tradutor não iniciou');
    let first = [], size = 0;
    while (items.length && (first.length === 0 || size + items[0].text.length < 1500)) { size += items[0].text.length; first.push(items.shift()); }
    for (const batch of [first, ...batches(items)]) {
      if (gen !== trGen || !trOn || disposed) return;
      const out = await engine.translate(batch.map((i) => i.text));
      if (gen !== trGen || !trOn || disposed) return;
      batch.forEach((it, k) => { tr[it.b] = (out[k] || '').trim() || blocks[it.b].text; });
      applyTranslated(batch.map((i) => i.b));
      saveTrSoon();
    }
  }

  function applyTranslated(bs) {
    if (mode !== 'livro') return;
    const visible = bs.filter((b) => b >= secStart && b < secStart + blockEls.length);
    if (!visible.length) return;
    const a = anchor();
    const before = blockEls[a.b - secStart]?.querySelectorAll('.s').length || 1;
    for (const b of visible) fillBlock(blockEls[b - secStart], b);
    measure();
    if (narr.isPlaying()) { narr.refollow(); return; }
    // se o parágrafo da página mudou de idioma, vai para a frase equivalente
    const after = sentences(a.b).length;
    showBlock(a.b, visible.includes(a.b) ? Math.min(after - 1, Math.round((a.s * after) / before)) : a.s);
  }

  let trTimer = null;
  function scheduleTranslation() {
    clearTimeout(trTimer);
    trTimer = setTimeout(runTranslation, 30);
  }
  async function runTranslation() {
    const gen = ++trGen;
    const b0 = topBlock();
    const sEnd = scrollMode ? Math.min(blocks.length, b0 + 60) : secs()[sec + 1] ?? blocks.length;
    const nextEnd = scrollMode ? Math.min(blocks.length, b0 + 200) : secs()[sec + 2] ?? blocks.length;
    try {
      await ensureTranslated(b0, sEnd, gen);
      await ensureTranslated(secStart, b0, gen);
      await ensureTranslated(sEnd, nextEnd, gen); // adianta o próximo capítulo
    } catch (err) {
      if (gen !== trGen) return;
      console.error(err);
      const why = err.message;
      toast('A tradução parou: ' + why, 6000);
    }
  }

  async function setTranslated(on) {
    if (on && !engine && !Object.keys(tr).length) { // com traduções guardadas, mostra já; o tradutor carrega se faltar algo
      trBtn.disabled = true;
      status.textContent = 'Preparando o tradutor…';
      const ok = await ensureEngine();
      trBtn.disabled = false;
      updateStatus();
      if (!ok) { openTranslateSheet(); return; }
    }
    trGen++;
    saveBookMeta({ id, translated: on });
    if (!(mode === 'livro' && sec >= 0)) trOn = on;
    if (mode === 'livro' && sec >= 0) {
      const a = anchor();
      const before = sentences(a.b).length;
      trOn = on;
      renderSection(sec);
      const after = sentences(a.b).length;
      showBlock(a.b, Math.min(after - 1, Math.round((a.s * after) / before)));
    }
    updateTrBtn();
    updateStatus();
    narr.restart();
  }
  trBtn.addEventListener('click', () => setTranslated(!trOn));

  async function openTranslateSheet() {
    const ready = await mozillaReady();
    const close = sheet('Tradução para português', h('div', { class: 'settings' },
      h('p', { class: 'note-box' }, 'O app usa o tradutor da Mozilla (o mesmo do Firefox), que roda no próprio celular: é grátis, não precisa de conta nem de chave, e o livro não sai do aparelho.'),
      h('p', { class: 'muted' }, ready
        ? 'O tradutor já está guardado neste aparelho e funciona sem internet.'
        : 'Na primeira vez ele baixa cerca de 15 MB (melhor no Wi-Fi). Depois funciona sem internet.'),
      engineError ? h('p', { class: 'note-box' }, `Da última vez o tradutor não iniciou: ${engineError.message}. Verifique a internet e tente de novo.`) : null,
      h('button', { class: 'btn primary', onClick: () => { close(); setTranslated(!trOn); } }, trOn ? 'Mostrar o original em inglês' : 'Traduzir este livro'),
      h('p', { class: 'muted' }, 'A tradução de cada parágrafo fica guardada, então só é feita uma vez. Toque e segure uma frase para ver o original.')));
  }
  updateTrBtn();

  // ---------- OCR: reconhecer texto de PDF escaneado ----------
  async function openOcrSheet() {
    const saved = await getOcr(id);
    const done = saved.pages || {};
    let lang = saved.lang || 'pt';
    const n = model.numPages || meta.pages;
    let stop = false, running = false, lock = null;
    const ready = () => Object.keys(done).length;
    const fill = h('div', { class: 'bar-fill', style: { width: (ready() / n) * 100 + '%' } });
    const label = h('p', { class: 'muted' }, ready() ? `${ready()} de ${n} páginas já reconhecidas.` : `Leva uns segundos por página: cerca de ${Math.max(1, Math.round((n * 6) / 60))} min para ${n} páginas, num celular comum.`);
    const langSeg = h('div', { class: 'seg' }, [['pt', 'Português'], ['en', 'Inglês']].map(([v, l]) =>
      h('button', { class: v === lang ? 'on' : '', onClick: (e) => { lang = v; langSeg.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === e.currentTarget)); } }, l)));
    const go = h('button', { class: 'btn primary' }, ready() ? 'Continuar' : 'Reconhecer texto');
    const close = sheet('Reconhecer texto', h('div', { class: 'settings' },
      h('p', { class: 'note-box' }, 'Este PDF é feito de fotos das páginas, então não tem texto para o modo livro, a voz, a busca e os destaques. O app pode reconhecer o texto aqui no próprio celular. O arquivo não sai do aparelho.'),
      h('div', { class: 'row' }, h('span', {}, 'Idioma do livro'), langSeg),
      h('div', { class: 'bar-track ocr-track' }, fill),
      label,
      go,
      h('p', { class: 'muted' }, 'Pode pausar e continuar depois: o que já foi feito fica salvo. A tela fica acesa enquanto reconhece.')),
      { onClose: () => { stop = true; } });
    go.addEventListener('click', async () => {
      if (running) { stop = true; go.textContent = 'Pausando…'; go.disabled = true; return; }
      running = true; stop = false;
      go.textContent = 'Pausar';
      try { lock = await navigator.wakeLock?.request('screen'); } catch { /* sem permissão */ }
      const t0 = Date.now();
      let count = 0;
      try {
        const { ocrPages } = await import('./ocr.js');
        await ocrPages(await getPdf(), {
          lang, done,
          shouldStop: () => stop || disposed,
          onStatus: (m) => { label.textContent = m; },
          onPage: async (p, d) => {
            count++;
            const k = Object.keys(d).length;
            fill.style.width = (k / n) * 100 + '%';
            const left = Math.ceil(((n - k) * (Date.now() - t0)) / count / 60000);
            label.textContent = `Página ${k} de ${n}` + (k < n ? ` · cerca de ${left} min restantes` : '');
            await setOcr(id, { lang, pages: d });
          },
        });
      } catch (err) {
        console.error(err);
        toast('O reconhecimento parou por um erro. O que já foi feito está salvo.', 5000);
      }
      lock?.release?.().catch(() => {});
      running = false;
      go.disabled = false;
      if (ready() >= n) {
        const m2 = modelFromOcr(done, n);
        if (!m2.blocks.length) { label.textContent = 'Não encontrei texto nas páginas. O PDF pode ter só imagens.'; go.textContent = 'Tentar de novo'; return; }
        await setModel(id, m2);
        close();
        toast('Texto reconhecido! Abrindo no modo livro.');
        window.dispatchEvent(new HashChangeEvent('hashchange'));
      } else {
        go.textContent = 'Continuar';
        if (stop) label.textContent = `Pausado em ${ready()} de ${n} páginas. O progresso está salvo.`;
      }
    });
  }

  // ---------- ouvir com a tela apagada ----------
  // ---------- audiolivro: capítulo em MP3 com a voz natural ----------
  function chapterRanges() {
    const top = [];
    for (const e of tocEntries()) if (e.depth === 0 && !top.some((x) => x.b === e.b)) top.push(e);
    top.sort((a, b) => a.b - b.b);
    const out = top.map((e, i) => ({ title: e.title, from: e.b, to: top[i + 1]?.b ?? blocks.length }));
    if (out.length && out[0].from > 0) out.unshift({ title: 'Início', from: 0, to: out[0].from });
    const hasText = (r) => blocks.slice(r.from, r.to).some((x) => x.t !== 'f' && x.text.trim());
    const list = out.filter(hasText);
    return list.length ? list : [{ title: meta.title, from: 0, to: blocks.length }];
  }

  async function openAudiobook() {
    const lang = (trOn ? 'pt' : model.lang || 'pt').toLowerCase();
    if (!lang.startsWith('pt')) {
      sheet('Audiolivro em MP3', h('p', { class: 'muted pad' }, 'O audiolivro usa a voz natural em português. Para um livro em inglês, ligue a tradução (botão 文A) antes.'));
      return;
    }
    const have = await isDownloaded(S.naturalVoice);
    if (!have) {
      sheet('Audiolivro em MP3', h('div', { class: 'settings' },
        h('p', {}, 'Para gerar o audiolivro, baixe antes uma voz natural (uma vez só, funciona sem internet).'),
        h('button', { class: 'btn primary', onClick: () => { closeAllSheets(); openVoiceSheet(); } }, 'Escolher voz natural')));
      return;
    }
    const ranges = chapterRanges();
    const cur = Math.max(0, ranges.findIndex((r) => topBlock() >= r.from && topBlock() < r.to));
    const charsOf = (r) => { let n = 0; for (let b = r.from; b < r.to; b++) if (blocks[b].t !== 'f') n += textOf(b).length; return n; };
    const minutes = (n) => Math.max(1, Math.round(n / 850)); // ~850 caracteres por minuto de fala
    const select = h('select', { class: 'text-input', 'aria-label': 'Capítulo' }, ranges.map((r, i) =>
      h('option', { value: String(i), selected: i === cur }, `${r.title.slice(0, 60)} · ~${minutes(charsOf(r))} min`)));
    const info = h('p', { class: 'muted' });
    const bar = h('div', { class: 'bar-track wide', hidden: true }, h('div', { class: 'bar-fill', style: { width: '0%' } }));
    const status = h('p', { class: 'muted', role: 'status' });
    const result = h('div', { class: 'row-buttons' });
    const go = h('button', { class: 'btn primary' }, 'Gerar MP3');
    const cancel = h('button', { class: 'btn', hidden: true }, 'Cancelar');
    const showInfo = () => {
      const m = minutes(charsOf(ranges[+select.value]));
      info.textContent = `Cerca de ${m} min de áudio (~${Math.max(1, Math.round(m * 0.48))} MB). A geração leva alguns minutos; deixe o app aberto.`;
    };
    select.addEventListener('change', showInfo);
    showInfo();
    let stopFlag = false;
    cancel.onclick = () => { stopFlag = true; };
    go.onclick = async () => {
      const r = ranges[+select.value];
      go.disabled = true; select.disabled = true; cancel.hidden = false; bar.hidden = false; stopFlag = false; result.replaceChildren();
      let lock = null;
      try { lock = await navigator.wakeLock?.request('screen'); } catch { /* sem permissão */ }
      try {
        if (trOn) { status.textContent = 'Traduzindo o capítulo…'; await ensureTranslated(r.from, r.to, trGen); }
        const parts = [];
        for (let b = r.from; b < r.to; b++) parts.push(...narr.partsOf(b));
        const total = parts.reduce((n, t) => n + t.length, 0) || 1;
        const eng = getEngine(S.naturalVoice);
        await eng.ready;
        const { Mp3Encoder } = await import('@breezystack/lamejs');
        let enc = null, done = 0, secs = 0;
        const out = [];
        const t0 = Date.now();
        for (const t of parts) {
          if (stopFlag || disposed) throw Object.assign(new Error('cancelado'), { canceled: true });
          const { pcm, sr } = await eng.synthRaw(t, 1);
          enc ||= new Mp3Encoder(1, sr, 64);
          const i16 = new Int16Array(pcm.length);
          for (let i = 0; i < pcm.length; i++) i16[i] = Math.max(-1, Math.min(1, pcm[i])) * 0x7fff;
          for (let i = 0; i < i16.length; i += 11520) { const m = enc.encodeBuffer(i16.subarray(i, i + 11520)); if (m.length) out.push(m); }
          secs += pcm.length / sr;
          done += t.length;
          const f = done / total, left = ((Date.now() - t0) / f) * (1 - f) / 1000;
          bar.firstChild.style.width = (f * 100).toFixed(1) + '%';
          status.textContent = `Gerando… ${Math.round(f * 100)}% · faltam ~${left > 90 ? Math.round(left / 60) + ' min' : Math.max(1, Math.round(left)) + ' s'}`;
        }
        if (enc) { const m = enc.flush(); if (m.length) out.push(m); }
        const safe = (x) => x.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
        const name = `${safe(meta.title)} - ${safe(r.title)}.mp3`;
        const file = new File(out, name, { type: 'audio/mpeg' });
        status.textContent = `Pronto: ${secs < 60 ? Math.round(secs) + ' s' : Math.round(secs / 60) + ' min'} de áudio, ${(file.size / 1e6).toFixed(1).replace('.', ',')} MB.`;
        const save = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 20000); };
        const canShare = !!navigator.canShare?.({ files: [file] });
        result.replaceChildren(...[
          canShare ? h('button', { class: 'btn primary', onClick: () => navigator.share({ files: [file], title: name }).catch(() => {}) }, 'Compartilhar') : null,
          h('button', { class: 'btn' + (canShare ? '' : ' primary'), onClick: save }, 'Baixar MP3'),
        ].filter(Boolean));
      } catch (err) {
        status.textContent = err?.canceled ? 'Geração cancelada.' : 'Não consegui gerar o áudio. Tente de novo.';
        if (!err?.canceled) console.warn('audiolivro', err);
      } finally {
        lock?.release?.().catch(() => {});
        go.disabled = false; select.disabled = false; cancel.hidden = true;
      }
    };
    sheet('Audiolivro em MP3', h('div', { class: 'settings' },
      h('p', {}, `Gera um arquivo de áudio do capítulo com a voz natural (${NATURAL_VOICES[S.naturalVoice]?.label || 'Cadu'}), para ouvir em qualquer aplicativo, no carro ou sem o Leitor aberto.`),
      select, info, h('div', { class: 'row-buttons' }, go, cancel), bar, status, result));
  }

  // escolher entre a voz do aparelho e as vozes naturais (baixadas uma vez, funcionam offline)
  async function openVoiceSheet() {
    const sizes = await voiceSizes();
    const mb = (n) => Math.round((n || 63e6) / 1e6) + ' MB';
    const body = h('div', { class: 'settings voice-sheet' });
    let ctrl = null;
    const choose = (engine, voice) => {
      S.voiceEngine = engine;
      if (voice) S.naturalVoice = voice;
      saveSettings(S);
      narr.resetNatural();
      refreshNatural().then(() => { if (narr.isPlaying()) narr.restart(); });
      draw();
    };
    const sample = async (name, btn) => {
      btn.disabled = true;
      btn.textContent = 'Gerando…';
      try {
        const r = await getEngine(name).synth('Olá! Esta é a voz natural do Leitor. Ela funciona sem internet, direto no seu celular.', S.rate, true);
        const a = new Audio(r.url);
        await a.play();
        btn.textContent = 'Tocando…';
        a.onended = () => { btn.disabled = false; btn.textContent = 'Ouvir exemplo'; };
      } catch { btn.disabled = false; btn.textContent = 'Ouvir exemplo'; toast('Não consegui gerar o exemplo.'); }
    };
    async function draw() {
      const rows = [];
      const sys = S.voiceEngine !== 'natural';
      rows.push(h('button', { class: 'voice-opt' + (sys ? ' on' : ''), 'aria-pressed': String(sys), onClick: () => choose('system') },
        h('span', { class: 'voice-name' }, 'Voz do aparelho'),
        h('span', { class: 'muted' }, 'A voz instalada no Android. Não ocupa espaço.')));
      for (const [name, v] of Object.entries(NATURAL_VOICES)) {
        const have = await isDownloaded(name);
        const on = !sys && S.naturalVoice === name && have;
        const actions = h('div', { class: 'voice-actions' });
        if (have) {
          const ex = h('button', { class: 'btn', onClick: (e) => { e.stopPropagation(); sample(name, ex); } }, 'Ouvir exemplo');
          actions.append(ex, h('button', { class: 'btn', onClick: async (e) => {
            e.stopPropagation();
            await removeVoice(name);
            if (S.naturalVoice === name && S.voiceEngine === 'natural') S.voiceEngine = 'system';
            saveSettings(S); refreshNatural(); draw();
          } }, 'Remover'));
        } else {
          const bar = h('div', { class: 'bar-track', hidden: true }, h('div', { class: 'bar-fill', style: { width: '0%' } }));
          const dl = h('button', { class: 'btn primary', onClick: async (e) => {
            e.stopPropagation();
            dl.disabled = true; bar.hidden = false;
            ctrl = new AbortController();
            try {
              await downloadVoice(name, (got, total) => {
                bar.firstChild.style.width = (total ? (got / total) * 100 : 0) + '%';
                dl.textContent = `Baixando… ${Math.round(got / 1e6)} de ${mb(total)}`;
              }, ctrl.signal);
              toast(`Voz ${v.label} pronta`);
              choose('natural', name);
            } catch (err) {
              if (err?.name !== 'AbortError') toast('Não consegui baixar a voz. Confira a internet e o espaço livre.', 4500);
              draw();
            }
          } }, `Baixar (${mb(sizes[name]?.bytes)})`);
          actions.append(dl, bar);
        }
        rows.push(h('div', { class: 'voice-opt' + (on ? ' on' : ''), role: 'button', tabindex: '0', 'aria-pressed': String(on),
          onClick: () => { if (have) choose('natural', name); } },
          h('span', { class: 'voice-name' }, `${v.label} · voz natural`),
          h('span', { class: 'muted' }, `${v.desc}. Gerada no celular, sem internet${have ? '' : ' depois de baixada'}.`),
          actions));
      }
      body.replaceChildren(...rows,
        h('p', { class: 'muted' }, 'As vozes naturais são mais agradáveis para ouvir por muito tempo e mostram os controles na tela de bloqueio e no fone Bluetooth. Livros em inglês sem tradução continuam com a voz do aparelho.'),
        h('p', { class: 'muted small' }, 'Vozes Piper (dados CC0). Conversão de texto em fonemas pelo espeak-ng (GPL-3.0).'));
    }
    await draw();
    sheet('Voz da narração', body); // o download continua mesmo se o painel for fechado
  }

  function openVoiceHelp() {
    const close = sheet('Ouvir com a tela apagada', h('div', { class: 'settings help' },
      h('p', {}, 'Para economizar bateria, o Android costuma pausar a voz quando a tela apaga. Há dois jeitos de evitar isso:'),
      h('h3', {}, '1. Tela escura (mais garantido)'),
      h('p', {}, 'Deixa a tela preta e protegida contra toques sem querer, mas acesa por baixo. A voz não para, e tela preta gasta muito pouca bateria. Use o botão da lua na barra de áudio.'),
      narr.isPlaying() ? h('button', { class: 'btn primary', onClick: () => { close(); narr.pocket(); } }, 'Usar tela escura agora') : null,
      h('h3', {}, '2. Liberar na bateria do Android (vale para sempre)'),
      h('ol', {},
        h('li', {}, 'Configurações › Apps › Chrome › Bateria › “Sem restrições”. O app instalado usa o Chrome por baixo.'),
        h('li', {}, 'Faça o mesmo com “Serviços de fala do Google” (Speech Services by Google).'),
        h('li', {}, 'Samsung: Configurações › Bateria › Limites de uso em segundo plano › tire o Chrome dos apps em suspensão.'),
        h('li', {}, 'Xiaomi/Redmi: Configurações › Apps › Chrome › Economia de bateria › “Sem restrições”.')),
      h('p', { class: 'muted' }, 'Os nomes mudam um pouco de celular para celular. Mesmo liberado, alguns aparelhos ainda pausam; aí a tela escura resolve.')));
  }

  // ---------- início ----------
  await document.fonts?.ready;
  applySettings(false);
  if (model.scanned) {
    await setMode('pdf');
    if (!meta.ocrAsked) { saveBookMeta({ id, ocrAsked: true }); openOcrSheet(); }
    else toast('PDF escaneado: para o modo livro, use ⋮ › Reconhecer texto (OCR).', 4500);
  } else {
    const pos = await getPos(id);
    // retoma em português se o livro estava traduzido e o tradutor pode iniciar sem toque
    if (foreign && meta.translated && (Object.keys(tr).length || (await mozillaReady()) || (await builtInStatus(model.lang)) === 'available')) {
      trOn = true; // o tradutor em si só é carregado quando faltar algum parágrafo
      updateTrBtn();
    }
    const pb = Math.min(pos?.b || 0, Math.max(0, blocks.length - 1));
    const lastOpened = meta.openedAt || 0;
    renderSection(sectionOf(pb));
    // a frase só vale se o livro reabriu no mesmo idioma em que foi salvo
    showBlock(pb, pos && !!pos.tr === showsTr(pb) ? pos.s : null);
    buildTicks();
    ruler.reset();
    if (opts.listen) narr.startHere();
    else if (pos && (meta.progress || 0) > 0.005 && lastOpened && Date.now() - lastOpened > 8 * 36e5) openRecap(pos, lastOpened);
    else if (!S.tipsSeen) showTips();
  }

  return () => {
    if (saveTimer) savePosNow();
    tracker.stop();
    disposeEngine();
    if (trSaveTimer) { clearTimeout(trSaveTimer); setTranslation(id, tr); }
    disposed = true;
    engine?.destroy?.();
    narr.stop();
    document.querySelector('.pocket')?.remove();
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('visibilitychange', onVis);
    window.removeEventListener('resize', onResize);
    resizeObs.disconnect();
    pdfObserver?.disconnect();
    pdf?.destroy();
    for (const [k, v] of figCache) if (k.startsWith('src:')) v.then((u) => URL.revokeObjectURL(u)).catch(() => {});
  };
}
