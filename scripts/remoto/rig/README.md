# Bancada da máquina remota

Contêiner Linux arm64 com sshd que faz o papel da máquina do cliente na fase 0 (validação) do desenho
`docs/superpowers/specs/2026-12-04-maquina-remota-design.md`. Descartável: nada aqui entra no produto.

- `subir.sh`: copia o repositório para `~/.cache/gt-rig/work` (o Colima só compartilha o HOME com a VM),
  gera o bundle no Mac, sobe o contêiner `gt-rig` (sshd em `127.0.0.1:2222`, usuário `gt`, código em `/work`)
  e roda `npm ci` lá dentro. Pode rodar de novo: recria tudo com o código atual.
- `derrubar.sh [--tudo]`: remove o contêiner; com `--tudo`, apaga `~/.cache/gt-rig`.

Entrar: `ssh -F ~/.cache/gt-rig/ssh_config gt-rig`.

Por que arm64: o Electron x64 morre sob emulação no Apple Silicon. A validação do runtime x64 da release
é feita numa máquina de verdade (`validar-runtime-x64.sh`).
