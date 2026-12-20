// Ponte mínima espeak-ng -> fonemas IPA, igual à do Piper (piper1-gpl/espeakbridge.c),
// para rodar no navegador. Devolve as orações separadas por \x1E e, em cada uma,
// "fonemas \x1F terminador \x1F 1|0 (fim de frase)".
#include <espeak-ng/speak_lib.h>
#include <emscripten.h>
#include <stdlib.h>
#include <string.h>

#define CLAUSE_INTONATION_FULL_STOP 0x00000000
#define CLAUSE_INTONATION_COMMA 0x00001000
#define CLAUSE_INTONATION_QUESTION 0x00002000
#define CLAUSE_INTONATION_EXCLAMATION 0x00003000
#define CLAUSE_TYPE_CLAUSE 0x00040000
#define CLAUSE_TYPE_SENTENCE 0x00080000
#define CLAUSE_PERIOD (40 | CLAUSE_INTONATION_FULL_STOP | CLAUSE_TYPE_SENTENCE)
#define CLAUSE_COMMA (20 | CLAUSE_INTONATION_COMMA | CLAUSE_TYPE_CLAUSE)
#define CLAUSE_QUESTION (40 | CLAUSE_INTONATION_QUESTION | CLAUSE_TYPE_SENTENCE)
#define CLAUSE_EXCLAMATION (45 | CLAUSE_INTONATION_EXCLAMATION | CLAUSE_TYPE_SENTENCE)
#define CLAUSE_COLON (30 | CLAUSE_INTONATION_FULL_STOP | CLAUSE_TYPE_CLAUSE)
#define CLAUSE_SEMICOLON (30 | CLAUSE_INTONATION_COMMA | CLAUSE_TYPE_CLAUSE)

static char *out = NULL;
static size_t out_len = 0, out_cap = 0;

static void append(const char *s) {
    size_t n = strlen(s);
    if (out_len + n + 1 > out_cap) {
        out_cap = (out_len + n + 1) * 2;
        out = realloc(out, out_cap);
    }
    memcpy(out + out_len, s, n);
    out_len += n;
    out[out_len] = 0;
}

EMSCRIPTEN_KEEPALIVE int pb_init(const char *data_dir) {
    return espeak_Initialize(AUDIO_OUTPUT_SYNCHRONOUS, 0, data_dir, 0);
}

EMSCRIPTEN_KEEPALIVE int pb_set_voice(const char *voice) {
    return espeak_SetVoiceByName(voice) == EE_OK ? 0 : -1;
}

EMSCRIPTEN_KEEPALIVE const char *pb_phonemize(const char *text) {
    out_len = 0;
    if (out) out[0] = 0;
    int first = 1;
    while (text != NULL) {
        int terminator = 0;
        const char *t = "";
        const char *ph = espeak_TextToPhonemesWithTerminator((const void **)&text, espeakCHARS_AUTO, espeakPHONEMES_IPA, &terminator);
        terminator &= 0x000FFFFF;
        if (terminator == CLAUSE_PERIOD) t = ".";
        else if (terminator == CLAUSE_QUESTION) t = "?";
        else if (terminator == CLAUSE_EXCLAMATION) t = "!";
        else if (terminator == CLAUSE_COMMA) t = ",";
        else if (terminator == CLAUSE_COLON) t = ":";
        else if (terminator == CLAUSE_SEMICOLON) t = ";";
        if (!first) append("\x1E");
        first = 0;
        append(ph ? ph : "");
        append("\x1F");
        append(t);
        append((terminator & CLAUSE_TYPE_SENTENCE) == CLAUSE_TYPE_SENTENCE ? "\x1F" "1" : "\x1F" "0");
    }
    return out ? out : "";
}
