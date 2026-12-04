#!/bin/sh
# Gerenciador de Terminal: cria (ou atualiza) o usuário Linux de um cliente na máquina remota.
# Uso: sudo sh novo-cliente.sh <usuário> <arquivo com as chaves públicas dos devs>
# Pode rodar de novo: troca as chaves autorizadas e não mexe no resto.
set -eu
[ "$(id -u)" = 0 ] || { echo "rode com sudo: sudo sh $0 <usuário> <chaves>" >&2; exit 1; }
U="${1:-}"
KEYS="${2:-}"
[ -n "$U" ] && [ -n "$KEYS" ] || { echo "uso: sudo sh $0 <usuário> <arquivo de chaves públicas>" >&2; exit 1; }
[ -r "$KEYS" ] || { echo "não consigo ler $KEYS" >&2; exit 1; }
printf '%s' "$U" | grep -Eq '^[a-z_][a-z0-9_-]{0,31}$' || { echo "usuário inválido: $U" >&2; exit 1; }

if id "$U" >/dev/null 2>&1; then
  echo "usuário $U já existe: atualizando"
else
  useradd -m -s /bin/bash "$U"
  echo "usuário $U criado"
fi
H=$(getent passwd "$U" | cut -d: -f6)
chmod 700 "$H"
install -d -m 700 -o "$U" -g "$U" "$H/.ssh" "$H/repos" "$H/devs"
install -m 600 -o "$U" -g "$U" "$KEYS" "$H/.ssh/authorized_keys"

# sessões continuam rodando sem ninguém logado (o daemon de cada dev fica de pé entre conexões)
if loginctl enable-linger "$U" 2>/dev/null; then
  LINGER=ok
else
  LINGER="falhou (sem systemd?): o daemon pode cair quando a última conexão SSH fechar"
  echo "AVISO: loginctl enable-linger $U $LINGER"
fi

# sshd com lista de usuários permitidos: o usuário novo precisa entrar nela, senão a chave é recusada
SSHD_NOTE=ok
ALLOW_USERS=$(sshd -T 2>/dev/null | awk 'tolower($1)=="allowusers" {for (i=2;i<=NF;i++) print $i}')
ALLOW_GROUPS=$(sshd -T 2>/dev/null | awk 'tolower($1)=="allowgroups" {for (i=2;i<=NF;i++) print $i}')
if [ -n "$ALLOW_USERS$ALLOW_GROUPS" ]; then
  IN=no
  printf '%s\n' $ALLOW_USERS | grep -qx "$U" && IN=yes
  for g in $(id -nG "$U"); do printf '%s\n' $ALLOW_GROUPS | grep -qx "$g" && IN=yes; done
  if [ "$IN" = no ]; then
    SSHD_NOTE="o sshd só aceita AllowUsers/AllowGroups ($ALLOW_USERS $ALLOW_GROUPS): inclua $U e reinicie o ssh"
    echo "AVISO: $SSHD_NOTE"
  fi
fi

cat <<FIM

== $U pronto
pasta pessoal: $H (700)
chaves:        $(grep -c . "$KEYS") em $H/.ssh/authorized_keys
linger:        $LINGER
sshd:          $SSHD_NOTE

Agora entre como $U (ssh $U@<máquina>) e faça os logins dele, uma vez:
  - claude          → /login com a conta do cliente
  - gh auth login   → GitHub do cliente
  - MCPs, AWS (aws configure), Cloudflare (wrangler login) e o que mais o cliente usar
Clone os repositórios em ~/repos:
  cd ~/repos && git clone <url>
No app: Janela → Conectar a uma máquina remota…, cliente com o usuário $U.
FIM
