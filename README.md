# Leitor

App de leitura de PDFs para Android, instalável pelo navegador (PWA).

## O que já faz

- **Biblioteca** com capa, progresso e PDFs guardados só no aparelho.
- **Modo livro**: o texto do PDF vira páginas limpas, sem cabeçalho, rodapé e número de página. Junta as palavras partidas por hífen e reordena PDFs em duas colunas.
- **Figuras e tabelas** aparecem no modo livro recortadas do próprio PDF, no lugar certo do texto; um toque abre ampliada.
- **PDF original**, para ver a página como ela é.
- **Busca no livro**, sem se importar com acentos e maiúsculas.
- **PDF escaneado**: reconhecimento de texto (OCR) feito no próprio celular, em português ou inglês. Pode pausar e continuar.
- **Dicionário**: toque e segure uma palavra para ver o significado (Wiktionary), com atalho para pesquisar no Google.
- **Tablet ou celular deitado**: duas páginas lado a lado, como um livro aberto.
- **Conforto visual**: temas Papel, Sépia, Noite e E-ink, tamanho e tipo de letra, espaço entre linhas, margens, luz quente (automática à noite) e opção de escurecer além do mínimo da tela.
- **Virar páginas** tocando nas laterais ou deslizando o dedo.
- **Ouvir**: leitura em voz alta com as vozes do Android, destacando a frase lida e virando as páginas sozinha. Tem velocidade, timer e pula chamadas de nota e links.
- **Destaques e notas**: toque e segure uma frase. Exporte tudo, organizado por livro e capítulo, para Notion, Obsidian, Google Docs ou e-mail (.md).
- **Tela escura enquanto ouve**: a tela fica preta (gasta pouca bateria) e a voz não para; e um guia para liberar o app na bateria do Android.
- **Ouvir e folhear ao mesmo tempo**: se você virar a página durante a narração, a voz continua e um botão leva de volta a ela.
- **Sumário**, pelo índice do PDF ou pelos títulos encontrados.
- **Tradução para português** de livros em inglês, com narração em português. Usa o tradutor embutido do Chrome quando existe (grátis, no aparelho; no Android chega com o Chrome 161). Também aceita uma chave do Google Cloud Translation, guardada só no aparelho. A tradução fica salva e é feita uma vez só.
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
