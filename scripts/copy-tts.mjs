// Prepara a voz natural em public/tts: o motor ONNX (onnxruntime-web, MIT), o conversor de
// fonemas (espeak-ng em WebAssembly, GPL-3.0, ver vendor/espeak-pt) e as vozes Piper em
// português (dados CC0). Tudo roda no aparelho, sem custo e sem chave.
import { mkdirSync, copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const out = 'public/tts';
mkdirSync(join(out, 'voices'), { recursive: true });
const ort = 'node_modules/onnxruntime-web/dist';
for (const f of ['ort.wasm.min.mjs', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) copyFileSync(join(ort, f), join(out, f));
for (const f of ['espeak-pt.mjs', 'espeak-pt.wasm']) copyFileSync(join('vendor/espeak-pt', f), join(out, f));

const SOURCE = 'https://huggingface.co/rhasspy/piper-voices/resolve/main/pt/pt_BR/';
export const VOICES = {
  cadu: { onnx: 'd5a662e3f606d5a49dd29ba9ce90c304ae45dd9543f8b0c773bcb0de282499de', json: '28c27ae86debf5e304176c5be533bbb3a483e456f42272eeb7dbfede48dae741' },
  faber: { onnx: '75e913eb463db0b6ac7ddf68d3e4c9ac19ace36dc3b710a81039b448352b8ffc', json: '6b6801319e5a70aa4d75c63343515f55d1cd671ecd1ac511586bc16216812261' },
};
const list = {};
for (const [name, sums] of Object.entries(VOICES)) {
  for (const [ext, sha] of [['onnx', sums.onnx], ['onnx.json', sums.json]]) {
    const file = `pt_BR-${name}-medium.${ext}`;
    const dest = join(out, 'voices', `${name}.${ext}`);
    if (existsSync(dest) && createHash('sha256').update(readFileSync(dest)).digest('hex') === sha) continue;
    const local = process.env.TTS_VOICES_DIR && join(process.env.TTS_VOICES_DIR, `${name}.${ext}`);
    let raw;
    if (local && existsSync(local)) raw = readFileSync(local);
    else {
      const res = await fetch(`${SOURCE}${name}/medium/${file}`);
      if (!res.ok) throw new Error(`Não consegui baixar ${file}: ${res.status}`);
      raw = Buffer.from(await res.arrayBuffer());
    }
    if (createHash('sha256').update(raw).digest('hex') !== sha) throw new Error(`Soma de verificação errada em ${file}`);
    writeFileSync(dest, raw);
  }
  list[name] = { bytes: readFileSync(join(out, 'voices', `${name}.onnx`)).length };
}
writeFileSync(join(out, 'voices.json'), JSON.stringify(list));
console.log('Voz natural preparada em', out);
