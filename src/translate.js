// Tradução para português, sempre de graça e no próprio aparelho.
// 1) Tradutor offline da Mozilla (o mesmo do Firefox; projeto Bergamot, licença MPL-2.0).
//    Funciona em qualquer navegador moderno. Baixa ~15 MB na primeira vez e depois roda sem internet.
// 2) Reserva: tradutor embutido do Chrome, quando existir no aparelho.
// Nenhum serviço pago, nenhuma chave, nenhum texto enviado para fora.

export const TARGET = 'pt';
const MT = (p) => new URL('./mt/' + p, document.baseURI).href;
const MT_CACHE = 'mt-models-v1'; // fora do prefixo 'leitor-', que o service worker limpa a cada atualização

// Idiomas com modelo direto para o português
export const supported = (source) => source === 'en';

// ---------- 1. Mozilla (Bergamot) ----------
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

async function mozillaTranslator(onDownload) {
  const mod = await import(/* @vite-ignore */ MT('translator.js'));
  const progress = new Map(); // url -> [baixado, total]
  const report = () => {
    let a = 0, t = 0;
    for (const [x, y] of progress.values()) { a += x; t += y; }
    if (t) onDownload?.(Math.min(1, a / t));
  };

  class Backing extends mod.TranslatorBacking {
    // Baixa o arquivo compactado uma vez, guarda para usar sem internet e confere a integridade.
    async fetch(url, checksum) {
      const abs = new URL(url, MT('registry.json')).href;
      const cache = await caches.open(MT_CACHE);
      let res = await cache.match(abs);
      if (!res) {
        const net = await fetch(abs, { credentials: 'omit' });
        if (!net.ok) throw new Error(`não consegui baixar o tradutor (${net.status})`);
        const total = Number(net.headers.get('content-length')) || 1;
        const reader = net.body.getReader();
        const chunks = [];
        let got = 0;
        progress.set(abs, [0, total]);
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          got += value.length;
          progress.set(abs, [got, Math.max(total, got)]);
          report();
        }
        const blob = new Blob(chunks);
        await cache.put(abs, new Response(blob));
        res = new Response(blob);
      }
      let buf = await res.arrayBuffer();
      // Alguns servidores já entregam o .gz descompactado; só descompacta se ainda tiver a assinatura gzip
      const head = new Uint8Array(buf, 0, 2);
      if (head[0] === 0x1f && head[1] === 0x8b) {
        buf = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
      }
      if (checksum && hex(await crypto.subtle.digest('SHA-256', buf)) !== checksum) {
        await cache.delete(abs);
        throw new Error('o arquivo do tradutor veio corrompido; tente de novo');
      }
      return buf;
    }
  }

  const backing = new Backing({ registryUrl: MT('registry.json'), pivotLanguage: null, downloadTimeout: 0 });
  return new mod.BatchTranslator({ workers: 1, batchSize: 8 }, backing);
}

// O modelo já está guardado no aparelho? (dá para retomar a tradução sem baixar nada)
export async function mozillaReady() {
  try {
    const cache = await caches.open(MT_CACHE);
    return (await cache.keys()).length >= 3;
  } catch {
    return false;
  }
}

// ---------- 2. Chrome (reserva) ----------
export function hasBuiltIn() {
  return typeof self !== 'undefined' && 'Translator' in self;
}

// Em alguns aparelhos o tradutor do Chrome trava; tudo tem limite de tempo.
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

async function chromeTranslator(source, onDownload) {
  if ((await builtInStatus(source)) === 'unavailable') return null;
  let lastProgress = Date.now(), started = false, t = null;
  const stalled = new Promise((_, rej) => {
    t = setInterval(() => {
      if (Date.now() - lastProgress > (started ? 30000 : 10000)) { clearInterval(t); rej(new Error('o tradutor do Chrome não respondeu')); }
    }, 500);
  });
  try {
    return await Promise.race([
      self.Translator.create({
        sourceLanguage: source,
        targetLanguage: TARGET,
        monitor(m) { m.addEventListener('downloadprogress', (e) => { started = true; lastProgress = Date.now(); onDownload?.(e.loaded); }); },
      }),
      stalled,
    ]);
  } finally {
    clearInterval(t);
  }
}

// ---------- escolha do motor ----------
export async function createEngine({ source, onDownload, onStatus }) {
  let mozError = null;
  if (supported(source)) {
    try {
      onStatus?.('Preparando o tradutor…');
      const mt = await mozillaTranslator(onDownload);
      // primeira tradução: força o carregamento agora, para um erro aparecer aqui e não no meio da leitura
      await mt.translate({ from: source, to: TARGET, text: 'Hello.', html: false });
      return {
        name: 'Tradutor offline da Mozilla (no aparelho)',
        translate: (texts) => Promise.all(texts.map((text) =>
          mt.translate({ from: source, to: TARGET, text, html: false }).then((r) => r.target.text))),
        destroy: () => mt.delete(),
      };
    } catch (err) {
      console.warn('Tradutor da Mozilla indisponível:', err);
      mozError = err;
    }
  }
  const tr = await chromeTranslator(source, onDownload).catch((err) => { console.warn(err); return null; });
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
  if (mozError) throw mozError;
  return null;
}

// Agrupa textos em lotes de até ~4500 caracteres.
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
