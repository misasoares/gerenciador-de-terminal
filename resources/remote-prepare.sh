#!/bin/sh
# Gerenciador de Terminal: prepara o daemon de um dev na máquina remota. Roda no usuário do cliente, sem sudo,
# mandado pelo app por "ssh … sh -s -- <versão> <apelido> [runtime]". Pode rodar de novo à vontade.
# Responde UMA linha JSON, sempre a última da saída:
#   {"ok":true,"socket":"…","started":true|false,"version":"…","pid":N}
#   {"ok":false,"reason":"arch|disk|download|checksum|extract|libs|socket-timeout|other","detail":"…"}
set -u
V="${1:-}"
DEV="${2:-}"
RT_ARG="${3:-}"

esc() { printf '%s' "$1" | tr '\n\t' '  ' | sed 's/\\/\\\\/g; s/"/\\"/g'; }
fail() {
  printf '{"ok":false,"reason":"%s","detail":"%s"}\n' "$1" "$(esc "$2")"
  exit 0
}
ok() {
  printf '{"ok":true,"socket":"%s","started":%s,"version":"%s","pid":%s}\n' "$(esc "$SOCK")" "$1" "$(esc "$2")" "${3:-null}"
  exit 0
}

[ -n "$V" ] || fail other "versão ausente"
printf '%s' "$DEV" | grep -Eq '^[a-z0-9][a-z0-9-]{0,31}$' || fail other "apelido inválido: $DEV"

G="$HOME/.gerenciador-terminal"
H="$G/devs/$DEV"
SOCK="$H/daemon.sock"
mkdir -p "$H" "$G/runtime" || fail other "não consegui criar $H"
chmod 700 "$G" "$H" 2>/dev/null

# já rodando: socket presente e o pid da trava vivo (a trava some quando o daemon sai)
running() {
  [ -S "$SOCK" ] || return 1
  p=$(cat "$H/daemon.lock" 2>/dev/null) || return 1
  [ -n "$p" ] && kill -0 "$p" 2>/dev/null
}
if running; then
  ok false "$(cat "$H/daemon.version" 2>/dev/null)" "$(cat "$H/daemon.lock" 2>/dev/null)"
fi

# runtime: o indicado (build de desenvolvimento) ou o da release desta versão, baixado e extraído uma vez
if [ -n "$RT_ARG" ]; then
  RT="$RT_ARG"
  RV="dev:$RT_ARG"
else
  RT="$G/runtime/$V"
  RV="$V"
  if [ ! -x "$RT/gerenciador-de-terminal" ]; then
    [ "$(uname -m)" = x86_64 ] || fail arch "$(uname -m)"
    FREE=$(df -Pk "$G/runtime" | awk 'NR==2 {print $4}')
    [ "${FREE:-0}" -ge 1048576 ] || fail disk "$((${FREE:-0} / 1024)) MB livres em $G"
    TMP="$G/runtime/.baixando-$V-$$"
    rm -rf "$TMP"
    mkdir -p "$TMP" || fail other "não consegui criar $TMP"
    A="gerenciador-de-terminal-$V-x86_64.AppImage"
    U="https://github.com/misasoares/gerenciador-de-terminal/releases/download/v$V"
    get() {
      if command -v curl >/dev/null 2>&1; then curl -fsSL -o "$2" "$1"; else wget -q -O "$2" "$1"; fi
    }
    get "$U/$A" "$TMP/$A" && get "$U/SHA256SUMS" "$TMP/SHA256SUMS" || { rm -rf "$TMP"; fail download "$U/$A"; }
    (cd "$TMP" && sha256sum -c --ignore-missing SHA256SUMS >/dev/null 2>&1) || { rm -rf "$TMP"; fail checksum "$A"; }
    chmod +x "$TMP/$A"
    (cd "$TMP" && "./$A" --appimage-extract >/dev/null 2>&1) || { rm -rf "$TMP"; fail extract "$A"; }
    rm -rf "$RT"
    mv "$TMP/squashfs-root" "$RT" || { rm -rf "$TMP"; fail extract "mv para $RT"; }
    rm -rf "$TMP"
  fi
fi
BIN="$RT/gerenciador-de-terminal"
DJS="$RT/resources/app.asar/out/main/daemon.js"
[ -x "$BIN" ] || fail other "runtime sem executável: $BIN"

if command -v ldd >/dev/null 2>&1; then
  MISSING=$(ldd "$BIN" 2>/dev/null | awk '/not found/ {print $1}' | tr '\n' ' ')
  [ -z "$MISSING" ] || fail libs "$MISSING"
fi

# runtimes de outras versões que nenhum processo usa
for d in "$G"/runtime/*; do
  [ -d "$d" ] || continue
  [ "$d" = "$RT" ] && continue
  pgrep -f "$d/" >/dev/null 2>&1 || rm -rf "$d"
done

# sobe solto do SSH, por shell de login (mesmo PATH das sessões: claude, gh). "cd …;" e não "cd … &&":
# com && o subshell do & herda a saída e o SSH não volta
rm -f "$H/daemon.pid"
mkdir -p "$HOME/devs/$DEV"
SETSID=$(command -v setsid 2>/dev/null || true)
bash -lc "cd \"\$HOME\"; GT_HOME='$H' GT_DEV='$DEV' GT_DEV_ROOT=\"\$HOME/devs/$DEV\" ELECTRON_RUN_AS_NODE=1 $SETSID nohup '$BIN' '$DJS' >>'$H/daemon.out' 2>&1 </dev/null & echo \$! > '$H/daemon.pid'"
printf '%s' "$RV" > "$H/daemon.version"
i=0
while [ $i -lt 40 ]; do
  running && ok true "$RV" "$(cat "$H/daemon.pid" 2>/dev/null)"
  sleep 0.5
  i=$((i + 1))
done
fail socket-timeout "$(tail -n 5 "$H/daemon.log" 2>/dev/null; tail -n 5 "$H/daemon.out" 2>/dev/null)"
