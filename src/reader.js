import { h, icon, toast, sheet } from './ui.js';
import {
  getBookMeta, getFile, getModel, setModel, getPos, setPos, getHighlights, setHighlights,
  saveBookMeta, loadSettings, saveSettings,
} from './store.js';
import { loadPdf, extractBook, splitSentences, speechText, MODEL_VERSION } from './extract.js';

const THEMES = [
  ['papel', 'Papel'], ['sepia', 'Sépia'], ['noite', 'Noite'], ['eink', 'E-ink'],
];

export async function openReader(root, id) {
  const meta = await getBookMeta(id);
  if (!meta) { location.hash = '#/'; return () => {}; }
  const file = await getFile(id);
  const S = loadSettings();
  let pdf = null;
  const getPdf = async () => (pdf ||= await loadPdf(file));
  let disposed = false;

  // ---------- estrutura da tela ----------
  const pagesEl = h('div', { class: 'pages' });
  const viewport = h('main', { class: 'viewport', 'aria-label': 'Texto do livro' }, pagesEl);
  const pdfView = h('div', { class: 'pdfview', hidden: true });
  const status = h('div', { class: 'status', 'aria-live': 'polite' });
  const range = h('input', { type: 'range', min: 0, max: 1000, value: 0, 'aria-label': 'Posição no livro' });
  const modeBtn = h('button', { class: 'chip-btn' }, 'PDF original');
  const listenBtn = h('button', { class: 'listen', 'aria-label': 'Ouvir a partir daqui', html: icon.headphones });
  const top = h('header', { class: 'bar top' },
    h('a', { class: 'icon-btn', href: '#/', 'aria-label': 'Voltar à biblioteca', html: icon.back }),
    h('div', { class: 'title' }, meta.title),
    modeBtn,
    h('button', { class: 'icon-btn', 'aria-label': 'Sumário', html: icon.list, onClick: () => openToc() }),
    h('button', { class: 'icon-btn', 'aria-label': 'Destaques', html: icon.mark, onClick: () => openHighlights() }),
    h('button', { class: 'icon-btn aa', 'aria-label': 'Texto e luz', onClick: () => openSettings() }, 'Aa'));
  const bottom = h('footer', { class: 'bar bottom' }, h('div', { class: 'range-wrap' }, range), listenBtn);
  const audio = buildAudioBar();
  const warm = h('div', { class: 'overlay warm', 'aria-hidden': 'true' });
  const dim = h('div', { class: 'overlay dim', 'aria-hidden': 'true' });
  const app = h('div', { class: 'reader' }, top, viewport, pdfView, status, bottom, audio.el, warm, dim);
  root.replaceChildren(app);

  // ---------- modelo (modo livro) ----------
  let model = await getModel(id);
  if (!model || model.v !== MODEL_VERSION) {
    const bar = h('div', { class: 'bar-fill', style: { width: '0%' } });
    const label = h('div', {}, 'Preparando o modo livro…');
    const loading = h('div', { class: 'loading' }, h('div', { class: 'loading-box' }, label,
      h('div', { class: 'bar-track' }, bar), h('div', { class: 'muted' }, 'Isso só acontece na primeira vez que você abre este PDF.')));
    app.append(loading);
    try {
      model = await extractBook(await getPdf(), (p) => {
        bar.style.width = Math.round(p * 100) + '%';
        label.textContent = `Preparando o modo livro… ${Math.round(p * 100)}%`;
      });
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
  const blocks = model.blocks;
  const cum = [0];
  for (const b of blocks) cum.push(cum[cum.length - 1] + b.text.length + 1);
  const total = cum[cum.length - 1] || 1;
  const sentCache = new Map();
  const sentences = (b) => {
    if (!sentCache.has(b)) sentCache.set(b, blocks[b].t === 'p' ? splitSentences(blocks[b].text) : [blocks[b].text]);
    return sentCache.get(b);
  };
  const sectionOf = (b) => {
    let lo = 0, hi = model.sections.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (model.sections[m] <= b) lo = m; else hi = m - 1; }
    return lo;
  };
  pagesEl.lang = model.lang;
  let hl = await getHighlights(id);

  // ---------- paginação ----------
  let sec = -1, page = 0, pageCount = 1, stride = 1, secStart = 0, blockEls = [];

  function renderSection(si) {
    sec = si;
    secStart = model.sections[si];
    const end = model.sections[si + 1] ?? blocks.length;
    const frag = document.createDocumentFragment();
    blockEls = [];
    for (let b = secStart; b < end; b++) {
      const blk = blocks[b];
      const el = document.createElement(blk.t === 'h' ? 'h2' : 'p');
      el.className = 'blk ' + blk.t;
      el.dataset.b = b;
      sentences(b).forEach((s, i) => {
        const sp = document.createElement('span');
        sp.className = hl[b + ':' + i] ? 's hl' : 's';
        sp.dataset.s = i;
        sp.textContent = s;
        el.append(sp, ' ');
      });
      frag.append(el);
      blockEls.push(el);
    }
    pagesEl.replaceChildren(frag);
    measure();
  }

  function measure() {
    const cs = getComputedStyle(viewport);
    const pl = parseFloat(cs.paddingLeft), pr = parseFloat(cs.paddingRight);
    const pt = parseFloat(cs.paddingTop), pb = parseFloat(cs.paddingBottom);
    const w = Math.floor(viewport.clientWidth - pl - pr);
    const hgt = Math.floor(viewport.clientHeight - pt - pb);
    const gap = pl + pr;
    Object.assign(pagesEl.style, { width: w + 'px', height: hgt + 'px', columnWidth: w + 'px', columnGap: gap + 'px' });
    stride = w + gap;
    pageCount = Math.max(1, Math.round((pagesEl.scrollWidth + gap) / stride));
  }

  function goTo(p, animate) {
    page = Math.max(0, Math.min(pageCount - 1, p));
    pagesEl.style.transition = animate && S.animate && S.theme !== 'eink' ? 'transform .28s ease' : 'none';
    pagesEl.style.transform = `translateX(${-page * stride}px)`;
    updateStatus();
    savePosSoon();
  }

  const colOf = (el) => {
    const r = el.getClientRects()[0];
    if (!r) return 0;
    return Math.max(0, Math.floor((r.left - pagesEl.getBoundingClientRect().left + 2) / stride));
  };

  function topBlock() {
    if (!blockEls.length) return 0;
    let lo = 0, hi = blockEls.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (colOf(blockEls[m]) <= page) lo = m; else hi = m - 1; }
    return secStart + lo;
  }

  function firstSentenceOnPage() {
    const b = topBlock();
    const spans = blockEls[b - secStart]?.querySelectorAll('.s') || [];
    for (const sp of spans) if (colOf(sp) >= page) return { b, s: +sp.dataset.s };
    return { b: Math.min(b + 1, blocks.length - 1), s: 0 };
  }

  function showBlock(b, s, animate = false) {
    if (!blocks.length) return;
    b = Math.max(0, Math.min(blocks.length - 1, b));
    const si = sectionOf(b);
    if (si !== sec) renderSection(si);
    let el = blockEls[b - secStart];
    if (s != null) el = el.querySelector(`[data-s="${s}"]`) || el;
    goTo(colOf(el), animate);
  }

  function next() {
    if (page < pageCount - 1) goTo(page + 1, true);
    else if (sec < model.sections.length - 1) { renderSection(sec + 1); goTo(0, false); }
  }
  function prev() {
    if (page > 0) goTo(page - 1, true);
    else if (sec > 0) { renderSection(sec - 1); goTo(pageCount - 1, false); }
  }

  function updateStatus() {
    if (mode === 'pdf') return;
    const b = topBlock();
    const pct = cum[b] / total;
    range.value = Math.round(pct * 1000);
    const left = pageCount - 1 - page;
    const rest = left === 0 ? 'fim do capítulo' : left === 1 ? '1 pág. até o fim do capítulo' : `${left} págs. até o fim do capítulo`;
    status.textContent = `${Math.round(pct * 100)}% · pág. ${blocks[b]?.page ?? 1} do PDF · ${rest}`;
  }

  let saveTimer = null;
  function savePosNow() {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (disposed || mode !== 'livro' || !blocks.length || !pagesEl.isConnected) return;
    const b = topBlock();
    setPos(id, { b });
    saveBookMeta({ id, progress: cum[b] / total, openedAt: Date.now() });
  }
  function savePosSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(savePosNow, 400);
  }

  range.addEventListener('change', () => {
    const target = (range.value / 1000) * total;
    let lo = 0, hi = blocks.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (cum[m] <= target) lo = m; else hi = m - 1; }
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
    document.documentElement.dataset.theme = S.theme;
    app.style.setProperty('--fs', S.fontSize + 'px');
    app.style.setProperty('--lh', S.lineHeight);
    app.style.setProperty('--margin', S.margin + 'px');
    app.classList.toggle('sans', S.font === 'sans');
    app.classList.toggle('justify', !!S.justify);
    warm.style.opacity = (effectiveWarm() / 100) * 0.32;
    dim.style.opacity = (S.dim / 100) * 0.6;
    if (relayout && sec >= 0 && mode === 'livro') {
      const b = topBlock();
      measure();
      showBlock(b);
    }
  }

  // ---------- toques e gestos ----------
  let down = null, pressTimer = null, longPressed = false;
  viewport.addEventListener('contextmenu', (e) => e.preventDefault());
  viewport.addEventListener('pointerdown', (e) => {
    down = { x: e.clientX, y: e.clientY };
    longPressed = false;
    const sp = e.target.closest?.('.s');
    clearTimeout(pressTimer);
    if (sp) pressTimer = setTimeout(() => { longPressed = true; sentenceMenu(sp); }, 480);
  });
  viewport.addEventListener('pointermove', (e) => {
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 10) clearTimeout(pressTimer);
  });
  viewport.addEventListener('pointerup', (e) => {
    clearTimeout(pressTimer);
    if (!down || longPressed) { down = null; return; }
    const dx = e.clientX - down.x, dy = e.clientY - down.y;
    down = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) { dx < 0 ? next() : prev(); return; }
    if (Math.abs(dx) > 10 || Math.abs(dy) > 10) return;
    const r = viewport.getBoundingClientRect();
    const rel = (e.clientX - r.left) / r.width;
    if (rel < 0.3) prev();
    else if (rel > 0.7) next();
    else app.classList.toggle('immersive');
  });
  let wheelAt = 0;
  viewport.addEventListener('wheel', (e) => {
    if (Date.now() - wheelAt < 350 || Math.abs(e.deltaY) < 10) return;
    wheelAt = Date.now();
    e.deltaY > 0 ? next() : prev();
  }, { passive: true });
  const onKey = (e) => {
    if (document.querySelector('.sheet-wrap') || mode !== 'livro') return;
    if (['ArrowRight', 'PageDown', ' '].includes(e.key)) { e.preventDefault(); next(); }
    if (['ArrowLeft', 'PageUp'].includes(e.key)) { e.preventDefault(); prev(); }
  };
  document.addEventListener('keydown', onKey);
  let resizeTimer = null;
  const onResize = () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (mode === 'livro' && sec >= 0) { const b = topBlock(); measure(); showBlock(b); } }, 150);
  };
  window.addEventListener('resize', onResize);

  // ---------- destaques ----------
  function sentenceMenu(sp) {
    const b = +sp.closest('.blk').dataset.b, s = +sp.dataset.s;
    const key = b + ':' + s;
    const text = sentences(b)[s];
    const close = sheet('Trecho', h('div', { class: 'menu' },
      h('blockquote', { class: 'quote' }, text),
      h('button', { class: 'menu-item', onClick: async () => {
        if (hl[key]) { delete hl[key]; sp.classList.remove('hl'); } else { hl[key] = { b, s, text, at: Date.now() }; sp.classList.add('hl'); }
        await setHighlights(id, hl); close();
      } }, hl[key] ? 'Remover destaque' : 'Destacar'),
      h('button', { class: 'menu-item', onClick: async () => {
        const note = prompt('Sua nota sobre este trecho:', hl[key]?.note || '');
        if (note == null) return;
        hl[key] = { ...(hl[key] || { b, s, text, at: Date.now() }), note: note.trim() };
        sp.classList.add('hl');
        await setHighlights(id, hl); close();
      } }, hl[key]?.note ? 'Editar nota' : 'Adicionar nota'),
      h('button', { class: 'menu-item', onClick: () => { close(); narr.play(b, s); } }, 'Ouvir daqui'),
      h('button', { class: 'menu-item', onClick: async () => {
        await navigator.clipboard?.writeText(text).catch(() => {}); toast('Trecho copiado'); close();
      } }, 'Copiar')));
  }

  function openHighlights() {
    const items = Object.entries(hl).map(([k, v]) => ({ k, ...v })).sort((a, b) => a.b - b.b || a.s - b.s);
    const toMd = () => `# ${meta.title}\n\n` + items.map((i) => `> ${i.text}\n${i.note ? `\n${i.note}\n` : ''}\n— pág. ${blocks[i.b]?.page ?? '?'}\n`).join('\n');
    const close = sheet('Destaques', items.length
      ? h('div', { class: 'menu' },
          h('button', { class: 'btn', onClick: async () => { await navigator.clipboard?.writeText(toMd()).catch(() => {}); toast('Destaques copiados em Markdown'); } }, 'Copiar todos (para Notion, Obsidian…)'),
          items.map((i) => h('button', { class: 'hl-item', onClick: () => { close(); setMode('livro'); showBlock(i.b, i.s); } },
            h('span', { class: 'hl-text' }, i.text),
            i.note ? h('span', { class: 'hl-note' }, i.note) : null,
            h('span', { class: 'muted' }, `pág. ${blocks[i.b]?.page ?? '?'} do PDF`))))
      : h('p', { class: 'muted pad' }, 'Ainda não há destaques. Toque e segure uma frase para destacar.'));
  }

  function openToc() {
    let entries = [];
    if (model.outline?.length) {
      entries = model.outline.map((o) => {
        const b = blocks.findIndex((x) => x.page >= o.page);
        return { title: o.title, b: b < 0 ? blocks.length - 1 : b, depth: o.depth, page: o.page };
      });
    } else {
      blocks.forEach((x, i) => { if (x.t === 'h' && entries.length < 300) entries.push({ title: x.text, b: i, depth: 0, page: x.page }); });
    }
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
      h('div', { class: 'row' }, h('span', {}, 'Tamanho da letra'),
        h('span', { class: 'stepper' },
          h('button', { 'aria-label': 'Diminuir letra', onClick: () => set('fontSize', Math.max(13, S.fontSize - 1), true) }, 'A−'),
          h('b', {}, String(S.fontSize)),
          h('button', { 'aria-label': 'Aumentar letra', onClick: () => set('fontSize', Math.min(34, S.fontSize + 1), true) }, 'A+'))),
      h('div', { class: 'row' }, h('span', {}, 'Fonte'), seg('font', [['serif', 'Serifada'], ['sans', 'Sem serifa']])),
      h('div', { class: 'row' }, h('span', {}, 'Espaço entre linhas'), seg('lineHeight', [[1.4, 'Justo'], [1.6, 'Médio'], [1.85, 'Amplo']])),
      h('div', { class: 'row' }, h('span', {}, 'Margens'), seg('margin', [[16, 'P'], [24, 'M'], [36, 'G']])),
      slider('warm', 'Luz quente', 0, 100),
      slider('dim', 'Escurecer além do mínimo', 0, 100),
      toggle('autoWarm', 'Luz automática', 'Mais quente à noite'),
      toggle('justify', 'Texto justificado'),
      toggle('animate', 'Animação ao virar página'),
      h('p', { class: 'muted' }, 'Dica: toque nas laterais ou deslize para virar a página. Toque e segure uma frase para destacar.')));
  }

  // ---------- modo PDF original ----------
  let mode = 'livro', pdfBuilt = false, pdfObserver = null;
  async function setMode(m) {
    if (m === mode) return;
    if (m === 'livro' && model.scanned) { toast('Este PDF é escaneado (imagem). O modo livro ainda não lê esse tipo.'); return; }
    if (m === 'pdf') {
      const b = topBlock();
      mode = 'pdf';
      modeBtn.textContent = 'Modo livro';
      viewport.hidden = true; pdfView.hidden = false;
      await buildPdfView();
      const target = pdfView.querySelector(`[data-p="${blocks[b]?.page || 1}"]`);
      if (target) pdfView.scrollTop = target.offsetTop - 8;
      updatePdfStatus();
    } else {
      const p = currentPdfPage();
      mode = 'livro';
      modeBtn.textContent = 'PDF original';
      pdfView.hidden = true; viewport.hidden = false;
      const b = blocks.findIndex((x) => x.page >= p);
      measure();
      showBlock(b < 0 ? 0 : b);
    }
  }
  modeBtn.addEventListener('click', () => setMode(mode === 'livro' ? 'pdf' : 'livro'));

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

  function buildNarrator() {
    const N = { playing: false, b: 0, s: 0, chunk: 0, token: 0, lock: null, sleepAt: 0, speaking: null, fails: 0 };
    const RATES = [0.8, 1, 1.15, 1.3, 1.5, 1.75, 2];
    const voice = () => {
      const voices = speechSynthesis.getVoices();
      const want = S.voices?.[model.lang];
      const pref = model.lang === 'en' ? 'en' : 'pt-br';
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
    function follow() {
      N.speaking?.classList.remove('speaking');
      if (mode !== 'livro') return;
      if (sectionOf(N.b) !== sec) renderSection(sectionOf(N.b));
      const sp = blockEls[N.b - secStart]?.querySelector(`[data-s="${N.s}"]`);
      if (!sp) return;
      sp.classList.add('speaking');
      N.speaking = sp;
      const c = colOf(sp);
      if (c !== page) goTo(c, true);
    }
    function speak() {
      if (!N.playing || disposed) return;
      if (N.sleepAt && Date.now() > N.sleepAt) { stop(); toast('Timer: narração pausada'); return; }
      for (;;) {
        if (N.b >= blocks.length) { stop(); toast('Fim do livro'); return; }
        if (S.skipNotes && blocks[N.b].t === 'n') { N.b++; N.s = 0; N.chunk = 0; continue; }
        const sents = sentences(N.b);
        if (N.s >= sents.length) { N.b++; N.s = 0; N.chunk = 0; continue; }
        const parts = chunks(speechText(sents[N.s]));
        if (N.chunk >= parts.length) { N.s++; N.chunk = 0; continue; }
        follow();
        const u = new SpeechSynthesisUtterance(parts[N.chunk]);
        const v = voice();
        if (v) { u.voice = v; u.lang = v.lang; } else u.lang = model.lang === 'en' ? 'en-US' : 'pt-BR';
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
    async function lockScreen() {
      if (!S.keepAwake || !('wakeLock' in navigator)) return;
      try { N.lock = await navigator.wakeLock.request('screen'); } catch { /* sem permissão */ }
    }
    function play(b, s) {
      if (!('speechSynthesis' in window)) { toast('Este navegador não tem leitura em voz alta.'); return; }
      if (!blocks.length) { toast('Não há texto para ler neste PDF.'); return; }
      N.b = b; N.s = s; N.chunk = 0; N.playing = true; N.fails = 0;
      N.token++;
      speechSynthesis.cancel();
      app.classList.add('listening');
      lockScreen();
      ui();
      setTimeout(speak, 60);
    }
    function stop() {
      N.playing = false;
      N.token++;
      speechSynthesis.cancel();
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
    };
  }

  function buildAudioBar() {
    const btn = (label, html, onClick, cls = 'icon-btn') => h('button', { class: cls, 'aria-label': label, html, onClick });
    const play = btn('Tocar', icon.play, () => narr.toggle(), 'play-btn');
    const rate = h('button', { class: 'chip-btn', 'aria-label': 'Velocidade', onClick: () => narr.cycleRate() }, '1×');
    const timer = h('button', { class: 'chip-btn', 'aria-label': 'Timer para parar', onClick: () => narr.cycleTimer() }, 'Timer');
    const el = h('div', { class: 'audiobar', role: 'region', 'aria-label': 'Narração' },
      rate,
      btn('Frase anterior', icon.prev, () => narr.skip(-1)),
      play,
      btn('Próxima frase', icon.next, () => narr.skip(1)),
      timer,
      btn('Fechar narração', icon.close, () => narr.close()));
    return { el, play, rate, timer };
  }
  listenBtn.addEventListener('click', () => narr.startHere());
  narr.ui();
  if ('speechSynthesis' in window) speechSynthesis.getVoices();
  const onVis = () => narr.relock();
  document.addEventListener('visibilitychange', onVis);

  // ---------- início ----------
  await document.fonts?.ready;
  applySettings(false);
  if (model.scanned) {
    toast('Este PDF parece escaneado: abrindo a página original.', 4000);
    await setMode('pdf');
  } else {
    const pos = await getPos(id);
    renderSection(sectionOf(pos?.b || 0));
    showBlock(pos?.b || 0);
  }

  return () => {
    if (saveTimer) savePosNow();
    disposed = true;
    narr.stop();
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('visibilitychange', onVis);
    window.removeEventListener('resize', onResize);
    pdfObserver?.disconnect();
    pdf?.destroy();
    delete document.documentElement.dataset.theme;
  };
}
