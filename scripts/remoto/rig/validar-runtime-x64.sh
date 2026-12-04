#!/bin/sh
# Valida o runtime do daemon numa máquina Linux x64 de verdade (fase 0 da máquina remota: P5, P6, P7).
# Sem sudo e sem Node: usa o próprio Electron da AppImage em modo Node. Precisa de sonda.cjs na mesma pasta.
#
#   sh validar-runtime-x64.sh            baixa a release, sobe o daemon e testa (P5, P6)
#   (saia de TODAS as sessões SSH deste usuário, entre de novo)
#   sh validar-runtime-x64.sh --depois   confere se o daemon sobreviveu (P7) e limpa tudo
#
# Imprime uma linha "RESULTADO <premissa> <ok|falhou> <detalhe>" por verificação.
set -u
VERSAO="${VERSAO:-0.8.2}"
BASE="https://github.com/misasoares/gerenciador-de-terminal/releases/download/v$VERSAO"
APPIMAGE="gerenciador-de-terminal-$VERSAO-x86_64.AppImage"
DIR="$HOME/.gtv"            # curto: socket Unix tem limite de ~104 caracteres
H="$DIR/h"                  # GT_HOME do daemon de teste
AQUI=$(cd "$(dirname "$0")" && pwd)
SONDA="$AQUI/sonda.cjs"
RAIZ="$DIR/squashfs-root"
BIN="${ENSAIO_BIN:-$RAIZ/gerenciador-de-terminal}"
DAEMON_JS="${ENSAIO_DAEMON:-$RAIZ/resources/app.asar/out/main/daemon.js}"
# ensaio (só para testar o script fora de x64): ENSAIO_BIN=<electron> ENSAIO_DAEMON=<daemon.js> pula arquitetura e download

resultado() { echo "RESULTADO $1 $2 $3"; }
morre() { echo "ERRO: $*" >&2; exit 1; }
sonda() { ELECTRON_RUN_AS_NODE=1 "$BIN" "$SONDA" --sock "$H/daemon.sock" "$@"; }
campo() { sed -n "s/.*\"$1\":\"\{0,1\}\([^\",}]*\).*/\1/p"; }

depois() {
  [ -f "$DIR/pid" ] || morre "sem $DIR/pid: rode primeiro sem --depois"
  PID=$(cat "$DIR/pid")
  if kill -0 "$PID" 2>/dev/null; then
    if sonda hello | grep -q '"ok":true'; then
      resultado P7 ok "daemon pid=$PID vivo e respondendo depois de sair de todas as sessões SSH"
    else
      resultado P7 falhou "pid=$PID vivo mas o hello não respondeu"
    fi
  else
    resultado P7 falhou "daemon pid=$PID morreu ao sair do SSH; $(cat "$DIR/logind.txt" 2>/dev/null | tr '\n' ' ')"
  fi
  kill "$PID" 2>/dev/null
  sleep 1
  kill -9 "$PID" 2>/dev/null
  rm -rf "$DIR"
  echo "daemon encerrado e $DIR apagado"
}

