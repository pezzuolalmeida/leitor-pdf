// Exportação de destaques e notas (Markdown: funciona no Notion, Obsidian, Google Docs, e-mail…).
import { listBooks, getHighlights, getModel } from './store.js';

function chapterOf(blocks, b) {
  for (let i = Math.min(b, blocks.length - 1); i >= 0; i--) if (blocks[i]?.t === 'h') return blocks[i].text;
  return '';
}

export function bookMarkdown(meta, hl, blocks = []) {
  const items = Object.values(hl).sort((a, b) => a.b - b.b || a.s - b.s);
  if (!items.length) return '';
  let md = `# ${meta.title}\n`;
  if (meta.author) md += `*${meta.author}*\n`;
  let chapter = null;
  for (const i of items) {
    const ch = chapterOf(blocks, i.b);
    if (ch && ch !== chapter) { md += `\n## ${ch}\n`; chapter = ch; }
    md += `\n> ${i.text}\n`;
    if (i.note) md += `\n${i.note}\n`;
    const page = blocks[i.b]?.page;
    md += `\n— ${page ? `${meta.format === 'epub' ? 'cap.' : 'pág.'} ${page}` : ''}${i.at ? `${page ? ', ' : ''}${new Date(i.at).toLocaleDateString('pt-BR')}` : ''}${i.color && i.color !== 'amarelo' ? ` · ${i.color}` : ''}\n`;
  }
  return md;
}

export async function allMarkdown() {
  const parts = [];
  let count = 0;
  for (const meta of await listBooks()) {
    const hl = await getHighlights(meta.id);
    const n = Object.keys(hl).length;
    if (!n) continue;
    count += n;
    const model = await getModel(meta.id);
    parts.push(bookMarkdown(meta, hl, model?.blocks || []));
  }
  return { md: parts.join('\n---\n\n'), count, books: parts.length };
}

const slug = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 60) || 'destaques';

export function download(md, title) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([md], { type: 'text/markdown;charset=utf-8' }));
  a.download = `destaques-${slug(title)}.md`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// Abre o "Compartilhar" do Android (Notion, Keep, Drive, WhatsApp, e-mail…).
export async function share(md, title) {
  const file = new File([md], `destaques-${slug(title)}.md`, { type: 'text/markdown' });
  try {
    if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: `Destaques: ${title}` }); return true; }
    if (navigator.share) { await navigator.share({ title: `Destaques: ${title}`, text: md }); return true; }
  } catch (err) {
    if (err?.name === 'AbortError') return true; // a pessoa fechou o compartilhar
  }
  return false;
}
