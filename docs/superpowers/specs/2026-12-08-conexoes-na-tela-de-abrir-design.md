# Conexões SSH na tela "Reabrir espaços de trabalho" — desenho curto

**Por quê:** o Misael quer escolher, ao abrir o app, as conexões remotas do mesmo jeito que escolhe os espaços locais ("misa", "WEBOPTION"), sem ir em Janela → Conectar a uma máquina remota.

**O que muda (aprovado em 2026-12-08):**
- A tela de reabrir lista, depois dos espaços locais, uma linha por conexão cadastrada em `remotos.json` (máquina · cliente), com a etiqueta "remoto".
- Vêm marcadas as que estavam abertas ao sair (`open` do `remotos.json`), como os espaços locais.
- "Abrir selecionados" / "Abrir todos" abrem os espaços locais e conectam as conexões marcadas. Conexão que falhar abre a janela de conectar com o erro; o resto segue.
- A tela aparece quando há 2+ itens somando locais e conexões (1 espaço + 1 conexão já mostra).
- Sem a tela (1 item só): comportamento de hoje — o espaço abre direto e a conexão em `open` reconecta sozinha.
- Com a tela: a reconexão automática do início não roda; vale o que estiver marcado.
- Link "Nova conexão…" ao lado de "Novo espaço de trabalho…" abre a janela de conectar.
- Windows: sem linhas remotas (`remoteSupported`).
- Uma conexão com vários espaços na máquina é uma linha; conectar abre os espaços dela como o menu já faz.

**Abordagens consideradas:** (1) linhas na mesma tela, escolhida; (2) seção separada "Máquinas remotas" com botões próprios — mais UI sem ganho; (3) só pôr as conexões no menu do Dock — não resolve o "ao abrir".

**Fica para o construtor:** nomes de IPC, ordem das linhas remotas (a do cadastro), texto de detalhe (ex.: "remoto · conectada").
