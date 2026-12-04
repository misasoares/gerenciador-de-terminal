#!/bin/sh
# Gerenciador de Terminal: leva um build de desenvolvimento (sem release) para a máquina remota.
# Uso: sh scripts/remoto/runtime-dev.sh <host ssh> <AppImage de npm run pack:linux> [pasta na máquina]
# Extrai em <pasta>/dev-<build> (padrão: ~/.gerenciador-terminal/runtime) e imprime o GT_REMOTE_RUNTIME.
# Use a pasta quando a partição da pasta pessoal estiver cheia (ex.: /media/web01/DATA2/gerenciador-terminal).
set -eu
HOST="${1:-}"
IMG="${2:-}"
DEST="${3:-.gerenciador-terminal/runtime}"
[ -n "$HOST" ] && [ -f "$IMG" ] || { echo "uso: sh $0 <host ssh> <arquivo .AppImage> [pasta na máquina]" >&2; exit 1; }
BUILD=$( (shasum -a 256 "$IMG" 2>/dev/null || sha256sum "$IMG") | cut -c1-12)
NAME="dev-$BUILD"

echo "== enviando $(basename "$IMG") para $HOST:$DEST"
ssh "$HOST" "mkdir -p '$DEST'"
scp -q "$IMG" "$HOST:$DEST/$NAME.AppImage"
echo "== extraindo em $DEST/$NAME"
# "cd …;" para o shell remoto; o AppImage sai no fim e fica só a pasta extraída
OUT=$(ssh "$HOST" "cd '$DEST' || exit 1; rm -rf '$NAME' squashfs-root; chmod +x '$NAME.AppImage' && ./'$NAME.AppImage' --appimage-extract >/dev/null && mv squashfs-root '$NAME' && rm -f '$NAME.AppImage' && echo \"\$(pwd)/$NAME\"")
RT=$(printf '%s\n' "$OUT" | tail -n 1)
echo
echo "Abra o app de desenvolvimento com:"
echo "  GT_REMOTE_RUNTIME=$RT"
