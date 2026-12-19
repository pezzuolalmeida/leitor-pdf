// Conferência da tradução e glossário, sem IA.
// A conferência compara o original com a tradução e aponta quando somem números,
// porcentagens ou negações ("not" que desaparece), erros que mudam o sentido.
// O glossário fixa termos do livro ("revenue" = "receita").

const fold = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// números como sequência de dígitos: "1,000.5" e "1.000,5" viram "10005"; anos e decimais iguais
function numbers(text) {
  const out = [];
  for (const m of text.matchAll(/\d+(?:[.,\u00A0 ]\d{3})*(?:[.,]\d+)?/g)) out.push(m[0].replace(/\D/g, ''));
  return out;
}

const NEG_EN = /\b(?:not|no|never|none|nobody|nothing|nowhere|neither|nor|without|cannot)\b|n['’]t\b/gi;
const NEG_PT = /(?:^|[^\p{L}])(?:não|nunca|nem|nenhum|nenhuma|nenhuns|nenhumas|ninguém|nada|sem|jamais|tampouco)(?=$|[^\p{L}])/giu;
const PCT_EN = /%|\bper ?cent\b|\bpercentage points?\b/gi;
const PCT_PT = /%|\bpor ?cento\b|\bpontos percentuais\b/gi;
const count = (re, t) => (t.match(re) || []).length;

export function checkTranslation(src, out, glossary = []) {
  const issues = [];
  if (!src || !out || src === out) return issues;
  // números
  const have = new Map();
  for (const n of numbers(out)) have.set(n, (have.get(n) || 0) + 1);
  const missing = [];
  for (const n of numbers(src)) {
    if (have.get(n)) have.set(n, have.get(n) - 1);
    else missing.push(n);
  }
  if (missing.length) {
    const shown = [...new Set(src.match(/\d+(?:[.,\u00A0 ]\d{3})*(?:[.,]\d+)?/g).filter((s) => missing.includes(s.replace(/\D/g, ''))))].slice(0, 3);
    issues.push({ kind: 'numero', text: shown.length > 1 ? `Os números ${shown.join(', ')} não aparecem na tradução` : `O número ${shown[0]} não aparece na tradução` });
  }
  // porcentagens
  if (count(PCT_EN, src) > count(PCT_PT, out)) issues.push({ kind: 'porcentagem', text: 'Uma porcentagem do original sumiu na tradução' });
  // negação
  const nEn = count(NEG_EN, src), nPt = count(NEG_PT, out);
  if (nEn > 0 && nPt === 0) issues.push({ kind: 'negacao', text: 'O original tem uma negação ("not", "never"…) que sumiu na tradução' });
  else if (nPt > 0 && nEn === 0) issues.push({ kind: 'negacao', text: 'A tradução tem um "não" que o original não tem' });
  // glossário
  for (const g of glossary) {
    if (termRe(g.src).test(src) && !fold(out).includes(fold(g.dst))) issues.push({ kind: 'glossario', text: `“${g.src}” deveria ser “${g.dst}” (glossário)` });
  }
  return issues;
}

const termRe = (term) => new RegExp(`(?<![\\p{L}\\p{N}])${esc(term.trim())}(?![\\p{L}\\p{N}])`, 'giu');

// Troca os termos do glossário no original pelo termo em português antes de traduzir:
// o tradutor costuma manter a palavra já em português e conjugar o resto da frase em volta dela.
export function applyGlossary(text, glossary = []) {
  let t = text;
  // termos mais longos primeiro ("market share" antes de "market")
  for (const g of [...glossary].sort((a, b) => b.src.length - a.src.length)) {
    t = t.replace(termRe(g.src), (m) => (m[0] === m[0].toUpperCase() && m[0] !== m[0].toLowerCase() ? g.dst[0].toUpperCase() + g.dst.slice(1) : g.dst));
  }
  return t;
}

export const usesTerm = (text, term) => termRe(term).test(text);
