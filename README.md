# Leitor

App de leitura de PDFs para Android, instalável pelo navegador (PWA).

## O que já faz

- **Biblioteca** de **PDF e EPUB** com capa, progresso e arquivos guardados só no aparelho.
- **Estantes e listas**: Lendo, Quero ler, Pausados e Lidos (o livro muda de estante sozinho ao começar e ao terminar), mais listas suas, como "Trabalho" ou "Faculdade".
- **Estatísticas e metas**: tempo do dia somando leitura e escuta, meta diária com aviso, dias seguidos, livros lidos no ano com meta anual, ritmo em páginas por hora, gráfico dos últimos 7 dias (com tabela) e livros mais lidos no mês. Tudo fica no aparelho e vai junto no backup.
- **Backup e restauração** num único arquivo `.leitor` (livros, destaques, notas, progresso, traduções e OCR), para trocar de celular sem perder nada. A restauração mescla, sem apagar, e o app lembra de fazer backup de vez em quando.
- **Modo livro**: o texto do PDF vira páginas limpas, sem cabeçalho, rodapé e número de página. Junta as palavras partidas por hífen e reordena PDFs em duas colunas.
- **Figuras e tabelas** aparecem no modo livro recortadas do próprio PDF, no lugar certo do texto; um toque abre ampliada.
- **PDF original**, para ver a página como ela é.
- **Busca no livro**, sem se importar com acentos e maiúsculas.
- **PDF escaneado**: reconhecimento de texto (OCR) feito no próprio celular, em português ou inglês. Pode pausar e continuar.
- **Dicionário**: toque e segure uma palavra para ver o significado (Wiktionary), com atalho para pesquisar no Google.
- **Tablet ou celular deitado**: duas páginas lado a lado, como um livro aberto.
- **Conforto visual**: temas Papel, Sépia, Noite e E-ink, tamanho e tipo de letra, espaço entre linhas, margens, luz quente (automática à noite) e opção de escurecer além do mínimo da tela.
- **Virar páginas** tocando nas laterais ou deslizando o dedo, com transição deslizar, esmaecer ou nenhuma — ou **rolagem contínua**, se preferir.
- **Notas de rodapé e referências em pop-up**: toque no ¹ ou no [12] e veja a nota sem sair da página.
- **"Onde parei"**: ao voltar a um livro depois de um tempo, um resumo do último trecho lido e dos seus destaques (sem IA).
- **Régua de foco**: destaca a linha que você está lendo e esmaece o resto.
- **Acessibilidade de leitura**: fonte para dislexia (OpenDyslexic), fonte legível (Atkinson Hyperlegible), espaço entre letras e tema de alto contraste.
- **Ouvir**: leitura em voz alta com as vozes do Android, destacando a frase lida e virando as páginas sozinha. Tem velocidade, timer e pula chamadas de nota e links.
- **Destaques coloridos e notas** (amarelo, verde, azul, rosa, com filtro por cor): toque e segure uma frase. Exporte tudo, organizado por livro e capítulo, para Notion, Obsidian, Google Docs ou e-mail (.md).
- **Voz natural offline em português**: vozes Piper (Cadu e Faber) geradas no próprio celular, sem internet depois de baixadas (63 MB cada). Velocidade sem distorcer a voz, próximas frases preparadas antes da hora e controles na tela de bloqueio e no fone Bluetooth.
- **Audiolivro em MP3**: transforma um capítulo em arquivo de áudio com a voz natural, para ouvir em qualquer aplicativo ou no carro.
- **Tela escura enquanto ouve**: a tela fica preta (gasta pouca bateria) e a voz não para; e um guia para liberar o app na bateria do Android.
- **Ouvir e folhear ao mesmo tempo**: se você virar a página durante a narração, a voz continua e um botão leva de volta a ela.
- **Sumário**, pelo índice do PDF ou pelos títulos encontrados.
- **Tradução para português** de livros em inglês, com narração em português: tradutor offline da Mozilla (o mesmo do Firefox), que roda no aparelho, sem custo e sem chave. Baixa ~15 MB na primeira vez e depois funciona sem internet. Cada parágrafo é traduzido uma vez só.
- **Conferência da tradução**: o app compara cada parágrafo traduzido com o original e marca com um ponto laranja quando somem números, porcentagens ou negações ("not" que desaparece). Em ⋮ › Conferir tradução, a lista de tudo o que vale olhar.
- **Glossário por livro**: fixe termos ("revenue" → "receita") e o tradutor passa a usá-los; os parágrafos afetados são traduzidos de novo.
- **Corrigir tradução à mão**: toque e segure um trecho › Corrigir tradução. A sua versão fica guardada e não é substituída.
- **Receber PDFs pelo botão Compartilhar** (WhatsApp, Drive, etc.) e funcionar offline, depois de instalado.

## Como rodar

```bash
npm install
npm run dev      # desenvolvimento
npm run build    # gera a pasta dist/
```

O deploy no GitHub Pages é automático a cada push na `main` (veja `.github/workflows/deploy.yml`).

## Privacidade

Os PDFs, destaques e o progresso ficam no armazenamento do navegador do próprio aparelho. Nada é enviado para servidores.

## Custo zero

Tudo roda no próprio aparelho, com tecnologia aberta: sem servidor, sem conta e sem serviço pago.

## Créditos e licenças

- [pdf.js](https://github.com/mozilla/pdf.js) (Apache-2.0): leitura de PDF.
- [Bergamot / Firefox Translations](https://github.com/mozilla/firefox-translations-models) (MPL-2.0): tradução offline inglês→português.
- [Tesseract.js](https://github.com/naptha/tesseract.js) (Apache-2.0): reconhecimento de texto (OCR).
- [Wiktionary](https://www.wiktionary.org/) (CC BY-SA): definições do dicionário.
- [Piper](https://github.com/OHF-voice/piper1-gpl): vozes pt_BR [Cadu e Faber](https://huggingface.co/rhasspy/piper-voices) (dados de treino CC0) e as regras de conversão em fonemas.
- [onnxruntime-web](https://github.com/microsoft/onnxruntime) (MIT): roda o modelo de voz no navegador.
- [espeak-ng](https://github.com/espeak-ng/espeak-ng) (GPL-3.0-or-later): conversão de texto em fonemas para a voz natural, compilado para WebAssembly com só os dados do português. Fonte, revisão e como recompilar em `vendor/espeak-pt`.
- [LAME / lamejs](https://github.com/zhuker/lamejs) (LGPL-3.0, via @breezystack/lamejs): codificação do audiolivro em MP3, carregada como módulo separado.
- [fflate](https://github.com/101arrowz/fflate) (MIT): leitura dos arquivos EPUB.
- Fontes [Literata](https://github.com/googlefonts/literata), [Inter](https://github.com/rsms/inter), [Atkinson Hyperlegible](https://www.brailleinstitute.org/freefont/) e [OpenDyslexic](https://opendyslexic.org/) (OFL-1.1).
