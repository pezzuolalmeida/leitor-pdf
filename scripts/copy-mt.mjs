// Prepara o tradutor offline da Mozilla (projeto Bergamot, licença MPL-2.0) em public/mt:
// o motor (WASM) e o modelo inglês→português. Tudo roda no aparelho, sem custo e sem chave.
import { mkdirSync, copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';

const out = 'public/mt';
const pkg = 'node_modules/@browsermt/bergamot-translator';
mkdirSync(join(out, 'worker'), { recursive: true });
copyFileSync(join(pkg, 'translator.js'), join(out, 'translator.js'));
for (const f of ['translator-worker.js', 'bergamot-translator-worker.js', 'bergamot-translator-worker.wasm']) {
  copyFileSync(join(pkg, 'worker', f), join(out, 'worker', f));
}

// Modelo "tiny" inglês→português da Mozilla (mesmo arquivo do repositório firefox-translations-models).
const SOURCE = 'https://storage.googleapis.com/bergamot-models-sandbox/0.3.3/enpt/';
const MODELS = {
  enpt: {
    model: { name: 'model.enpt.intgemm.alphas.bin', sha256: '8fb05a27509bea3f67d2f59506485584d5cdbdcafa82b251576c27e91bd7011e' },
    lex: { name: 'lex.50.50.enpt.s2t.bin', sha256: 'dd0e64865277f0a1cf15a26a5b50e9e0570235afd8dab7c5e0249ad7057531d6' },
    vocab: { name: 'vocab.enpt.spm', sha256: '2326a27577b5ffa0b822c55fe850986961728097521de35fcc186f7d6dce72d4' },
  },
};

const registry = {};
for (const [pair, parts] of Object.entries(MODELS)) {
  mkdirSync(join(out, pair), { recursive: true });
  registry[pair] = {};
  for (const [part, { name, sha256 }] of Object.entries(parts)) {
    const gzPath = join(out, pair, name + '.gz');
    if (!existsSync(gzPath)) {
      const local = process.env.MT_MODELS_DIR && join(process.env.MT_MODELS_DIR, name);
      let raw;
      if (local && existsSync(local)) raw = readFileSync(local);
      else {
        const res = await fetch(SOURCE + name);
        if (!res.ok) throw new Error(`Não consegui baixar ${name}: ${res.status}`);
        raw = Buffer.from(await res.arrayBuffer());
      }
      const got = createHash('sha256').update(raw).digest('hex');
      if (got !== sha256) throw new Error(`Soma de verificação errada em ${name}`);
      writeFileSync(gzPath, gzipSync(raw, { level: 9 }));
    }
    registry[pair][part] = { name: `${pair}/${name}.gz`, expectedSha256Hash: sha256 };
  }
}
writeFileSync(join(out, 'registry.json'), JSON.stringify(registry, null, 1));
console.log('Tradutor offline preparado em', out);
