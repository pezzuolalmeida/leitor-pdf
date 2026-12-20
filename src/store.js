// Tudo fica no próprio aparelho (IndexedDB e localStorage). Nada é enviado para fora.
import { get, set, del, update } from 'idb-keyval';

export const listBooks = async () => (await get('books')) || [];

export async function saveBookMeta(meta) {
  await update('books', (list = []) => {
    const i = list.findIndex((b) => b.id === meta.id);
    if (i >= 0) list[i] = { ...list[i], ...meta };
    else list.unshift(meta);
    return list;
  });
}

export async function getBookMeta(id) {
  return (await listBooks()).find((b) => b.id === id);
}

export async function removeBook(id) {
  await update('books', (list = []) => list.filter((b) => b.id !== id));
  await Promise.all(['file:', 'model:', 'pos:', 'hl:', 'tr:', 'ocr:'].map((p) => del(p + id)));
}

export const getFile = (id) => get('file:' + id);
export const setFile = (id, blob) => set('file:' + id, blob);
export const getModel = (id) => get('model:' + id);
export const setModel = (id, m) => set('model:' + id, m);
export const getPos = (id) => get('pos:' + id);
export const setPos = (id, p) => set('pos:' + id, p);
export const getHighlights = async (id) => (await get('hl:' + id)) || {};
export const setHighlights = (id, h) => set('hl:' + id, h);
export const getTranslation = async (id) => (await get('tr:' + id)) || {};
export const setTranslation = (id, t) => set('tr:' + id, t);
export const getOcr = async (id) => (await get('ocr:' + id)) || {};
export const setOcr = (id, o) => set('ocr:' + id, o);

const DEFAULTS = {
  theme: 'papel',
  fontSize: 19,
  lineHeight: 1.6,
  font: 'serif',
  justify: true,
  margin: 24,
  warm: 15,
  autoWarm: true,
  dim: 0,
  animate: true,
  flow: 'page', // 'page' (virar páginas) ou 'scroll' (rolagem contínua)
  transition: 'slide', // 'slide', 'fade' ou 'none'
  letterSpacing: 0, // 0, 1, 2
  ruler: false,
  tipsSeen: false,
  librarySort: 'recent',
  libraryShelf: 'todos',
  dailyGoal: 15, // minutos por dia (leitura + escuta); 0 = sem meta
  voiceEngine: 'system', // 'system' (voz do aparelho) ou 'natural' (Piper, offline)
  naturalVoice: 'cadu',
  yearGoal: 0, // livros por ano; 0 = sem meta
  rate: 1,
  voices: {},
  skipNotes: true,
  keepAwake: true,
  voiceHelpSeen: false,
};

export function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem('leitor.settings') || '{}');
    if ('googleKey' in saved) { // a opção paga foi removida: apaga a chave guardada no aparelho
      delete saved.googleKey;
      localStorage.setItem('leitor.settings', JSON.stringify(saved));
    }
    // configuração antiga: "animação ao virar página" desligada vira transição "nenhuma"
    if (saved.animate === false && !saved.transition) saved.transition = 'none';
    return { ...DEFAULTS, ...saved };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(s) {
  localStorage.setItem('leitor.settings', JSON.stringify(s));
}

export async function bookIdFor(file) {
  const head = new Uint8Array(await file.slice(0, 65536).arrayBuffer());
  let h = 2166136261;
  for (const b of head) { h ^= b; h = Math.imul(h, 16777619); }
  return 'b' + (h >>> 0).toString(36) + file.size.toString(36);
}
