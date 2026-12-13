// Tradução para português.
// 1) Tradutor embutido do Chrome: grátis, sem chave e roda no próprio aparelho.
//    Já funciona no computador; no Android chega com o Chrome 161.
// 2) Google Cloud Translation, com uma chave do próprio usuário (opcional).
//    A chave fica só neste aparelho.

export const TARGET = 'pt';

export function hasBuiltIn() {
  return typeof self !== 'undefined' && 'Translator' in self;
}

// Em alguns aparelhos o tradutor do Chrome trava (sem espaço, sem internet para baixar o modelo).
// Por isso tudo aqui tem limite de tempo: se não responder, o app segue sem ele.
const timeout = (ms, label) => new Promise((_, rej) => setTimeout(() => rej(new Error(label)), ms));

export async function builtInStatus(source) {
  if (!hasBuiltIn()) return 'unavailable';
  try {
    return await Promise.race([
      self.Translator.availability({ sourceLanguage: source, targetLanguage: TARGET }),
      timeout(3000, 'sem resposta'),
    ]);
  } catch {
    return 'unavailable';
  }
}

// Precisa ser chamado a partir de um toque do usuário quando o modelo ainda vai ser baixado.
export async function createEngine({ source, googleKey, onDownload }) {
  const st = await builtInStatus(source);
  let tr = null;
  if (st !== 'unavailable') {
    // baixar o modelo pode demorar: desiste se não começar em 10 s ou se parar por 30 s
    let lastProgress = Date.now(), started = false, t = null;
    const stalled = new Promise((_, rej) => {
      t = setInterval(() => {
        if (Date.now() - lastProgress > (started ? 30000 : 10000)) { clearInterval(t); rej(new Error('o tradutor do Chrome não respondeu')); }
      }, 500);
    });
    tr = await Promise.race([
      self.Translator.create({
        sourceLanguage: source,
        targetLanguage: TARGET,
        monitor(m) { m.addEventListener('downloadprogress', (e) => { started = true; lastProgress = Date.now(); onDownload?.(e.loaded); }); },
      }),
      stalled,
    ]).catch((err) => { if (!googleKey) throw err; return null; }).finally(() => clearInterval(t));
  }
  if (tr) {
    return {
      name: 'Tradutor do Chrome (no aparelho)',
      async translate(texts) {
        const out = [];
        for (const t of texts) out.push(await tr.translate(t));
        return out;
      },
      destroy: () => tr.destroy?.(),
    };
  }
  if (googleKey) {
    return {
      name: 'Google Tradutor (sua chave)',
      async translate(texts) {
        const res = await fetch(`https://translation.googleapis.com/language/translate/v2?key=${encodeURIComponent(googleKey)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ q: texts, source, target: TARGET, format: 'text' }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          const msg = data?.error?.message || `erro ${res.status}`;
          const err = new Error(msg);
          err.status = res.status;
          throw err;
        }
        return data.data.translations.map((t) => t.translatedText);
      },
      destroy() {},
    };
  }
  return null;
}

// Agrupa textos em lotes de até ~4500 caracteres (limite confortável por pedido).
export function batches(items, maxChars = 4500, maxItems = 100) {
  const out = [];
  let cur = [], size = 0;
  for (const it of items) {
    if (cur.length && (size + it.text.length > maxChars || cur.length >= maxItems)) { out.push(cur); cur = []; size = 0; }
    cur.push(it);
    size += it.text.length;
  }
  if (cur.length) out.push(cur);
  return out;
}
