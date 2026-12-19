import { h, icon, toast, sheet } from './ui.js';
import { loadSettings, saveSettings } from './store.js';
import { listBooks, saveBookMeta, setFile, removeBook, bookIdFor, getBookMeta } from './store.js';
import { loadPdf, renderThumb } from './extract.js';
import { isEpub, epubInfo } from './epub.js';
import { allMarkdown, download, share } from './export.js';
import { loadStats, dayKey, fmtMin } from './stats.js';
import { createBackup, restoreBackup, markBackupDone, lastBackupAt, backupReminderDue, snoozeReminder } from './backup.js';

export async function importFiles(files) {
  let lastId = null;
  for (const file of files) {
    const epub = isEpub(file);
    if (!epub && !/pdf$/i.test(file.type) && !/\.pdf$/i.test(file.name || '')) {
      toast(`“${file.name}” não é um PDF nem um EPUB.`);
      continue;
    }
    try {
      const id = await bookIdFor(file);
      if (await getBookMeta(id)) { lastId = id; continue; }
      if (epub) {
        const info = await epubInfo(file);
        const fileTitle = (file.name || 'Livro').replace(/\.epub$/i, '').replace(/[_]+/g, ' ').trim();
        await setFile(id, file);
        await saveBookMeta({ id, format: 'epub', title: info.title || fileTitle, author: info.author, pages: info.chapters, cover: info.cover, addedAt: Date.now(), progress: 0 });
        lastId = id;
        continue;
      }
      const pdf = await loadPdf(file);
      const info = await pdf.getMetadata().catch(() => ({}));
      const metaTitle = (info?.info?.Title || '').trim();
      const fileTitle = (file.name || 'Documento').replace(/\.pdf$/i, '').replace(/[_]+/g, ' ').trim();
      const title = metaTitle.length > 3 && !/^(untitled|microsoft word|documento?\d*)/i.test(metaTitle) ? metaTitle : fileTitle;
      const cover = await renderThumb(pdf).catch(() => null);
      await setFile(id, file);
      await saveBookMeta({ id, title, author: (info?.info?.Author || '').trim(), pages: pdf.numPages, cover, addedAt: Date.now(), progress: 0 });
      pdf.destroy();
      lastId = id;
    } catch (err) {
      console.error(err);
      toast(err.drm ? err.message : `Não consegui abrir “${file.name}”.`, err.drm ? 6000 : 2600);
    }
  }
  return lastId;
}

