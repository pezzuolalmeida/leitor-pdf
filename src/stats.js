// Sessões e estatísticas de leitura, guardadas só no aparelho.
// Conta separado o tempo lendo (tela aberta e alguma interação nos últimos 2 min)
// e o tempo ouvindo (narração tocando), por dia e por livro.
import { get, update } from 'idb-keyval';

const KEY = 'stats';
const pad = (n) => String(n).padStart(2, '0');
export const dayKey = (t = Date.now()) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const emptyDay = () => ({ read: 0, listen: 0, chars: 0, books: {} });

export async function loadStats() {
  return (await get(KEY)) || { days: {}, finished: {}, goalShown: '' };
}

async function addToDay(day, bookId, read, listen, chars) {
  await update(KEY, (s = { days: {}, finished: {}, goalShown: '' }) => {
    const d = (s.days[day] ||= emptyDay());
    d.read += read;
    d.listen += listen;
    d.chars += chars;
    d.books[bookId] = (d.books[bookId] || 0) + read + listen;
    return s;
  });
}

// Acompanha uma sessão no leitor. Retorna funções para avisar atividade e progresso.
export function startTracking(bookId, { isListening, goalMinutes, onGoal }) {
  const TICK = 5;
  let lastAct = Date.now(), read = 0, listen = 0, chars = 0, stopped = false;
  const flush = async () => {
    if (!read && !listen && !chars) return;
    const r = read, l = listen, c = chars;
    read = listen = chars = 0;
    await addToDay(dayKey(), bookId, r, l, c);
    // meta do dia: avisa uma vez por dia
    if (goalMinutes() > 0) {
      const s = await loadStats();
      const d = s.days[dayKey()];
      if (d && d.read + d.listen >= goalMinutes() * 60 && s.goalShown !== dayKey()) {
        await update(KEY, (x) => ({ ...x, goalShown: dayKey() }));
        onGoal?.();
      }
    }
  };
  const tick = setInterval(() => {
    if (stopped) return;
    if (isListening()) listen += TICK;
    else if (document.visibilityState === 'visible' && Date.now() - lastAct < 120000) read += TICK;
  }, TICK * 1000);
  const saver = setInterval(flush, 30000);
  const onHide = () => { if (document.visibilityState === 'hidden') flush(); };
  document.addEventListener('visibilitychange', onHide);
  return {
    activity() { lastAct = Date.now(); },
    // avanço no texto (em caracteres), para estimar o ritmo; pulos grandes (sumário, barra) não contam
    progress(delta) { if (delta > 0 && delta < 6000 && !isListening()) chars += delta; },
    async stop() {
      stopped = true;
      clearInterval(tick);
      clearInterval(saver);
      document.removeEventListener('visibilitychange', onHide);
      await flush();
    },
  };
}

export async function markFinished(bookId) {
  await update(KEY, (s = { days: {}, finished: {}, goalShown: '' }) => {
    s.finished ||= {};
    if (!s.finished[bookId]) s.finished[bookId] = Date.now();
    return s;
  });
}

export async function unmarkFinished(bookId) {
  await update(KEY, (s = { days: {}, finished: {}, goalShown: '' }) => { if (s.finished) delete s.finished[bookId]; return s; });
}

// Resumo para a tela de estatísticas e para a biblioteca
export async function summary({ goalMinutes = 15, books = [] } = {}) {
  const s = await loadStats();
  const today = s.days[dayKey()] || emptyDay();
  const total = (d) => (d ? d.read + d.listen : 0);
  // sequência: dias seguidos com pelo menos 1 minuto (hoje conta se já leu; senão começa de ontem)
  let streak = 0;
  const cur = new Date();
  if (total(s.days[dayKey(cur)]) < 60) cur.setDate(cur.getDate() - 1);
  while (total(s.days[dayKey(cur)]) >= 60) { streak++; cur.setDate(cur.getDate() - 1); }
  const last7 = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(); d.setDate(d.getDate() - i);
    const k = dayKey(d), v = s.days[k] || emptyDay();
    last7.push({ key: k, label: i === 0 ? 'Hoje' : d.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', ''), date: d.toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' }), read: v.read, listen: v.listen });
  }
  const year = String(new Date().getFullYear());
  let yearRead = 0, yearListen = 0, chars = 0, readSecs = 0;
  const monthBooks = {};
  const month = dayKey().slice(0, 7);
  for (const [k, v] of Object.entries(s.days)) {
    if (k.startsWith(year)) { yearRead += v.read; yearListen += v.listen; }
    if (v.chars && v.read) { chars += v.chars; readSecs += v.read; }
    if (k.startsWith(month)) for (const [b, t] of Object.entries(v.books || {})) monthBooks[b] = (monthBooks[b] || 0) + t;
  }
  const finishedYear = Object.entries(s.finished || {}).filter(([, t]) => new Date(t).getFullYear() === +year);
  const byId = Object.fromEntries(books.map((b) => [b.id, b]));
  return {
    today: { read: today.read, listen: today.listen, total: total(today) },
    goal: goalMinutes * 60,
    streak,
    last7,
    year: { read: yearRead, listen: yearListen, finished: finishedYear.length },
    // ritmo: ~1.800 caracteres por página de livro
    pagesPerHour: readSecs >= 600 ? Math.round((chars / 1800) / (readSecs / 3600)) : null,
    topBooks: Object.entries(monthBooks).filter(([id, t]) => byId[id] && t >= 60).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([id, t]) => ({ id, title: byId[id].title, secs: t })),
  };
}

// Backup: junta estatísticas de dois aparelhos sem contar em dobro (fica o maior valor de cada dia)
export async function mergeStats(other) {
  if (!other?.days) return;
  await update(KEY, (s = { days: {}, finished: {}, goalShown: '' }) => {
    for (const [k, v] of Object.entries(other.days)) {
      const d = (s.days[k] ||= emptyDay());
      d.read = Math.max(d.read, v.read || 0);
      d.listen = Math.max(d.listen, v.listen || 0);
      d.chars = Math.max(d.chars, v.chars || 0);
      for (const [b, t] of Object.entries(v.books || {})) d.books[b] = Math.max(d.books[b] || 0, t);
    }
    s.finished = { ...(other.finished || {}), ...(s.finished || {}) };
    return s;
  });
}

export const fmtMin = (secs) => {
  const m = Math.round(secs / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
};
