// Tela de estatísticas e metas
import { h, icon, applyTheme } from './ui.js';
import { listBooks, loadSettings, saveSettings } from './store.js';
import { summary, fmtMin } from './stats.js';

export async function renderStats(root) {
  const S = loadSettings();
  applyTheme(S.theme);
  const sum = await summary({ goalMinutes: S.dailyGoal, books: await listBooks() });
  const pct = sum.goal ? Math.min(1, sum.today.total / sum.goal) : 0;
  const rerender = () => renderStats(root);
  const setGoal = (k, v) => { S[k] = v; saveSettings(S); rerender(); };

  root.replaceChildren(h('div', { class: 'stats-page' },
    h('header', { class: 'lib-head' },
      h('a', { class: 'icon-btn', href: '#/', 'aria-label': 'Voltar à biblioteca', html: icon.back }),
      h('h1', {}, 'Estatísticas')),

    h('section', { class: 'card today' },
      h('div', { class: 'eyebrow' }, 'Hoje'),
      h('div', { class: 'hero-number' }, fmtMin(sum.today.total)),
      sum.goal
        ? h('div', { class: 'goal' },
            h('div', { class: 'bar-track' }, h('div', { class: 'bar-fill', style: { width: pct * 100 + '%' } })),
            h('span', { class: 'muted' }, pct >= 1 ? `Meta de ${S.dailyGoal} min cumprida` : `Meta: ${S.dailyGoal} min · faltam ${fmtMin(sum.goal - sum.today.total)}`))
        : null,
      h('div', { class: 'split' },
        h('span', {}, h('i', { class: 'sw s-read' }), `Lido ${fmtMin(sum.today.read)}`),
        h('span', {}, h('i', { class: 'sw s-listen' }), `Ouvido ${fmtMin(sum.today.listen)}`))),

    h('div', { class: 'tiles' },
      tile(String(sum.streak), sum.streak === 1 ? 'dia seguido' : 'dias seguidos'),
      tile(S.yearGoal ? `${sum.year.finished}/${S.yearGoal}` : String(sum.year.finished), `livro${sum.year.finished === 1 ? '' : 's'} lido${sum.year.finished === 1 ? '' : 's'} em ${new Date().getFullYear()}`),
      tile(fmtMin(sum.year.read + sum.year.listen), 'no ano, lendo e ouvindo'),
      tile(sum.pagesPerHour ? String(sum.pagesPerHour) : '—', sum.pagesPerHour ? 'páginas por hora' : 'ritmo: leia 10 min para calcular')),

    h('section', { class: 'card' },
      h('h2', { class: 'card-h' }, 'Últimos 7 dias'),
      weekChart(sum.last7, sum.goal)),

    sum.topBooks.length ? h('section', { class: 'card' },
      h('h2', { class: 'card-h' }, 'Mais lidos neste mês'),
      h('ol', { class: 'top-books' }, sum.topBooks.map((b) => h('li', {}, h('a', { href: '#/ler/' + b.id }, b.title), h('span', { class: 'muted' }, fmtMin(b.secs)))))) : null,

    h('section', { class: 'card settings' },
      h('h2', { class: 'card-h' }, 'Metas'),
      h('div', { class: 'row' }, h('span', {}, 'Meta diária'),
        h('div', { class: 'seg' }, [[0, 'Sem'], [10, '10'], [15, '15'], [30, '30'], [60, '60 min']].map(([v, l]) =>
          h('button', { class: S.dailyGoal === v ? 'on' : '', 'aria-pressed': String(S.dailyGoal === v), onClick: () => setGoal('dailyGoal', v) }, l)))),
      h('div', { class: 'row' }, h('span', {}, 'Livros no ano'),
        h('span', { class: 'stepper' },
          h('button', { 'aria-label': 'Diminuir meta anual', onClick: () => setGoal('yearGoal', Math.max(0, S.yearGoal - 1)) }, '−'),
          h('b', {}, S.yearGoal ? String(S.yearGoal) : 'Sem'),
          h('button', { 'aria-label': 'Aumentar meta anual', onClick: () => setGoal('yearGoal', S.yearGoal + 1) }, '+'))),
      h('p', { class: 'muted' }, 'O tempo conta enquanto você lê (com a tela aberta) ou ouve. Tudo fica só neste celular.'))));
}

