// Livros EPUB: um zip com capítulos em XHTML. Vira o mesmo "livro" do modo livro
// (títulos, parágrafos, notas e figuras), então voz, tradução, busca e destaques funcionam igual.
import { unzipSync, strFromU8 } from 'fflate';
import { finishModel, toSup, MODEL_VERSION } from './extract.js';

export const isEpub = (file) => /epub/i.test(file.type || '') || /\.epub$/i.test(file.name || '');

const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : '');
function resolvePath(base, href) {
  const parts = (dirOf(base) + decodeURIComponent(href.split('#')[0])).split('/');
  const out = [];
  for (const s of parts) { if (s === '..') out.pop(); else if (s && s !== '.') out.push(s); }
  return out.join('/');
}

// Abre o zip lendo só os arquivos pedidos (livros com muitas imagens ficam leves)
export class EpubArchive {
  constructor(bytes) { this.bytes = bytes; this.cache = new Map(); }
  static async from(blob) { return new EpubArchive(new Uint8Array(await blob.arrayBuffer())); }
  files(paths) {
    const want = paths.filter((p) => !this.cache.has(p));
    if (want.length) {
      const set = new Set(want);
      const got = unzipSync(this.bytes, { filter: (f) => set.has(f.name) });
      for (const p of want) this.cache.set(p, got[p] || null);
    }
    return paths.map((p) => this.cache.get(p));
  }
  file(path) { return this.files([path])[0]; }
  text(path) { const f = this.file(path); return f ? strFromU8(f) : null; }
  list() { return Object.keys(unzipSync(this.bytes, { filter: () => false })); }
}

const xml = (s, type = 'application/xml') => new DOMParser().parseFromString(s, type);
const byLocal = (doc, name) => [...doc.getElementsByTagName('*')].filter((e) => e.localName === name);

export async function readPackage(arc) {
  const container = arc.text('META-INF/container.xml');
  if (!container) throw new Error('arquivo EPUB inválido');
  // DRM: arquivos cifrados (fora fontes ofuscadas) não dá para ler
  const enc = arc.text('META-INF/encryption.xml');
  if (enc && byLocal(xml(enc), 'EncryptionMethod').some((m) => !/obfuscation|font/i.test(m.getAttribute('Algorithm') || ''))) {
    const err = new Error('Este EPUB tem proteção contra cópia (DRM) e não pode ser aberto fora da loja que o vendeu.');
    err.drm = true;
    throw err;
  }
  const opfPath = byLocal(xml(container), 'rootfile')[0]?.getAttribute('full-path');
  const opf = xml(arc.text(opfPath));
  const meta = (n) => byLocal(opf, n)[0]?.textContent?.trim() || '';
  const manifest = new Map();
  for (const it of byLocal(opf, 'item')) {
    manifest.set(it.getAttribute('id'), { href: resolvePath(opfPath, it.getAttribute('href')), type: it.getAttribute('media-type') || '', props: it.getAttribute('properties') || '' });
  }
  const spine = byLocal(opf, 'itemref').map((r) => manifest.get(r.getAttribute('idref'))).filter((m) => m && /html/.test(m.type));
  const coverId = byLocal(opf, 'meta').find((m) => m.getAttribute('name') === 'cover')?.getAttribute('content');
  const cover = [...manifest.values()].find((m) => /cover-image/.test(m.props)) || manifest.get(coverId) || null;
  const nav = [...manifest.values()].find((m) => /\bnav\b/.test(m.props));
  const ncx = [...manifest.values()].find((m) => /ncx/.test(m.type));
  return { opfPath, title: meta('title'), author: meta('creator'), lang: meta('language'), manifest, spine, cover, nav, ncx };
}

export async function epubInfo(file) {
  const arc = await EpubArchive.from(file);
  const pkg = await readPackage(arc);
  let cover = null;
  if (pkg.cover && /image/.test(pkg.cover.type)) {
    try { cover = await thumb(new Blob([arc.file(pkg.cover.href)], { type: pkg.cover.type })); } catch { /* sem capa */ }
  }
  return { title: pkg.title, author: pkg.author, chapters: pkg.spine.length, cover };
}

async function thumb(blob, width = 160) {
  const bmp = await createImageBitmap(blob);
  const c = document.createElement('canvas');
  c.width = width;
  c.height = Math.round((bmp.height / bmp.width) * width);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  return c.toDataURL('image/jpeg', 0.75);
}

const BLOCK = new Set(['p', 'div', 'section', 'article', 'blockquote', 'li', 'ul', 'ol', 'dl', 'dt', 'dd', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'figure', 'figcaption', 'table', 'tr', 'td', 'th', 'aside', 'header', 'footer', 'main', 'body', 'hr', 'nav']);
const SKIP = new Set(['script', 'style', 'head', 'title', 'nav']);
const epubType = (el) => (el.getAttribute?.('epub:type') || el.getAttributeNS?.('http://www.idpf.org/2007/ops', 'type') || '') + ' ' + (el.getAttribute?.('role') || '');

