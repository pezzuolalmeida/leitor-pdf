// Backup e restauração de tudo o que está no aparelho: livros, destaques, notas, progresso,
// traduções e textos reconhecidos (OCR). Um único arquivo .leitor, sem servidor e sem conta.
//
// Formato: "LEITOR-BACKUP 1\n" + tamanho do índice + "\n" + índice (JSON) + arquivos dos livros em sequência.
// Os arquivos entram por referência (Blob), sem serem copiados para a memória: funciona com bibliotecas grandes.
import {
  listBooks, getBookMeta, saveBookMeta, getFile, setFile, getModel, setModel, getPos, setPos,
  getHighlights, setHighlights, getTranslation, setTranslation, getOcr, setOcr, loadSettings, saveSettings,
} from './store.js';
import { loadStats, mergeStats } from './stats.js';

const MAGIC = 'LEITOR-BACKUP 1\n';
const LAST_KEY = 'leitor.lastBackup';

export const lastBackupAt = () => Number(localStorage.getItem(LAST_KEY)) || 0;

export async function createBackup({ withFiles = true } = {}) {
  const books = [];
  const parts = [];
  let offset = 0, highlights = 0, bytes = 0;
  for (const meta of await listBooks()) {
    const hl = await getHighlights(meta.id);
    highlights += Object.keys(hl).length;
    const model = await getModel(meta.id);
    const entry = {
      meta,
      pos: (await getPos(meta.id)) || null,
      hl,
      tr: await getTranslation(meta.id),
      ocr: await getOcr(meta.id),
      model: model?.ocr ? model : null, // o modelo comum é refeito a partir do arquivo; o do OCR, não
      file: null,
    };
    if (withFiles) {
      const blob = await getFile(meta.id);
      if (blob) {
        entry.file = { offset, size: blob.size, type: blob.type || '', name: blob.name || '' };
        parts.push(blob);
        offset += blob.size;
        bytes += blob.size;
      }
    }
    books.push(entry);
  }
  const index = new TextEncoder().encode(JSON.stringify({ app: 'Leitor', v: 1, createdAt: Date.now(), settings: loadSettings(), stats: await loadStats(), books }));
  const blob = new Blob([MAGIC, String(index.length) + '\n', index, ...parts], { type: 'application/octet-stream' });
  const date = new Date().toISOString().slice(0, 10);
  return { blob, name: `leitor-backup-${date}.leitor`, books: books.length, highlights, bytes: blob.size, fileBytes: bytes };
}

export function markBackupDone() {
  localStorage.setItem(LAST_KEY, String(Date.now()));
}

export async function readBackup(file) {
  const head = await file.slice(0, 64).text();
  if (!head.startsWith(MAGIC)) throw new Error('Este arquivo não é um backup do Leitor.');
  const nl = head.indexOf('\n', MAGIC.length);
  const len = Number(head.slice(MAGIC.length, nl));
  const start = new TextEncoder().encode(head.slice(0, nl + 1)).length;
  const index = JSON.parse(await file.slice(start, start + len).text());
  if (index.app !== 'Leitor') throw new Error('Este arquivo não é um backup do Leitor.');
  return { index, dataStart: start + len, file };
}

// Mescla com o que já existe: nada é apagado. Em caso de conflito, fica o mais recente.
export async function restoreBackup(file, onProgress) {
  const { index, dataStart } = await readBackup(file);
  const wasEmpty = (await listBooks()).length === 0;
  let added = 0, updated = 0, highlights = 0, skipped = 0;
  for (const [i, b] of index.books.entries()) {
    const id = b.meta.id;
    const local = await getBookMeta(id);
    const hasLocalFile = local && (await getFile(id));
    if (!hasLocalFile && !b.file) { skipped++; continue; } // sem o arquivo do livro não dá para ler

    if (!hasLocalFile && b.file) {
      const blob = file.slice(dataStart + b.file.offset, dataStart + b.file.offset + b.file.size, b.file.type);
      await setFile(id, b.file.name ? new File([blob], b.file.name, { type: b.file.type }) : blob);
    }

    // destaques: união; se o mesmo trecho existe dos dois lados, fica o que tem nota ou é mais recente
    const mine = await getHighlights(id);
    for (const [k, v] of Object.entries(b.hl || {})) {
      const cur = mine[k];
      if (!cur || (!cur.note && v.note) || (v.at || 0) > (cur.at || 0)) { mine[k] = v; highlights++; }
    }
    await setHighlights(id, mine);

    // traduções: completa o que falta
    const tr = await getTranslation(id);
    for (const [k, v] of Object.entries(b.tr || {})) if (tr[k] == null) tr[k] = v;
    if (Object.keys(tr).length) await setTranslation(id, tr);

    // OCR: fica a versão com mais páginas reconhecidas
    const ocr = await getOcr(id);
    if (Object.keys(b.ocr?.pages || {}).length > Object.keys(ocr.pages || {}).length) await setOcr(id, b.ocr);
    if (b.model && !(await getModel(id))) await setModel(id, b.model);

    // progresso: fica o de quem leu por último
    const newer = !local || (b.meta.openedAt || 0) > (local.openedAt || 0);
    if (newer && b.pos) await setPos(id, b.pos);
    await saveBookMeta(local
      ? { ...local, ...(newer ? { progress: b.meta.progress, openedAt: b.meta.openedAt, translated: b.meta.translated } : {}) }
      : b.meta);
    if (local) updated++; else added++;
    onProgress?.((i + 1) / index.books.length);
  }
  await mergeStats(index.stats);
  // celular novo (biblioteca vazia): traz também as preferências de leitura
  if (wasEmpty && index.settings) saveSettings({ ...loadSettings(), ...index.settings });
  return { added, updated, highlights, skipped, createdAt: index.createdAt };
}

// Lembrete gentil: só para quem tem algo a perder e está há mais de 14 dias sem backup
export async function backupReminderDue() {
  const snoozed = Number(localStorage.getItem('leitor.backupSnooze')) || 0;
  if (Date.now() < snoozed) return false;
  if (Date.now() - lastBackupAt() < 14 * 864e5) return false;
  for (const b of await listBooks()) {
    if ((b.progress || 0) > 0.05 || Object.keys(await getHighlights(b.id)).length) return true;
  }
  return false;
}
export const snoozeReminder = () => localStorage.setItem('leitor.backupSnooze', String(Date.now() + 7 * 864e5));
