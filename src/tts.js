// Voz natural offline (Piper) para a narração: baixar/remover vozes e sintetizar frases.
// O áudio é gerado no aparelho, num worker; nada sai do celular.

export const TTS_CACHE = 'tts-voices-v1';
const BASE = new URL('./tts/', document.baseURI).href;

export const NATURAL_VOICES = {
  cadu: { label: 'Cadu', desc: 'Voz masculina, tom mais grave' },
  faber: { label: 'Faber', desc: 'Voz masculina, tom médio' },
};

const voiceUrl = (name, ext) => new URL(`voices/${name}.${ext}`, BASE).href;

export async function voiceSizes() {
  try { return await (await fetch(new URL('voices.json', BASE))).json(); } catch { return {}; }
}

export async function isDownloaded(name) {
  if (!('caches' in window)) return false;
  const c = await caches.open(TTS_CACHE);
  return !!(await c.match(voiceUrl(name, 'onnx'))) && !!(await c.match(voiceUrl(name, 'onnx.json')));
}

export async function downloadedVoices() {
  const out = [];
  for (const name of Object.keys(NATURAL_VOICES)) if (await isDownloaded(name)) out.push(name);
  return out;
}

// Baixa a voz (~63 MB) com progresso e guarda num cache próprio, para funcionar sem internet.
export async function downloadVoice(name, onProgress, signal) {
  const c = await caches.open(TTS_CACHE);
  const json = await fetch(voiceUrl(name, 'onnx.json'), { signal });
  if (!json.ok) throw new Error('não consegui baixar a voz');
  const res = await fetch(voiceUrl(name, 'onnx'), { signal });
  if (!res.ok || !res.body) throw new Error('não consegui baixar a voz');
  const total = +res.headers.get('content-length') || 0;
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    onProgress?.(got, total);
  }
  await c.put(voiceUrl(name, 'onnx.json'), new Response(await json.blob(), { headers: { 'Content-Type': 'application/json' } }));
  await c.put(voiceUrl(name, 'onnx'), new Response(new Blob(chunks), { headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(got) } }));
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
}

export async function removeVoice(name) {
  const c = await caches.open(TTS_CACHE);
  await c.delete(voiceUrl(name, 'onnx'));
  await c.delete(voiceUrl(name, 'onnx.json'));
  if (engine?.voice === name) { engine.dispose(); engine = null; }
}

// WAV de 16 bits a partir das amostras do modelo
export function wavBlob(pcm, sr) {
  const buf = new ArrayBuffer(44 + pcm.length * 2);
  const v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + pcm.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sr, true);
  v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, pcm.length * 2, true);
  for (let i = 0, o = 44; i < pcm.length; i++, o += 2) v.setInt16(o, Math.max(-1, Math.min(1, pcm[i])) * 0x7fff, true);
  return new Blob([buf], { type: 'audio/wav' });
}

// Motor: um worker por vez, fila com prioridade (a frase atual passa na frente das antecipadas)
class Engine {
  constructor(voice) {
    this.voice = voice;
    this.worker = new Worker(new URL('./tts-worker.js', import.meta.url), { type: 'module' });
    this.seq = 0;
    this.waiting = new Map();
    this.queue = [];
    this.busy = false;
    this.cache = new Map(); // texto -> Promise<{ url, pcm, sr }>
    this.worker.onmessage = ({ data }) => {
      const w = this.waiting.get(data.id);
      if (!w) return;
      this.waiting.delete(data.id);
      data.ok ? w.resolve(data) : w.reject(new Error(data.error));
    };
    this.worker.onerror = (e) => { for (const w of this.waiting.values()) w.reject(new Error(e.message || 'erro na voz')); this.waiting.clear(); };
    this.ready = this.call({ type: 'load', base: BASE, voice, cache: TTS_CACHE }).then((r) => { this.threads = r.threads; });
  }
  call(msg) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => { this.waiting.set(id, { resolve, reject }); this.worker.postMessage({ ...msg, id }); });
  }
  async pump() {
    if (this.busy) return;
    const job = this.queue.shift();
    if (!job) return;
    this.busy = true;
    try {
      await this.ready;
      const r = await this.call({ type: 'synth', text: job.text, rate: job.rate });
      job.resolve({ pcm: r.pcm, sr: r.sr, ms: r.ms });
    } catch (err) { job.reject(err); } finally { this.busy = false; this.pump(); }
  }
  // Gera (ou devolve do cache) o áudio de um trecho. urgent: passa na frente da fila.
  synth(text, rate = 1, urgent = false) {
    const key = rate + '|' + text;
    let p = this.cache.get(key);
    if (p) {
      if (urgent) { const i = this.queue.findIndex((j) => j.key === key); if (i > 0) this.queue.unshift(...this.queue.splice(i, 1)); }
      return p;
    }
    p = new Promise((resolve, reject) => {
      const job = { key, text, rate, resolve, reject };
      urgent ? this.queue.unshift(job) : this.queue.push(job);
    }).then((r) => ({ ...r, url: URL.createObjectURL(wavBlob(r.pcm, r.sr)), seconds: r.pcm.length / r.sr }));
    p.catch(() => this.cache.delete(key));
    this.cache.set(key, p);
    if (this.cache.size > 16) { // descarta os mais antigos
      const [k, old] = this.cache.entries().next().value;
      this.cache.delete(k);
      old.then((r) => URL.revokeObjectURL(r.url)).catch(() => {});
    }
    this.pump();
    return p;
  }
  // Para o audiolivro: só as amostras, sem guardar no cache nem criar arquivo de áudio
  synthRaw(text, rate = 1) {
    return new Promise((resolve, reject) => { this.queue.push({ key: '\u0000raw', text, rate, resolve, reject }); this.pump(); });
  }
  // Ao pular para outro ponto: o que estava antecipado deixa de importar
  dropPending() {
    const keep = [];
    for (const j of this.queue) {
      if (j.key === '\u0000raw') { keep.push(j); continue; } // o audiolivro segue
      this.cache.delete(j.key);
      j.reject(Object.assign(new Error('cancelado'), { canceled: true }));
    }
    this.queue = keep;
  }
  dispose() {
    this.dropPending();
    this.worker.terminate();
    for (const p of this.cache.values()) p.then((r) => URL.revokeObjectURL(r.url)).catch(() => {});
    this.cache.clear();
  }
}

let engine = null;
export function getEngine(voice) {
  if (engine && engine.voice !== voice) { engine.dispose(); engine = null; }
  if (!engine) engine = new Engine(voice);
  return engine;
}
export const currentEngine = () => engine;
export function disposeEngine() { engine?.dispose(); engine = null; }
