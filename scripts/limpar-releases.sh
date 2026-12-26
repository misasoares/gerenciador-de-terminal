#!/bin/sh
# Apaga as pastas release-<versão> antigas de dist/ (já publicadas no GitHub) e mantém só a informada.
# uso: sh scripts/limpar-releases.sh <pasta dist> <versão a manter>
set -eu
DIST="${1:?pasta dist}"
KEEP="${2:?versão a manter}"
[ -d "$DIST/release-$KEEP" ] || { echo "limpar-releases: $DIST/release-$KEEP não existe; nada apagado" >&2; exit 1; }
for d in "$DIST"/release-[0-9]*; do
  [ -d "$d" ] && [ "$d" != "$DIST/release-$KEEP" ] || continue
  rm -rf "$d"
  echo "apagada: $(basename "$d")"
done
