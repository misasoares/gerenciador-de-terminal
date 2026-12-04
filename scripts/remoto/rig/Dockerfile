# Bancada da máquina remota: Linux arm64 com sshd, usuário gt e só as bibliotecas do .deb do app.
# O que faltar aqui para o daemon subir é resultado da validação (vai para o preparar-maquina.sh).
FROM node:22-bookworm
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update -qq \
 && apt-get install -y -qq openssh-server python3 make g++ rsync \
      libgtk-3-0 libnotify4 libnss3 libxss1 libxtst6 xdg-utils libatspi2.0-0 libuuid1 libsecret-1-0 libasound2 \
      git netcat-openbsd procps >/dev/null \
 && rm -rf /var/lib/apt/lists/*
RUN useradd -m -s /bin/bash gt \
 && mkdir -p /run/sshd /home/gt/.ssh && chmod 700 /home/gt/.ssh && chown gt:gt /home/gt/.ssh \
 && ssh-keygen -A \
 && printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\nPermitRootLogin no\nAllowUsers gt\n' > /etc/ssh/sshd_config.d/gt-rig.conf
# a chave pública chega montada em /chave.pub; o sshd fica em primeiro plano
CMD ["sh", "-c", "install -o gt -g gt -m 600 /chave.pub /home/gt/.ssh/authorized_keys && exec /usr/sbin/sshd -D -e"]