const tile = (big, label) => h('div', { class: 'tile' }, h('div', { class: 'tile-big' }, big), h('div', { class: 'muted' }, label));

// Barras empilhadas (lido embaixo, ouvido em cima), linha da meta, toque/hover para detalhes, e tabela.
function weekChart(days, goal) {
  const max = Math.max(goal || 0, ...days.map((d) => d.read + d.listen), 600) * 1.15;
  const tip = h('div', { class: 'chart-tip', hidden: true, role: 'status' });
  const show = (d, el) => {
    tip.hidden = false;
    tip.replaceChildren(h('b', {}, `${d.label === 'Hoje' ? 'Hoje' : d.label}, ${d.date}`), h('span', {}, h('i', { class: 'sw s-read' }), `Lido ${fmtMin(d.read)}`), h('span', {}, h('i', { class: 'sw s-listen' }), `Ouvido ${fmtMin(d.listen)}`));
    const r = el.getBoundingClientRect(), pr = plot.getBoundingClientRect();
    tip.style.left = Math.min(pr.width - 150, Math.max(0, r.left - pr.left + r.width / 2 - 75)) + 'px';
  };
  const plot = h('div', { class: 'chart-plot' },
    goal ? h('div', { class: 'goal-line', style: { bottom: (goal / max) * 100 + '%' } }, h('span', {}, 'meta')) : null,
    days.map((d) => {
      const t = d.read + d.listen;
      const col = h('button', { class: 'bar-col' + (d.label === 'Hoje' ? ' today' : ''), 'aria-label': `${d.label}: ${fmtMin(d.read)} lidos, ${fmtMin(d.listen)} ouvidos`,
        onClick: (e) => show(d, e.currentTarget), onPointerenter: (e) => { if (e.pointerType === 'mouse') show(d, e.currentTarget); }, onFocus: (e) => show(d, e.currentTarget) },
        h('div', { class: 'stack', style: { height: (t / max) * 100 + '%' } },
          d.read ? h('div', { class: 'bseg s-read', style: { flex: String(d.read) } }) : null,
          d.listen ? h('div', { class: 'bseg s-listen', style: { flex: String(d.listen) } }) : null),
        d.label === 'Hoje' && t >= 60 ? h('span', { class: 'bar-val' }, String(Math.round(t / 60))) : null);
      return col;
    }),
    tip);
  plot.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') tip.hidden = true; });
  const table = h('table', { class: 'chart-table', hidden: true },
    h('thead', {}, h('tr', {}, h('th', {}, 'Dia'), h('th', {}, 'Lido'), h('th', {}, 'Ouvido'))),
    h('tbody', {}, days.map((d) => h('tr', {}, h('td', {}, `${d.label} ${d.date}`), h('td', {}, fmtMin(d.read)), h('td', {}, fmtMin(d.listen))))));
  const toggle = h('button', { class: 'chip', onClick: () => { table.hidden = !table.hidden; toggle.textContent = table.hidden ? 'Ver em tabela' : 'Ocultar tabela'; } }, 'Ver em tabela');
  return h('div', { class: 'chart' },
    h('div', { class: 'legend' }, h('span', {}, h('i', { class: 'sw s-read' }), 'Lido'), h('span', {}, h('i', { class: 'sw s-listen' }), 'Ouvido'), toggle),
    plot,
    h('div', { class: 'chart-axis' }, days.map((d) => h('span', { class: d.label === 'Hoje' ? 'today' : '' }, d.label))),
    table);
}