export async function extractEpub(file, onProgress) {
  const arc = await EpubArchive.from(file);
  const pkg = await readPackage(arc);
  const blocks = [];
  const chapterOf = new Map(); // arquivo do capítulo -> número
  pkg.spine.forEach((s, i) => chapterOf.set(s.href, i + 1));
  const dims = new Map();
  const imageDims = async (path, type) => {
    if (dims.has(path)) return dims.get(path);
    let d = [4, 3];
    try {
      const bmp = await createImageBitmap(new Blob([arc.file(path)], { type: type || 'image/jpeg' }));
      d = [bmp.width, bmp.height];
      bmp.close?.();
    } catch { /* SVG ou formato raro: proporção padrão */ }
    dims.set(path, d);
    return d;
  };
  const typeOf = (path) => [...pkg.manifest.values()].find((m) => m.href === path)?.type || '';

  for (const [i, item] of pkg.spine.entries()) {
    const src = arc.text(item.href);
    if (!src) continue;
    let doc = xml(src, 'application/xhtml+xml');
    if (doc.querySelector('parsererror')) doc = xml(src, 'text/html'); // XHTML malformado
    const page = i + 1;
    const pending = []; // figuras precisam de await: guarda e resolve depois
    const textOf = (el) => {
      let t = '';
      const walk = (n) => {
        if (n.nodeType === 3) { t += n.nodeValue; return; }
        if (n.nodeType !== 1 || SKIP.has(n.localName)) return;
        if (n.localName === 'br') { t += ' '; return; }
        // chamada de nota (¹) em vez de "1" grudado na palavra
        if (/noteref/.test(epubType(n)) || (n.localName === 'a' && n.parentNode?.localName === 'sup' && /^\s*\[?\d{1,3}\]?\s*$/.test(n.textContent))) {
          t += toSup(n.textContent.replace(/\D/g, ''));
          return;
        }
        if (n.localName === 'sup' && /^\s*\d{1,3}\s*$/.test(n.textContent)) { t += toSup(n.textContent.trim()); return; }
        for (const c of n.childNodes) walk(c);
      };
      walk(el);
      return t.replace(/\s+/g, ' ').trim();
    };
    const images = (el) => [...el.getElementsByTagName('*')].filter((e) => e.localName === 'img' || e.localName === 'image')
      .map((e) => e.getAttribute('src') || e.getAttribute('xlink:href') || e.getAttributeNS?.('http://www.w3.org/1999/xlink', 'href') || e.getAttribute('href'))
      .filter(Boolean).map((h) => resolvePath(item.href, h));
    const hasBlockChild = (el) => [...el.children].some((c) => BLOCK.has(c.localName));

    const visit = (el) => {
      if (SKIP.has(el.localName)) return;
      const type = epubType(el);
      if (/footnote|endnote|rearnote|\bnote\b/.test(type) && el.localName !== 'a') {
        const t = textOf(el);
        if (t) blocks.push({ t: 'n', text: t, page });
        return;
      }
      if (/pagebreak/.test(type)) return;
      if (hasBlockChild(el)) {
        // texto solto entre blocos (comum em EPUBs mal formatados) também vira parágrafo
        let run = [];
        const flush = () => {
          const t = run.map((n) => (n.nodeType === 3 ? n.nodeValue : textOf(n))).join('').replace(/\s+/g, ' ').trim();
          if (t) blocks.push({ t: 'p', text: t, page });
          run = [];
        };
        for (const c of el.childNodes) {
          if (c.nodeType === 1 && BLOCK.has(c.localName)) { flush(); visit(c); }
          else if (!(c.nodeType === 1 && SKIP.has(c.localName))) run.push(c);
        }
        flush();
        return;
      }
      const name = el.localName;
      const text = textOf(el);
      for (const src of images(el)) {
        const blk = { t: 'f', text: '', page, src };
        blocks.push(blk);
        pending.push(imageDims(src, typeOf(src)).then(([w, h]) => { blk.w = w; blk.h = h; }));
      }
      if (!text) return;
      if (/^h[1-6]$/.test(name)) blocks.push({ t: 'h', text, page });
      else if (name === 'li') blocks.push({ t: 'p', text: '• ' + text, page, c: false });
      else blocks.push({ t: 'p', text, page });
    };
    const body = doc.body || byLocal(doc, 'body')[0];
    const before = blocks.length;
    if (body) visit(body);
    if (i > 0 && blocks.length > before) blocks[before].nc = true; // cada capítulo começa numa página nova
    await Promise.all(pending);
    onProgress?.((i + 1) / pkg.spine.length);
  }

  // Sumário: nav.xhtml (EPUB 3) ou toc.ncx (EPUB 2), apontando para o capítulo
  const outline = [];
  try {
    if (pkg.nav) {
      const nav = xml(arc.text(pkg.nav.href), 'application/xhtml+xml');
      const toc = byLocal(nav, 'nav').find((n) => /toc/.test(epubType(n))) || byLocal(nav, 'nav')[0];
      for (const a of toc ? byLocal(toc, 'a') : []) {
        const p = chapterOf.get(resolvePath(pkg.nav.href, a.getAttribute('href') || ''));
        let depth = 0;
        for (let n = a.parentNode; n && n !== toc; n = n.parentNode) if (n.localName === 'ol') depth++;
        if (p) outline.push({ title: a.textContent.replace(/\s+/g, ' ').trim(), page: p, depth: Math.max(0, Math.min(2, depth - 1)) });
      }
    } else if (pkg.ncx) {
      const ncx = xml(arc.text(pkg.ncx.href));
      for (const np of byLocal(ncx, 'navPoint')) {
        const label = byLocal(np, 'text')[0]?.textContent?.trim();
        const p = chapterOf.get(resolvePath(pkg.ncx.href, byLocal(np, 'content')[0]?.getAttribute('src') || ''));
        let depth = 0;
        for (let n = np.parentNode; n && n.localName === 'navPoint'; n = n.parentNode) depth++;
        if (label && p) outline.push({ title: label, page: p, depth: Math.min(2, depth) });
      }
    }
  } catch { /* sem sumário: o app usa os títulos */ }

  const model = finishModel(blocks, { scanned: false, numPages: pkg.spine.length, outline, format: 'epub' });
  const l = (pkg.lang || '').toLowerCase();
  if (l.startsWith('en')) model.lang = 'en';
  else if (l.startsWith('pt')) model.lang = 'pt-BR';
  model.v = MODEL_VERSION;
  return model;
}
