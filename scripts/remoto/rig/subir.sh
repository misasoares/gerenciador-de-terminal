#!/bin/sh
# Sobe a bancada: contêiner gt-rig (arm64) com sshd em 127.0.0.1:2222, usuário gt e o repositório em /work.
# Pode rodar de novo: recria o contêiner com o código atual. Depois: ssh -F ~/.cache/gt-rig/ssh_config gt-rig
set -eu
ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
RIG="$HOME/.cache/gt-rig"   # o colima só compartilha o HOME com a VM do docker
WORK="$RIG/work"
mkdir -p "$WORK"
chmod 700 "$RIG"

echo "== código e bundle"
rsync -a --delete --exclude node_modules --exclude out --exclude dist --exclude .superpowers --exclude .vitest --exclude .git --exclude promo-videos "$ROOT/" "$WORK/"
(cd "$ROOT" && npx electron-vite build >/dev/null 2>&1)
rsync -a --delete "$ROOT/out/" "$WORK/out/"

echo "== chave e ssh_config"
[ -f "$RIG/key" ] || ssh-keygen -q -t ed25519 -N '' -C gt-rig -f "$RIG/key"
cat > "$RIG/ssh_config" <<CFG
Host gt-rig
  HostName 127.0.0.1
  Port 2222
  User gt
  IdentityFile $RIG/key
  IdentitiesOnly yes
  UserKnownHostsFile $RIG/known_hosts
  StrictHostKeyChecking accept-new
CFG
rm -f "$RIG/known_hosts"   # contêiner novo, chave de host nova

echo "== imagem e contêiner"
docker build -q --platform linux/arm64 -t gt-rig "$(dirname "$0")" >/dev/null
docker rm -f gt-rig >/dev/null 2>&1 || true
docker run -d --name gt-rig --platform linux/arm64 -p 127.0.0.1:2222:22 \
  -v "$WORK":/work -v "$RIG/key.pub":/chave.pub:ro gt-rig >/dev/null

echo "== npm ci no Linux (como gt)"
docker exec gt-rig sh -c 'chown -R gt:gt /work 2>/dev/null; chmod -R a+rwX /work'
docker exec -u gt -w /work gt-rig sh -c 'rm -rf node_modules && npm ci --no-audit --no-fund >/dev/null 2>&1 && node node_modules/electron/install.js >/dev/null'
# o Electron 44 não baixa o binário no npm ci, só no primeiro uso (install.js)

for i in 1 2 3 4 5 6 7 8 9 10; do
  ssh -F "$RIG/ssh_config" -o ConnectTimeout=2 gt-rig true 2>/dev/null && { echo "gt-rig pronto"; exit 0; }
  sleep 1
done
echo "sshd do gt-rig não respondeu"; exit 1
