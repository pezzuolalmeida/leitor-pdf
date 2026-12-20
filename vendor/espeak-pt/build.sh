#!/usr/bin/env bash
# Recompila espeak-pt.mjs/.wasm: o espeak-ng (GPL-3.0) na mesma revisão usada pelo Piper
# (piper1-gpl), com só os dados do português, e a ponte piperbridge.c.
# Requer: emsdk ativo (emcc no PATH), git, e o pacote Python piper-tts 1.9.x instalado
# (de onde vêm os dados do espeak-ng já compilados, idênticos aos do Piper).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
WORK="${WORK:-$(mktemp -d)}"
DATA="${ESPEAK_DATA:?defina ESPEAK_DATA com o caminho de piper_tts/espeak-ng-data}"
cd "$WORK"
git clone https://github.com/espeak-ng/espeak-ng.git
cd espeak-ng && git checkout 724808c5a83f9ef95fdd0db886ba7ba537ff224a
# Emscripten: declara as funções isw* antes das macros do shim de compatibilidade
sed -i 's|#include <ucd/ucd.h>|#include <wchar.h>\n#include <ucd/ucd.h>|' src/include/compat/wctype.h
mkdir -p wbuild && cd wbuild
emcmake cmake .. -DBUILD_SHARED_LIBS=OFF -DUSE_ASYNC=OFF -DUSE_MBROLA=OFF -DUSE_LIBSONIC=OFF \
  -DUSE_LIBPCAUDIO=OFF -DUSE_KLATT=OFF -DUSE_SPEECHPLAYER=OFF -DCMAKE_BUILD_TYPE=Release "-DCMAKE_C_FLAGS=-DN_PATH_HOME=4096"
emmake make -j8 espeak-ng ucd
cd "$WORK" && rm -rf data && mkdir -p data/lang/roa data/lang/gmw
cp "$DATA"/{phondata,phonindex,phontab,intonations,pt_dict,en_dict} data/
cp "$DATA"/lang/roa/pt-BR "$DATA"/lang/roa/pt data/lang/roa/ && cp "$DATA"/lang/gmw/en data/lang/gmw/
emcc -O3 "$HERE/piperbridge.c" -Iespeak-ng/src/include espeak-ng/wbuild/src/libespeak-ng/libespeak-ng.a \
  espeak-ng/wbuild/src/ucd-tools/libucd.a --embed-file data@/espeak-ng-data -sMODULARIZE=1 -sEXPORT_ES6=1 \
  -sEXPORT_NAME=createPhonemizer -sEXPORTED_FUNCTIONS=_pb_init,_pb_set_voice,_pb_phonemize,_malloc,_free \
  -sEXPORTED_RUNTIME_METHODS=ccall,UTF8ToString -sALLOW_MEMORY_GROWTH=1 -sENVIRONMENT=web,worker,node \
  -sFILESYSTEM=1 -o "$HERE/espeak-pt.mjs"
echo "Pronto: $HERE/espeak-pt.mjs e espeak-pt.wasm"
