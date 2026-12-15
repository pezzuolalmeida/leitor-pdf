import { h, icon, toast, sheet } from './ui.js';
import { listBooks, saveBookMeta, setFile, removeBook, bookIdFor, getBookMeta } from './store.js';
import { loadPdf, renderThumb } from './extract.js';
import { allMarkdown, download, share } from './export.js';

export async function importFiles(files) {
  let lastId = null;
  for (const file of files) {
    if (!/pdf$/i.test(file.type) && !/\.pdf$/i.test(file.name || '')) {
      toast(`“${file.name}” não é um PDF.`);
      continue;
    }
    try {
      const id = await bookIdFor(file);
      if (await getBookMeta(id)) { lastId = id; continue; }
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
      toast(`Não consegui abrir “${file.name}”.`);
    }
  }
  return lastId;
}

export async function renderLibrary(root) {
  const books = await listBooks();
  const input = h('input', { type: 'file', accept: 'application/pdf,.pdf', multiple: true, hidden: true,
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
    h('span', { html: icon.plus }), h('span', {}, 'Adicionar PDF'));

  const list = books.length
    ? h('ul', { class: 'books' }, books.map((b) =>
        h('li', { class: 'book' },
          h('a', { class: 'book-link', href: '#/ler/' + b.id },
            b.cover ? h('img', { class: 'cover', src: b.cover, alt: '' }) : h('div', { class: 'cover cover-empty', html: icon.file }),
            h('div', { class: 'book-info' },
              h('div', { class: 'book-title' }, b.title),
              h('div', { class: 'book-sub' }, [b.author, `${b.pages} págs.`].filter(Boolean).join(' · ')),
              h('div', { class: 'bar-track' }, h('div', { class: 'bar-fill', style: { width: Math.round((b.progress || 0) * 100) + '%' } })),
              h('div', { class: 'book-sub' }, b.progress ? `${Math.round(b.progress * 100)}% lido` : 'Não iniciado'))),
          h('button', { class: 'icon-btn', 'aria-label': `Opções de ${b.title}`, html: icon.more, onClick: () => bookMenu(b, root) }))))
    : h('div', { class: 'empty' },
        h('p', { class: 'empty-title' }, 'Sua biblioteca está vazia'),
        h('p', {}, 'Toque em “Adicionar PDF” para escolher um arquivo do celular.'),
        h('p', {}, 'Com o app instalado, você também pode tocar em Compartilhar no WhatsApp ou no Drive e escolher “Leitor”.'));

  root.replaceChildren(
    h('div', { class: 'library' },
      h('header', { class: 'lib-head' }, h('h1', {}, 'Biblioteca'),
        h('div', { class: 'lib-actions' },
          books.length ? h('button', { class: 'icon-btn', 'aria-label': 'Exportar destaques e notas', html: icon.share, onClick: () => exportAll() }) : null,
          addBtn),
        input),
      list,
      h('p', { class: 'privacy' }, 'Seus PDFs ficam só neste aparelho.')));
}

function bookMenu(b, root) {
  const close = sheet(b.title, h('div', { class: 'menu' },
    h('a', { class: 'menu-item', href: '#/ler/' + b.id, onClick: () => close() }, h('span', { html: icon.book }), 'Abrir'),
    h('button', { class: 'menu-item danger', onClick: async (e) => {
      const btn = e.currentTarget;
      // confirmação dentro do próprio painel: segundo toque apaga
      if (!btn.dataset.armed) {
        btn.dataset.armed = '1';
        btn.lastChild.textContent = 'Toque de novo para remover (apaga também destaques e progresso)';
        return;
      }
      await removeBook(b.id);
      close();
      toast('Livro removido');
      renderLibrary(root);
    } }, h('span', { html: icon.trash }), h('span', {}, 'Remover da biblioteca'))));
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
