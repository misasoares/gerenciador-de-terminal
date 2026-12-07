#!/bin/sh
# Remove o contêiner da bancada. Com --tudo, apaga também ~/.cache/gt-rig (código, chave, ssh_config).
set -eu
docker rm -f gt-rig >/dev/null 2>&1 && echo "contêiner gt-rig removido" || echo "sem contêiner gt-rig"
if [ "${1:-}" = --tudo ]; then
  rm -rf "$HOME/.cache/gt-rig"
  echo "~/.cache/gt-rig apagado"
fi
