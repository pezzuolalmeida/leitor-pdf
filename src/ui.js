// Pequenos utilitários de interface. Texto vindo de PDFs entra sempre como textContent.
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v; // só para ícones fixos do próprio app
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

const svg = (d, extra = '') =>
  `<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ${extra}>${d}</svg>`;

export const icon = {
  back: svg('<path d="M15 6l-6 6 6 6"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  more: svg('<circle cx="12" cy="5" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="12" cy="19" r="1.2"/>'),
  headphones: svg('<path d="M3 14v-2a9 9 0 0 1 18 0v2"/><rect x="3" y="14" width="4" height="6" rx="1"/><rect x="17" y="14" width="4" height="6" rx="1"/>'),
  play: svg('<path d="M8 5v14l11-7z" fill="currentColor"/>'),
  pause: svg('<rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor"/><rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor"/>'),
  prev: svg('<path d="M19 6l-8 6 8 6zM5 6v12"/>'),
  next: svg('<path d="M5 6l8 6-8 6zM19 6v12"/>'),
  list: svg('<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>'),
  mark: svg('<path d="M6 3h12v18l-6-4-6 4z"/>'),
  close: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  book: svg('<path d="M4 19V5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/>'),
  file: svg('<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/>'),
  trash: svg('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
  translate: svg('<path d="M4 5h9M8.5 3v2M6 9c1.4 2.6 3.6 4.6 6.5 5.8M11 5c-.8 4-3.2 7.6-7 9.5"/><path d="M13.5 21l3.8-9 3.8 9M14.8 18h5"/>'),
  save: svg('<path d="M12 3v12M7 10l5 5 5-5M4 19h16"/>'),
  restore: svg('<path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5"/>'),
  share: svg('<path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7M16 6l-4-4-4 4M12 2v13"/>'),
  scan: svg('<path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2M7 12h10"/>'),
  dict: svg('<path d="M2 4h7a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H2zM22 4h-7a3 3 0 0 0-3 3v13a2 2 0 0 1 2-2h8z"/>'),
  help: svg('<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17h.01"/>'),
  chart: svg('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>'),
  search: svg('<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>'),
  voice: svg('<path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z"/><path d="M19 11a7 7 0 0 1-14 0M12 18v3"/>'),
  moon: svg('<path d="M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10z"/>'),
};

export function toast(msg, ms = 2600) {
  document.querySelectorAll('.toast').forEach((x) => x.remove());
  const t = h('div', { class: 'toast', role: 'status' }, msg);
  document.body.append(t);
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 200); }, ms);
}

// Painéis: o gesto/botão "voltar" do Android fecha o painel aberto, em vez de sair da tela.
const openSheets = [];
let ignorePop = false;
window.addEventListener('popstate', () => {
  if (ignorePop) { ignorePop = false; return; }
  openSheets[openSheets.length - 1]?.(true);
});

export function closeAllSheets() {
  while (openSheets.length) openSheets[openSheets.length - 1](true, true);
}

// Um painel aberto por toque longo: ao soltar o dedo, o celular gera um "clique" no mesmo ponto,
// que cairia num botão do painel recém-aberto. Esse clique é ignorado.
// Só o clique no mesmo ponto em que o dedo saiu é ignorado: um toque de verdade logo em seguida vale.
let pointerDown = false, armed = false, eatClickUntil = 0, upX = 0, upY = 0;
document.addEventListener('pointerdown', () => { pointerDown = true; }, true);
document.addEventListener('pointerup', (e) => {
  pointerDown = false;
  if (armed) { armed = false; eatClickUntil = Date.now() + 450; upX = e.clientX; upY = e.clientY; }
}, true);
document.addEventListener('pointercancel', () => { pointerDown = false; armed = false; }, true);
document.addEventListener('click', (e) => {
  if (Date.now() < eatClickUntil && Math.hypot(e.clientX - upX, e.clientY - upY) < 16 && e.target.closest?.('.sheet-wrap')) {
    eatClickUntil = 0;
    e.preventDefault();
    e.stopPropagation();
  }
}, true);

export function sheet(title, body, { onClose } = {}) {
  if (pointerDown) armed = true;
  if (!history.state?.sheet) history.pushState({ ...(history.state || {}), sheet: true }, '');
  const close = (fromBack = false, silent = false) => {
    if (!wrap.isConnected) return;
    wrap.remove();
    openSheets.splice(openSheets.indexOf(close), 1);
    onClose?.();
    if (silent) return;
    if (fromBack) {
      if (openSheets.length) history.pushState({ sheet: true }, '');
      return;
    }
    // fechou pelo X: tira a entrada extra do histórico, se nenhum outro painel abriu logo em seguida
    setTimeout(() => {
      if (!openSheets.length && history.state?.sheet) { ignorePop = true; history.back(); }
    }, 0);
  };
  const openedAt = Date.now();
  // o "clique" que o celular gera ao soltar um toque longo não deve fechar o painel recém-aberto
  const wrap = h('div', { class: 'sheet-wrap', onClick: (e) => { if (e.target === wrap && Date.now() - openedAt > 600) close(); } },
    h('section', { class: 'sheet', role: 'dialog', 'aria-label': title },
      h('div', { class: 'sheet-head' },
        h('h2', {}, title),
        h('button', { class: 'icon-btn', 'aria-label': 'Fechar', html: icon.close, onClick: () => close() })),
      body));
  document.body.append(wrap);
  openSheets.push(close);
  return () => close();
}

// Tema também na biblioteca, e a barra do sistema na mesma cor.
const THEME_BG = { papel: '#F5EFE4', sepia: '#EBDDC3', noite: '#121212', eink: '#ECECE7', contraste: '#FFFFFF' };
export function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_BG[theme] || THEME_BG.papel);
}
