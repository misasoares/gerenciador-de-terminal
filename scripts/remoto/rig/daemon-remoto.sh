#!/bin/sh
# Daemon do app dentro da bancada (gt-rig), em modo Node, solto da sessão SSH.
#   daemon-remoto.sh subir [--sem-login]   (--sem-login: sem bash -lc, para comparar o PATH)
#   daemon-remoto.sh parar
#   daemon-remoto.sh estado
set -eu
SSH="ssh -F $HOME/.cache/gt-rig/ssh_config gt-rig"
H=/home/gt/.gt-misael
CMD="cd /work; GT_HOME=$H ELECTRON_RUN_AS_NODE=1 setsid nohup node_modules/electron/dist/electron out/main/daemon.js >/dev/null 2>&1 < /dev/null &"
case "${1:-estado}" in
  subir)
    if [ "${2:-}" = --sem-login ]; then
      $SSH "env -i HOME=/home/gt USER=gt PATH=/usr/bin:/bin sh -c '$CMD'"
    else
      $SSH "bash -lc '$CMD'"
    fi
    for i in 1 2 3 4 5 6 7 8 9 10; do
      $SSH "test -S $H/daemon.sock" && break
      sleep 1
    done
    $SSH "test -S $H/daemon.sock" && echo "socket pronto: $H/daemon.sock" || { echo "socket não apareceu"; exit 1; }
    ;;
  parar)
    $SSH "pkill -TERM -f 'out/main/daemon.js' || true; sleep 1; pkill -KILL -f 'out/main/daemon.js' || true; rm -f $H/daemon.sock"
    echo "daemon parado"
    ;;
  estado)
    $SSH "pgrep -fa 'out/main/daemon.js' | grep -v pgrep || echo 'sem daemon'; tail -n 5 $H/daemon.log 2>/dev/null || true"
    ;;
  *) echo "uso: $0 subir [--sem-login]|parar|estado"; exit 2 ;;
esac
