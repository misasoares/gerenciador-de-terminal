#!/bin/sh
# Gerenciador de Terminal: leva um build de desenvolvimento (sem release) para a máquina remota.
# Uso: sh scripts/remoto/runtime-dev.sh <host ssh> <AppImage de npm run pack:linux>
# Extrai em ~/.gerenciador-terminal/runtime/dev-<build> do usuário do host e imprime o GT_REMOTE_RUNTIME.
set -eu
HOST="${1:-}"
IMG="${2:-}"
[ -n "$HOST" ] && [ -f "$IMG" ] || { echo "uso: sh $0 <host ssh> <arquivo .AppImage>" >&2; exit 1; }
BUILD=$(shasum -a 256 "$IMG" 2>/dev/null | cut -c1-12 || sha256sum "$IMG" | cut -c1-12)
NAME="dev-$BUILD"

echo "== enviando $(basename "$IMG") para $HOST"
ssh "$HOST" 'mkdir -p ~/.gerenciador-terminal/runtime'
scp -q "$IMG" "$HOST:.gerenciador-terminal/runtime/$NAME.AppImage"
echo "== extraindo em ~/.gerenciador-terminal/runtime/$NAME"
# "cd …;" para o shell remoto; o rm do AppImage no fim deixa só a pasta extraída
ssh "$HOST" "cd ~/.gerenciador-terminal/runtime; rm -rf '$NAME' squashfs-root; chmod +x '$NAME.AppImage' && ./'$NAME.AppImage' --appimage-extract >/dev/null && mv squashfs-root '$NAME' && rm -f '$NAME.AppImage' && echo \"\$HOME/.gerenciador-terminal/runtime/$NAME\"" > /tmp/gt-runtime-dev.$$
RT=$(tail -n 1 /tmp/gt-runtime-dev.$$)
rm -f /tmp/gt-runtime-dev.$$
echo
echo "Abra o app de desenvolvimento com:"
echo "  GT_REMOTE_RUNTIME=$RT"
