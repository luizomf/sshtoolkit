#!/usr/bin/env bash
# Aplica o sshd_config gerado pelo SSH Toolkit neste servidor.
# Uso: sudo bash apply-sshd.sh
#
# Mantenha a sessão SSH atual aberta até conseguir entrar por outra: ela é a sua
# volta se algo der errado.
set -euo pipefail

novo=sshd_config
atual=/etc/ssh/sshd_config
backup="$atual.bak-$(date +%Y%m%d-%H%M%S)"

parar() {
  echo "ERRO: $1" >&2
  echo "Nada foi alterado." >&2
  exit 1
}

confirmar() {
  echo "ATENÇÃO: $1" >&2
  read -r -p "Continuar mesmo assim? Digite sim: " resposta || resposta=
  [ "$resposta" = sim ] || parar "Cancelado."
}

reiniciar() {
  if command -v systemctl > /dev/null; then
    systemctl daemon-reload
    if systemctl is-active --quiet ssh.socket; then
      # Ubuntu 22.10 ou mais novo: quem escuta a porta é o ssh.socket.
      systemctl stop ssh.socket ssh.service
      systemctl start ssh.socket
    elif systemctl cat ssh.service > /dev/null 2>&1; then
      systemctl restart ssh.service # Debian e Ubuntu
    else
      systemctl restart sshd.service # Fedora, RHEL, Arch
    fi
  elif command -v launchctl > /dev/null; then
    launchctl kickstart -k system/com.openssh.sshd
  else
    service sshd restart
  fi
}

[ "$(id -u)" -eq 0 ] || parar "Execute com: sudo bash apply-sshd.sh"
[ -f "$novo" ] || parar "Não achei o arquivo $novo nesta pasta."

# 1. Testa o arquivo novo antes de mexer no que está valendo.
sshd=$(command -v sshd || echo /usr/sbin/sshd)
if [ -d /run ]; then mkdir -p /run/sshd; fi
"$sshd" -t -f "$novo" || parar "O sshd recusou o arquivo novo (motivo acima)."

# 2. Confere se você ainda entra depois.
efetiva=$("$sshd" -T -f "$novo") || parar "Não consegui ler a configuração efetiva do sshd."
valor() { sed -n "s/^$1 //Ip" <<< "$efetiva" | sed -n 1p; }
root=$(valor permitrootlogin) senha=$(valor passwordauthentication) porta=$(valor port)
[ -n "$root" ] && [ -n "$senha" ] && [ -n "$porta" ] || parar "O sshd -T não mostrou o que eu precisava conferir."
usuario=${SUDO_USER:-root}
casa=$(eval echo "~$usuario")
if [ "$usuario" = root ] && [ "$root" = no ]; then
  confirmar "Você está como root, e esta configuração proíbe o login do root. Antes, crie outro usuário com sudo e com a sua chave."
elif [ "$senha" = no ] && [ ! -s "$casa/.ssh/authorized_keys" ]; then
  confirmar "Esta configuração só aceita chave, e $usuario não tem nenhuma em $casa/.ssh/authorized_keys. Antes, rode ssh-copy-id no seu computador."
fi

# 3. Aplica, e volta sozinho se o serviço não subir.
cp -p "$atual" "$backup"
cat "$novo" > "$atual"
if ! reiniciar; then
  cat "$backup" > "$atual"
  reiniciar || true
  echo "ERRO: o serviço não reiniciou. A configuração anterior voltou." >&2
  exit 1
fi

echo "Pronto. Cópia da configuração anterior: $backup"
echo "Agora, SEM fechar esta sessão, teste em outro terminal:"
echo "  ssh -p $porta $usuario@<servidor>"
[ "$porta" = 22 ] || echo "Se não conectar, libere a porta $porta no firewall (e no SELinux, se houver)."
echo "Para desfazer: sudo cp $backup $atual e reinicie o serviço."