principal() {
  [ -n "${ENSAIO_BIN:-}" ] || [ "$(uname -m)" = x86_64 ] || morre "esta máquina é $(uname -m); o teste é para x86_64 (as releases só têm build x64)"
  [ -f "$SONDA" ] || morre "sonda.cjs não está em $AQUI"
  if [ -f "$DIR/pid" ] && kill -0 "$(cat "$DIR/pid")" 2>/dev/null; then
    morre "já há um daemon de teste (pid $(cat "$DIR/pid")); rode com --depois ou apague $DIR"
  fi
  rm -rf "$DIR"
  mkdir -p "$H" && chmod 700 "$DIR"
  cd "$DIR" || morre "sem $DIR"

  if [ -z "${ENSAIO_BIN:-}" ]; then
  echo "== baixando $APPIMAGE"
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL -o "$APPIMAGE" "$BASE/$APPIMAGE" && curl -fsSL -o SHA256SUMS "$BASE/SHA256SUMS" || morre "download falhou (sem acesso ao GitHub?)"
  elif command -v wget >/dev/null 2>&1; then
    wget -q -O "$APPIMAGE" "$BASE/$APPIMAGE" && wget -q -O SHA256SUMS "$BASE/SHA256SUMS" || morre "download falhou (sem acesso ao GitHub?)"
  else
    morre "sem curl nem wget"
  fi
  sha256sum -c --ignore-missing SHA256SUMS || morre "SHA-256 não confere"
  chmod +x "$APPIMAGE"
  "./$APPIMAGE" --appimage-extract >/dev/null || morre "--appimage-extract falhou"
  if [ ! -x "$BIN" ] || [ ! -e "$RAIZ/resources/app.asar" ]; then
    echo "conteúdo de squashfs-root:"; ls -la "$RAIZ" "$RAIZ/resources" 2>&1
    morre "caminho do executável ou do app.asar diferente do esperado ($BIN, $RAIZ/resources/app.asar)"
  fi
  fi

  FALTAM=$(ldd "$BIN" 2>&1 | grep "not found" | awk '{print $1}' | tr '\n' ' ')
  if [ -n "$FALTAM" ]; then
    resultado P5-libs falhou "bibliotecas ausentes: $FALTAM"
  else
    resultado P5-libs ok "nenhuma biblioteca ausente no ldd"
  fi

  echo "== subindo o daemon por um shell de login"
  # $! é o próprio daemon (setsid e nohup trocam de programa sem criar processo); pgrep -f casaria também
  # com o shell desta sessão SSH, que traz o caminho do daemon.js na linha de comando
  bash -lc "cd '$DIR'; GT_HOME='$H' ELECTRON_RUN_AS_NODE=1 setsid nohup '$BIN' '$DAEMON_JS' >'$DIR/daemon.out' 2>&1 </dev/null & echo \$! > '$DIR/pid'"
  i=0
  while [ ! -S "$H/daemon.sock" ] && [ $i -lt 20 ]; do sleep 1; i=$((i + 1)); done
  if [ ! -S "$H/daemon.sock" ]; then
    resultado P5 falhou "socket não apareceu em 20 s; daemon.out: $(tail -n 5 "$DIR/daemon.out" 2>/dev/null | tr '\n' ' ') daemon.log: $(tail -n 5 "$H/daemon.log" 2>/dev/null | tr '\n' ' ')"
    exit 1
  fi
  PID=$(cat "$DIR/pid")

  HELLO=$(sonda hello)
  echo "$HELLO"
  P=$(sonda criar --cwd "$HOME" | campo paneId)
  [ -n "$P" ] || { resultado P5 falhou "pane.create não devolveu paneId; hello=$HELLO"; exit 1; }
  sonda digitar --pane "$P" --texto 'echo GT_OK_$((6*7))' >/dev/null
  sonda digitar --pane "$P" --texto "echo \"CLAUDE=\$(command -v claude || echo nada) GH=\$(command -v gh || echo nada)\" > '$DIR/path.txt'" >/dev/null
  sleep 2
  RET=$(sonda retrato --pane "$P" --contem GT_OK_42)
  if echo "$HELLO" | grep -q '"ok":true' && echo "$RET" | grep -q '"contem":true'; then
    resultado P5 ok "daemon pid=$PID da AppImage $VERSAO subiu sem tela e abriu terminal ($RET)"
  else
    resultado P5 falhou "hello=$HELLO retrato=$RET"
  fi

  VISTO=$(cat "$DIR/path.txt" 2>/dev/null)
  case "$VISTO" in
    *"CLAUDE=/"*"GH=/"*) resultado P6 ok "$VISTO" ;;
    *) resultado P6 falhou "visto de dentro do painel: ${VISTO:-nada}" ;;
  esac
  # o painel abre shell de login e acha tudo de qualquer jeito; o que discrimina é o PATH do próprio daemon
  DPATH=$(tr '\0' '\n' < "/proc/$PID/environ" 2>/dev/null | sed -n 's/^PATH=//p')
  echo "PATH do daemon: $DPATH"
  DC=$(PATH="$DPATH" command -v claude || echo nada)
  DG=$(PATH="$DPATH" command -v gh || echo nada)
  case "$DC $DG" in
    /*" "/*) resultado P6-daemon ok "com o PATH do daemon: claude=$DC gh=$DG" ;;
    *) resultado P6-daemon falhou "com o PATH do daemon: claude=$DC gh=$DG" ;;
  esac

  {
    echo "Linger: $(loginctl show-user "${USER:-$(id -un)}" -p Linger 2>&1)"
    echo "KillUserProcesses: $(grep -hs '^[^#]*KillUserProcesses' /etc/systemd/logind.conf /etc/systemd/logind.conf.d/*.conf 2>/dev/null | tr '\n' ' ')"
  } > "$DIR/logind.txt"
  cat "$DIR/logind.txt"

  echo
  echo "Agora saia de todas as sessões SSH deste usuário, entre de novo e rode com --depois:"
  echo "  sh $AQUI/validar-runtime-x64.sh --depois"
}

if [ "${1:-}" = --depois ]; then depois; else principal; fi
