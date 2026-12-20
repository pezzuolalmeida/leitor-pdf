# espeak-pt

Conversor de texto em fonemas usado pela voz natural (Piper). É o
[espeak-ng](https://github.com/espeak-ng/espeak-ng), licença **GPL-3.0-or-later**
(texto em `COPYING`), compilado para WebAssembly na revisão
`724808c5a83f9ef95fdd0db886ba7ba537ff224a`, a mesma usada pelo
[Piper](https://github.com/OHF-voice/piper1-gpl), com apenas os dados do português
(e do inglês, para palavras estrangeiras).

- `piperbridge.c`: ponte mínima que devolve os fonemas IPA por oração, igual à do Piper.
- `build.sh`: como recompilar.
- `espeak-pt.mjs` / `espeak-pt.wasm`: o resultado, carregado pelo app só quando a voz natural é usada.

O código-fonte completo do espeak-ng está no endereço acima, na revisão indicada.
