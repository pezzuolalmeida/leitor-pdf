// Voz natural (Piper) num worker: texto -> fonemas (espeak-ng em WebAssembly) -> áudio (modelo ONNX).
// Segue as mesmas regras do Piper oficial (piper_tts/phonemize_espeak.py e phoneme_ids.py),
// para o modelo receber exatamente o que recebeu no treino.
let ort = null, ph = null, sess = null, cfg = null, loaded = '';

async function load({ base, voice, cache }) {
  if (loaded === voice && sess) return;
  if (!ph) {
    const { default: createPhonemizer } = await import(/* @vite-ignore */ base + 'espeak-pt.mjs');
    ph = await createPhonemizer();
    if (ph.ccall('pb_init', 'number', ['string'], ['/espeak-ng-data']) < 0) throw new Error('fonemas: falha ao iniciar');
    ph.ccall('pb_set_voice', 'number', ['string'], ['pt-br']);
  }
  if (!ort) {
    ort = await import(/* @vite-ignore */ base + 'ort.wasm.min.mjs');
    ort.env.wasm.wasmPaths = base;
    // com isolamento entre origens dá para usar vários núcleos (2 a 3 vezes mais rápido)
    ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)) : 1;
  }
  const c = await caches.open(cache);
  const get = async (name) => {
    const url = new URL(`voices/${name}`, base).href;
    const res = (await c.match(url)) || (await fetch(url));
    if (!res.ok) throw new Error('voz não encontrada');
    return res;
  };
  cfg = await (await get(`${voice}.onnx.json`)).json();
  const model = await (await get(`${voice}.onnx`)).arrayBuffer();
  sess?.release?.();
  sess = await ort.InferenceSession.create(model, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
  loaded = voice;
}

function sentencesOf(raw) {
  const clusters = cfg.vowel_clusters || [];
  const set = new Set(clusters.map((k) => k.join('\u0001')));
  const max = clusters.reduce((m, k) => Math.max(m, k.length), 0);
  const merge = (p) => {
    if (!max) return p;
    const out = [];
    for (let i = 0; i < p.length;) {
      let hit = 0;
      for (let n = Math.min(max, p.length - i); n > 1; n--) if (set.has(p.slice(i, i + n).join('\u0001'))) { hit = n; break; }
      if (hit) { out.push(p.slice(i, i + hit).join('')); i += hit; } else { out.push(p[i]); i++; }
    }
    return out;
  };
  const all = [];
  let cur = [];
  for (const clause of raw.split('\x1E')) {
    let [phon = '', term = '', end = '0'] = clause.split('\x1F');
    phon = phon.replace(/\([^)]+\)/g, '') + term;
    if (end !== '1') phon += ' ';
    cur.push(...phon.normalize('NFD'));
    if (end === '1') { all.push(merge(cur)); cur = []; }
  }
  if (cur.some((x) => x.trim())) all.push(merge(cur));
  return all;
}

function idsOf(phonemes) {
  const map = cfg.phoneme_id_map;
  const ids = [...map['^'], ...map['_']];
  for (const p of phonemes) if (map[p]) ids.push(...map[p], ...map['_']);
  ids.push(...map['$']);
  return ids;
}

async function synth({ text, rate }) {
  const raw = ph.ccall('pb_phonemize', 'string', ['string'], [text]);
  const sr = cfg.audio.sample_rate;
  const parts = [];
  for (const s of sentencesOf(raw)) {
    const ids = idsOf(s);
    if (ids.length <= 4) continue;
    const inf = cfg.inference || {};
    const out = await sess.run({
      input: new ort.Tensor('int64', BigInt64Array.from(ids, (x) => BigInt(x)), [1, ids.length]),
      input_lengths: new ort.Tensor('int64', BigInt64Array.from([BigInt(ids.length)]), [1]),
      // velocidade: o próprio modelo fala mais rápido ou devagar, sem distorcer a voz
      scales: new ort.Tensor('float32', Float32Array.from([inf.noise_scale ?? 0.667, (inf.length_scale ?? 1) / (rate || 1), inf.noise_w ?? 0.8]), [3]),
    });
    parts.push(out.output.data);
    parts.push(new Float32Array(Math.round(sr * 0.12))); // pausa curta entre frases
  }
  const len = parts.reduce((n, p) => n + p.length, 0);
  const pcm = new Float32Array(len);
  let o = 0;
  for (const p of parts) { pcm.set(p, o); o += p.length; }
  return { pcm, sr };
}

self.onmessage = async ({ data }) => {
  const { id, type } = data;
  try {
    if (type === 'load') { await load(data); self.postMessage({ id, ok: true, threads: ort.env.wasm.numThreads }); return; }
    if (type === 'synth') {
      const t0 = performance.now();
      const { pcm, sr } = await synth(data);
      self.postMessage({ id, ok: true, pcm, sr, ms: performance.now() - t0 }, [pcm.buffer]);
      return;
    }
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err?.message || err) });
  }
};
