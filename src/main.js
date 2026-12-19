import '@fontsource/literata/latin-400.css';
import '@fontsource/literata/latin-ext-400.css';
import '@fontsource/literata/latin-400-italic.css';
import '@fontsource/literata/latin-600.css';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-ext-400.css';
import '@fontsource/inter/latin-600.css';
import './styles.css';
import { renderLibrary, importFiles } from './library.js';
import { openReader } from './reader.js';
import { renderStats } from './statsview.js';
import { toast, closeAllSheets, applyTheme } from './ui.js';
import { loadSettings } from './store.js';

const root = document.getElementById('app');
let dispose = null;
let routing = Promise.resolve();

function route() {
  routing = routing.then(async () => {
    closeAllSheets();
    dispose?.();
    dispose = null;
    applyTheme(loadSettings().theme);
    const m = location.hash.match(/^#\/ler\/([\w-]+)(\?ouvir)?/);
    if (m) dispose = await openReader(root, m[1], { listen: !!m[2] });
    else if (location.hash.startsWith('#/estatisticas')) await renderStats(root);
    else await renderLibrary(root);
  }).catch((err) => { console.error(err); toast('Algo deu errado. Tente de novo.'); });
}

// PDFs que chegaram pelo botão "Compartilhar" do Android (ver sw.js)
async function receiveShared() {
  if (!('caches' in window)) return;
  const cache = await caches.open('shared-files');
  const reqs = await cache.keys();
  if (!reqs.length) return;
  const files = [];
  for (const req of reqs) {
    const res = await cache.match(req);
    const name = decodeURIComponent(res.headers.get('X-Filename') || 'documento.pdf');
    files.push(new File([await res.blob()], name, { type: /\.epub$/i.test(name) ? 'application/epub+zip' : 'application/pdf' }));
    await cache.delete(req);
  }
  toast('Recebendo livro…');
  const id = await importFiles(files);
  history.replaceState(null, '', location.pathname + (id ? '#/ler/' + id : '#/'));
}

window.addEventListener('hashchange', route);

(async () => {
  navigator.storage?.persist?.().catch(() => {});
  if (new URLSearchParams(location.search).has('shared')) await receiveShared().catch(console.error);
  route();
})();

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register('./sw.js').catch(console.error);
}