const SORTS = { recent: 'Recentes', title: 'Título', progress: 'Progresso' };
export const SHELVES = { lendo: 'Lendo', quero: 'Quero ler', pausado: 'Pausados', lido: 'Lidos' };
export const shelfOf = (b) => b.shelf || ((b.progress || 0) > 0.002 ? 'lendo' : 'quero');
const listsOf = (books) => [...new Set(books.flatMap((b) => b.lists || []))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
function inShelf(b, key) {
  if (key === 'todos') return true;
  if (key.startsWith('lista:')) return (b.lists || []).includes(key.slice(6));
  return shelfOf(b) === key;
}
function sortBooks(books, how) {
  const by = {
    recent: (a, b) => (b.openedAt || b.addedAt || 0) - (a.openedAt || a.addedAt || 0),
    title: (a, b) => a.title.localeCompare(b.title, 'pt-BR'),
    progress: (a, b) => (b.progress || 0) - (a.progress || 0),
  }[how] || (() => 0);
  return [...books].sort(by);
}

export async function renderLibrary(root) {
  const S = loadSettings();
  const all = sortBooks(await listBooks(), S.librarySort);
  const lists = listsOf(all);
  // estante escolhida que deixou de existir (lista apagada) volta para "Todos"
  let shelf = S.libraryShelf || 'todos';
  if (shelf.startsWith('lista:') && !lists.includes(shelf.slice(6))) shelf = 'todos';
  const books = all.filter((b) => inShelf(b, shelf));
  const stats = await loadStats();
  const streakText = (() => { let n = 0; const d = new Date(); const tot = (k) => (stats.days?.[k]?.read || 0) + (stats.days?.[k]?.listen || 0);
    if (tot(dayKey(d)) < 60) d.setDate(d.getDate() - 1);
    while (tot(dayKey(d)) >= 60) { n++; d.setDate(d.getDate() - 1); }
    return n > 1 ? `${n} dias seguidos` : 'Leitura de hoje'; })();
  const todayMin = Math.round(((stats.days?.[dayKey()]?.read || 0) + (stats.days?.[dayKey()]?.listen || 0)) / 60);
  // "Continuar lendo": o livro aberto mais recentemente que ainda não terminou
  const current = shelf !== 'todos' && shelf !== 'lendo' ? null : [...all].filter((b) => shelfOf(b) !== 'lido' && shelfOf(b) !== 'pausado').filter((b) => (b.progress || 0) > 0.002 && (b.progress || 0) < 0.995).sort((a, b) => (b.openedAt || 0) - (a.openedAt || 0))[0];
  const input = h('input', { type: 'file', accept: 'application/pdf,.pdf,application/epub+zip,.epub', multiple: true, hidden: true,
    onChange: async () => {
      const files = [...input.files];
      if (!files.length) return;
      addBtn.disabled = true;
      addBtn.lastChild.textContent = 'Adicionando…';
      const id = await importFiles(files);
      if (id && files.length === 1) location.hash = '#/ler/' + id;
      else renderLibrary(root);
    } });
  const addBtn = h('button', { class: 'btn primary', onClick: () => input.click() },
    h('span', { html: icon.plus }), h('span', {}, 'Adicionar'));

  const reminder = h('div', { class: 'reminder', hidden: true },
    h('div', {}, h('b', {}, 'Faça um backup'), h('div', { class: 'muted' }, 'Seus livros e destaques ficam só neste celular.')),
    h('button', { class: 'btn', onClick: () => openBackup() }, 'Fazer agora'),
    h('button', { class: 'icon-btn', 'aria-label': 'Lembrar depois', html: icon.close, onClick: () => { snoozeReminder(); reminder.hidden = true; } }));
  const hero = current ? h('section', { class: 'hero', 'aria-label': 'Continuar lendo' },
    current.cover ? h('img', { class: 'hero-cover', src: current.cover, alt: '' }) : h('div', { class: 'hero-cover cover-empty', html: icon.book }),
    h('div', { class: 'hero-info' },
      h('div', { class: 'eyebrow' }, 'Continuar lendo'),
      h('div', { class: 'hero-title' }, current.title),
      current.author ? h('div', { class: 'book-sub' }, current.author) : null,
      h('div', { class: 'hero-progress' }, h('div', { class: 'bar-track' }, h('div', { class: 'bar-fill', style: { width: Math.round(current.progress * 100) + '%' } })), h('span', {}, `${Math.round(current.progress * 100)}%`)),
      h('div', { class: 'hero-actions' },
        h('a', { class: 'btn primary', href: '#/ler/' + current.id }, 'Continuar'),
        h('a', { class: 'btn', href: '#/ler/' + current.id + '?ouvir', 'aria-label': 'Ouvir a partir de onde parou' }, h('span', { html: icon.headphones }), 'Ouvir')))) : null;
  const count = (k) => all.filter((b) => inShelf(b, k)).length;
  const chip = (k, label) => h('button', { class: 'chip' + (shelf === k ? ' on' : ''), 'aria-pressed': shelf === k ? 'true' : 'false',
    onClick: () => { S.libraryShelf = k; saveSettings(S); renderLibrary(root); } }, label, h('span', { class: 'chip-n' }, String(count(k))));
  const chips = all.length ? h('div', { class: 'chips', role: 'group', 'aria-label': 'Estantes' },
    chip('todos', 'Todos'),
    ...Object.entries(SHELVES).filter(([k]) => k === 'lendo' || k === 'quero' || count(k)).map(([k, label]) => chip(k, label)),
    ...lists.map((l) => chip('lista:' + l, l))) : null;
  const goalChip = all.length ? h('a', { class: 'goal-chip' + (S.dailyGoal && todayMin >= S.dailyGoal ? ' done' : ''), href: '#/estatisticas',
    'aria-label': S.dailyGoal ? `Hoje: ${todayMin} de ${S.dailyGoal} minutos. Ver estatísticas` : `Hoje: ${todayMin} minutos. Ver estatísticas` },
    S.dailyGoal ? h('span', { class: 'ring', style: { '--p': Math.min(1, todayMin / S.dailyGoal) } }) : null,
    h('span', {}, S.dailyGoal ? `${todayMin}/${S.dailyGoal} min` : `${fmtMin(todayMin * 60)} hoje`)) : null;
  const sortSeg = books.length > 1 ? h('div', { class: 'seg small', role: 'group', 'aria-label': 'Ordenar' }, Object.entries(SORTS).map(([k, label]) =>
    h('button', { class: S.librarySort === k ? 'on' : '', 'aria-pressed': S.librarySort === k ? 'true' : 'false', onClick: () => { S.librarySort = k; saveSettings(S); renderLibrary(root); } }, label))) : null;
  const list = books.length
    ? h('ul', { class: 'books' }, books.map((b) =>
        h('li', { class: 'book' },
          h('a', { class: 'book-link', href: '#/ler/' + b.id },
            b.cover ? h('img', { class: 'cover', src: b.cover, alt: '' }) : h('div', { class: 'cover cover-empty', html: icon.file }),
            h('div', { class: 'book-info' },
              h('div', { class: 'book-title' }, b.title),
              h('div', { class: 'book-sub' }, [b.author, b.format === 'epub' ? `EPUB · ${b.pages} cap.` : `${b.pages} págs.`].filter(Boolean).join(' · ')),
              h('div', { class: 'bar-track' }, h('div', { class: 'bar-fill', style: { width: Math.round((b.progress || 0) * 100) + '%' } })),
              h('div', { class: 'book-sub' }, shelfOf(b) === 'lido' ? 'Concluído' + (b.finishedAt ? ' em ' + new Date(b.finishedAt).toLocaleDateString('pt-BR') : '')
                : shelfOf(b) === 'pausado' ? `Pausado · ${Math.round((b.progress || 0) * 100)}%` : b.progress ? `${Math.round(b.progress * 100)}% lido` : 'Não iniciado'))),
          h('button', { class: 'icon-btn', 'aria-label': `Opções de ${b.title}`, html: icon.more, onClick: () => bookMenu(b, root) }))))
    : all.length ? h('p', { class: 'empty-shelf muted' }, 'Nenhum livro nesta estante ainda. Toque em ⋮ ao lado de um livro para escolher a estante.')
    : h('div', { class: 'empty' },
        h('h2', { class: 'empty-title' }, 'Boas-vindas ao Leitor'),
        h('p', {}, 'Seus PDFs e EPUBs, confortáveis de ler e de ouvir. Tudo fica neste celular, de graça.'),
        h('ul', { class: 'features' },
          h('li', {}, h('span', { html: icon.book }), h('span', {}, h('b', {}, 'Modo livro: '), 'o PDF vira texto ajustável, com temas e luz quente.')),
          h('li', {}, h('span', { html: icon.headphones }), h('span', {}, h('b', {}, 'Ouvir: '), 'o app lê em voz alta e vira as páginas sozinho.')),
          h('li', {}, h('span', { html: icon.translate }), h('span', {}, h('b', {}, 'Traduzir: '), 'livros em inglês em português, sem internet.')),
          h('li', {}, h('span', { html: icon.mark }), h('span', {}, h('b', {}, 'Destacar: '), 'marque trechos com cores e exporte suas notas.'))),
        h('button', { class: 'btn primary big', onClick: () => input.click() }, h('span', { html: icon.plus }), 'Adicionar meu primeiro livro'),
        h('p', { class: 'muted' }, 'Dica: com o app instalado, você também pode tocar em Compartilhar no WhatsApp ou no Drive e escolher “Leitor”.'));

  root.replaceChildren(
    h('div', { class: 'library' },
      h('header', { class: 'lib-head' }, h('h1', {}, 'Biblioteca'),
        h('div', { class: 'lib-actions' },
          h('button', { class: 'icon-btn', 'aria-label': 'Mais opções da biblioteca', html: icon.more, onClick: () => libraryMenu(root, all.length) }),
          addBtn),
        input),
      goalChip ? h('div', { class: 'lib-sub' }, goalChip, h('span', { class: 'muted' }, S.dailyGoal && todayMin >= S.dailyGoal ? 'Meta de hoje cumprida' : streakText)) : null,
      reminder,
      hero,
      chips,
      books.length ? h('div', { class: 'list-head' }, h('h2', {}, `${shelf === 'todos' ? 'Todos os livros' : shelf.startsWith('lista:') ? shelf.slice(6) : SHELVES[shelf]} · ${books.length}`), sortSeg) : null,
      list,
      all.length ? h('p', { class: 'privacy' }, 'Seus livros ficam só neste aparelho. Faça backup de vez em quando: ⋮ › Fazer backup.') : null));
  if (await backupReminderDue()) {
    reminder.hidden = false;
  }
}

function libraryMenu(root, count) {
  const item = (label, ic, fn) => h('button', { class: 'menu-item', onClick: () => { close(); fn(); } }, h('span', { html: ic }), label);
  const last = lastBackupAt();
  const close = sheet('Biblioteca', h('div', { class: 'menu' },
    item('Estatísticas e metas', icon.chart, () => { location.hash = '#/estatisticas'; }),
    count ? item('Exportar destaques e notas', icon.share, exportAll) : null,
    count ? item('Fazer backup', icon.save, () => openBackup()) : null,
    item('Restaurar backup', icon.restore, () => pickRestore(root)),
    h('p', { class: 'muted pad' }, last ? `Último backup: ${new Date(last).toLocaleDateString('pt-BR')}.` : 'Você ainda não fez nenhum backup.')));
}

const fmtSize = (n) => (n > 1e6 ? `${(n / 1e6).toFixed(n > 1e8 ? 0 : 1).replace('.', ',')} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);

async function openBackup() {
  let withFiles = true;
  const info = h('p', { class: 'muted' }, 'Calculando…');
  const refresh = async () => {
    const b = await createBackup({ withFiles });
    info.textContent = `${b.books} livro(s), ${b.highlights} destaque(s) · arquivo de ${fmtSize(b.bytes)}.`;
  };
  const save = h('button', { class: 'btn primary', onClick: async () => {
    save.disabled = true;
    const b = await createBackup({ withFiles });
    const file = new File([b.blob], b.name, { type: 'application/octet-stream' });
    let shared = false;
    try {
      if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: 'Backup do Leitor' }); shared = true; }
    } catch (err) { if (err?.name === 'AbortError') { save.disabled = false; return; } }
    if (!shared) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(b.blob);
      a.download = b.name;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    }
    markBackupDone();
    close();
    toast(shared ? 'Backup enviado' : `Backup salvo em Downloads (${b.name})`, 4500);
  } }, 'Salvar backup');
  const close = sheet('Fazer backup', h('div', { class: 'settings help' },
    h('p', {}, 'Guarda num único arquivo os seus livros, destaques, notas, progresso, traduções e textos reconhecidos. Use para trocar de celular ou não perder nada se o app for apagado.'),
    h('label', { class: 'toggle' },
      h('span', {}, h('span', { class: 'tl' }, 'Incluir os arquivos dos livros'), h('span', { class: 'muted' }, 'Arquivo maior, mas restaura tudo em outro celular')),
      h('input', { type: 'checkbox', checked: true, onChange: (e) => { withFiles = e.target.checked; refresh(); } })),
    info,
    save,
    h('p', { class: 'muted' }, 'Para guardar no Google Drive: depois de salvo, abra o app Arquivos › Downloads, toque no arquivo .leitor e compartilhe com o Drive.')));
  refresh();
}

function pickRestore(root) {
  const input = h('input', { type: 'file', accept: '.leitor,application/octet-stream', hidden: true });
  input.addEventListener('change', async () => {
    const file = input.files[0];
    if (!file) return;
    const label = h('p', { class: 'muted' }, 'Lendo o backup…');
    const close = sheet('Restaurar backup', h('div', { class: 'settings' }, label));
    try {
      const r = await restoreBackup(file, (p) => { label.textContent = `Restaurando… ${Math.round(p * 100)}%`; });
      close();
      const parts = [];
      if (r.added) parts.push(`${r.added} livro(s) novo(s)`);
      if (r.updated) parts.push(`${r.updated} atualizado(s)`);
      if (r.highlights) parts.push(`${r.highlights} destaque(s)`);
      toast(parts.length ? `Restaurado: ${parts.join(', ')}.` : 'Nada novo nesse backup: tudo já estava aqui.', 5000);
      if (r.skipped) setTimeout(() => toast(`${r.skipped} livro(s) ficaram de fora porque o backup não tinha o arquivo deles.`, 6000), 5200);
      renderLibrary(root);
    } catch (err) {
      console.error(err);
      label.textContent = err.message || 'Não consegui ler esse arquivo.';
    }
  });
  document.body.append(input);
  input.click();
  setTimeout(() => input.remove(), 60000);
}

async function bookMenu(b, root) {
  let changed = false;
  const current = shelfOf(b);
  const shelfSeg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Estante' }, Object.entries(SHELVES).map(([k, label]) =>
    h('button', { class: current === k ? 'on' : '', 'aria-pressed': current === k ? 'true' : 'false', onClick: async (e) => {
      for (const x of shelfSeg.children) { x.classList.remove('on'); x.setAttribute('aria-pressed', 'false'); }
      e.currentTarget.classList.add('on'); e.currentTarget.setAttribute('aria-pressed', 'true');
      const upd = { id: b.id, shelf: k };
      if (k === 'lido' && !b.finishedAt) { upd.finishedAt = Date.now(); const { markFinished } = await import('./stats.js'); markFinished(b.id); }
      if (k !== 'lido' && b.finishedAt) { upd.finishedAt = null; const { unmarkFinished } = await import('./stats.js'); unmarkFinished(b.id); }
      Object.assign(b, upd);
      await saveBookMeta(upd);
      changed = true;
    } }, label)));
  const mine = new Set(b.lists || []);
  const allLists = listsOf(await listBooks());
  const listBox = h('div', { class: 'list-checks' });
  const saveLists = async () => { b.lists = [...mine]; await saveBookMeta({ id: b.id, lists: b.lists }); changed = true; };
  const drawLists = () => listBox.replaceChildren(...[...new Set([...allLists, ...mine])].sort((a, c) => a.localeCompare(c, 'pt-BR')).map((l) =>
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: mine.has(l), onChange: (e) => { e.target.checked ? mine.add(l) : mine.delete(l); saveLists(); } }), h('span', {}, l))));
  drawLists();
  const newList = h('input', { class: 'text-input', type: 'text', maxlength: 30, placeholder: 'Nova lista (ex.: Trabalho, Faculdade)', 'aria-label': 'Nome da nova lista',
    onKeydown: (e) => { if (e.key === 'Enter') addList(); } });
  const addList = () => {
    const name = newList.value.trim().replace(/\s+/g, ' ');
    if (!name) return;
    mine.add(name); newList.value = ''; drawLists(); saveLists();
  };
  const close = sheet(b.title, h('div', { class: 'menu' },
    h('a', { class: 'menu-item', href: '#/ler/' + b.id, onClick: () => close() }, h('span', { html: icon.book }), 'Abrir'),
    h('div', { class: 'menu-section' }, h('div', { class: 'set-h' }, 'Estante'), shelfSeg),
    h('div', { class: 'menu-section' }, h('div', { class: 'set-h' }, 'Listas'), listBox,
      h('div', { class: 'row-input' }, newList, h('button', { class: 'btn', onClick: addList }, 'Adicionar'))),
    h('button', { class: 'menu-item danger', onClick: async (e) => {
      const btn = e.currentTarget;
      // confirmação dentro do próprio painel: segundo toque apaga
      if (!btn.dataset.armed) {
        btn.dataset.armed = '1';
        btn.lastChild.textContent = 'Toque de novo para remover (apaga também destaques e progresso)';
        return;
      }
      await removeBook(b.id);
      changed = false;
      close();
      toast('Livro removido');
      renderLibrary(root);
    } }, h('span', { html: icon.trash }), h('span', {}, 'Remover da biblioteca'))), { onClose: () => { if (changed && location.hash.replace(/^#\/?$/, '') === '') renderLibrary(root); } });
}

async function exportAll() {
  const { md, count, books } = await allMarkdown();
  if (!count) {
    sheet('Exportar destaques', h('p', { class: 'muted pad' }, 'Ainda não há destaques. Dentro de um livro, toque e segure uma frase para destacar.'));
    return;
  }
  const close = sheet('Exportar destaques', h('div', { class: 'settings' },
    h('p', {}, `${count} destaque(s) e notas de ${books} livro(s), organizados por capítulo.`),
    h('div', { class: 'export-row' },
      h('button', { class: 'btn primary', onClick: async () => { if (!(await share(md, 'todos os livros'))) { download(md, 'todos os livros'); toast('Arquivo salvo em Downloads'); } close(); } }, h('span', { html: icon.share }), 'Compartilhar'),
      h('button', { class: 'btn', onClick: () => { download(md, 'todos os livros'); toast('Arquivo salvo em Downloads'); close(); } }, 'Baixar .md'),
      h('button', { class: 'btn', onClick: async () => { await navigator.clipboard?.writeText(md).catch(() => {}); toast('Destaques copiados'); close(); } }, 'Copiar')),
    h('p', { class: 'muted' }, 'O arquivo .md abre no Notion, Obsidian, Google Docs e e-mail. “Compartilhar” mostra os apps do celular.')));
}
