// Significado de palavras pelo Wiktionary (gratuito, sem chave).
// Português: pt.wiktionary.org. Inglês: en.wiktionary.org.

const clean = (t) => t
  .replace(/<[^>]+>/g, '')
  .replace(/\{\{[^{}]*\}\}/g, (m) => {
    // {{link|pt|casa}} e parecidos viram a palavra; marcadores de contexto somem
    const parts = m.slice(2, -2).split('|');
    return /^(l|link|w|termo|lig)$/i.test(parts[0]) ? parts[parts.length - 1] : '';
  })
  .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1')
  .replace(/'{2,}/g, '')
  .replace(/&nbsp;/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

export function parsePtWikitext(wikitext) {
  // seção do português: ={{-pt-}}= até a próxima seção de idioma
  const start = wikitext.search(/^=\s*\{\{-pt-\}\}\s*=\s*$/m);
  if (start < 0) return [];
  const rest = wikitext.slice(start + 1);
  const next = rest.search(/^=\s*\{\{-[a-z]{2,3}-\}\}\s*=\s*$/m);
  const section = next < 0 ? rest : rest.slice(0, next);
  const out = [];
  let pos = '';
  for (const line of section.split('\n')) {
    const head = line.match(/^==+\s*(.+?)\s*==+\s*$/);
    if (head) {
      const tpl = head[1].match(/^\{\{\s*([^|}]+)/); // =={{Substantivo|pt}}==
      const name = (tpl && !/^-/.test(tpl[1]) ? tpl[1] : clean(head[1])).replace(/^-|-$/g, '').trim();
      if (name && !/pronúncia|etimologia|tradução|ver também|referências|sinônimos|antônimos|anagramas|expressões|fontes|divisão/i.test(name)) pos = name;
      continue;
    }
    const def = line.match(/^#\s+(.+)/); // "#:" e "#*" são exemplos e citações
    if (def) {
      const text = clean(def[1]);
      if (text) out.push({ pos, text });
    }
  }
  return out;
}

export function parseEnRest(json) {
  const out = [];
  for (const entry of json?.en || []) {
    for (const d of entry.definitions || []) {
      const text = clean(d.definition || '');
      if (text) out.push({ pos: entry.partOfSpeech || '', text });
    }
  }
  return out;
}

export async function lookup(word, lang) {
  const w = word.toLowerCase();
  if (lang === 'en') {
    const res = await fetch(`https://en.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(w)}`);
    if (!res.ok) return [];
    return parseEnRest(await res.json()).slice(0, 6);
  }
  const fetchPt = async (term) => {
    const res = await fetch(`https://pt.wiktionary.org/w/api.php?action=parse&page=${encodeURIComponent(term)}&prop=wikitext&format=json&formatversion=2&redirects=1&origin=*`);
    const data = await res.json();
    return data?.parse?.wikitext ? parsePtWikitext(data.parse.wikitext) : [];
  };
  let defs = await fetchPt(w);
  // "plural de casa", "feminino de bonito": busca também a palavra base
  const base = defs.map((d) => /^(plural|feminino|masculino|forma|flexão|conjugação|particípio|gerúndio|primeira|segunda|terceira)/i.test(d.text)
    && d.text.match(/(?: de| do verbo) (\S+?)[.;]?$/i)).find(Boolean);
  if (base) defs = defs.concat((await fetchPt(base[1])).map((d) => ({ ...d, base: base[1] })));
  return defs.slice(0, 8);
}

export const searchUrl = (word, lang) =>
  'https://www.google.com/search?q=' + encodeURIComponent(lang === 'en' ? `define ${word}` : `significado de ${word}`);
