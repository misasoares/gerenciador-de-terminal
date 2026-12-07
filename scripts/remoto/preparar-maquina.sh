#!/bin/sh
# Gerenciador de Terminal: prepara uma máquina Debian/Ubuntu para receber conexões remotas do app.
# Rode uma vez na máquina, com sudo:  sudo sh preparar-maquina.sh
# Instala o que o daemon precisa (as mesmas dependências do .deb do app) e confere o sshd.
set -eu
[ "$(id -u)" = 0 ] || { echo "rode com sudo: sudo sh $0" >&2; exit 1; }
command -v apt-get >/dev/null 2>&1 || { echo "este script é para Debian/Ubuntu (apt-get)" >&2; exit 1; }

ARCH=$(uname -m)
[ "$ARCH" = x86_64 ] || echo "AVISO: a máquina é $ARCH; as versões do app só existem para x86_64."

# libasound2 virou libasound2t64 no Ubuntu 24.04
ALSA=libasound2t64
apt-cache show libasound2t64 >/dev/null 2>&1 || ALSA=libasound2

echo "== instalando dependências"
apt-get update -qq
DEBIAN_FRONTEND=noninteractive apt-get install -y -qq \
  libgtk-3-0 libnotify4 libnss3 libxss1 libxtst6 xdg-utils libatspi2.0-0 libuuid1 libsecret-1-0 "$ALSA" \
  git netcat-openbsd procps curl

echo "== sshd"
FWD=$(sshd -T 2>/dev/null | awk 'tolower($1)=="allowstreamlocalforwarding" {print $2}')
if [ "$FWD" = no ]; then
  echo "PROBLEMA: AllowStreamLocalForwarding está 'no' no sshd; o app precisa dele. Troque para 'yes' em /etc/ssh/sshd_config e reinicie o ssh."
  SSHD=problema
else
  SSHD="ok (AllowStreamLocalForwarding ${FWD:-padrão})"
fi
OPENSSH=$(ssh -V 2>&1 | head -n 1)

FREE=$(df -Pk /home | awk 'NR==2 {print int($4/1024)}')
echo
echo "== resumo"
echo "arquitetura:    $ARCH"
echo "openssh:        $OPENSSH"
echo "sshd:           $SSHD"
echo "espaço em /home: ${FREE} MB livres (cada versão do app ocupa ~400 MB por usuário)"
echo "GitHub:         $(curl -fsS -o /dev/null -w '%{http_code}' https://github.com 2>/dev/null || echo 'sem acesso')"
echo
echo "Próximo passo: um usuário por cliente com  sudo sh novo-cliente.sh <usuário> <arquivo de chaves públicas>"
