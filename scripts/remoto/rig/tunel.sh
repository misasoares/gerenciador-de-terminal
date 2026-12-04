#!/bin/sh
# Túnel até o daemon da bancada: SSH mestre e repasse do socket Unix, na ordem do desenho.
#   tunel.sh subir | cair | estado
set -eu
CFG="$HOME/.cache/gt-rig/ssh_config"
DIR="$HOME/.gtr"
CTL="$DIR/c.ctl"
SOCK="$DIR/daemon.sock"
REMOTO=/home/gt/.gt-misael/daemon.sock
case "${1:-estado}" in
  subir)
    mkdir -p "$DIR" && chmod 700 "$DIR"
    if ssh -F "$CFG" -S "$CTL" -O check gt-rig 2>/dev/null; then
      ssh -F "$CFG" -S "$CTL" -O exit gt-rig 2>/dev/null || true
    fi
    rm -f "$SOCK" "$CTL"
    ssh -F "$CFG" -M -S "$CTL" -N -f -o BatchMode=yes -o ServerAliveInterval=5 -o ServerAliveCountMax=2 gt-rig
    ssh -F "$CFG" -S "$CTL" -O forward -L "$SOCK:$REMOTO" gt-rig
    echo "túnel de pé: $SOCK → gt-rig:$REMOTO"
    ;;
  cair)
    ssh -F "$CFG" -S "$CTL" -O exit gt-rig 2>/dev/null && echo "mestre encerrado" || echo "sem mestre"
    rm -f "$SOCK"
    ;;
  estado)
    ssh -F "$CFG" -S "$CTL" -O check gt-rig 2>&1 || true
    ls -l "$SOCK" 2>/dev/null || echo "sem socket local"
    ;;
  *) echo "uso: $0 subir|cair|estado"; exit 2 ;;
esac
