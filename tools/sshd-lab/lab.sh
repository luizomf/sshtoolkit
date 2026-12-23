#!/bin/bash
# Runs inside the container: starts sshd with each /lab/*.sshd_config, logs in with
# the generated key and client config, and prints "file: result" for each one.
set -u
useradd --create-home --shell /bin/bash student
echo 'student:lab-password' | chpasswd
install -d -m 700 -o student ~student/.ssh
install -m 600 -o student /lab/key.pub ~student/.ssh/authorized_keys
install -d -m 700 ~/.ssh
install -m 600 /lab/key ~/.ssh/lab_key
install -m 600 /lab/ssh_config ~/.ssh/config
printf '#!/bin/sh\necho lab-password\n' > /usr/local/bin/askpass && chmod +x /usr/local/bin/askpass
mkdir -p /run/sshd && rm -f /run/nologin && ssh-keygen -A > /dev/null
sshd=$(command -v sshd || echo /usr/sbin/sshd)

read -r _ fingerprint _ < <(ssh-keygen -lf /lab/key.pub)
if [ "$fingerprint" = "$(cat /lab/fingerprint)" ]; then echo 'fingerprint: right'; else echo 'fingerprint: wrong'; fi

yes_no() { if "$@" > /dev/null 2>&1 < /dev/null; then echo yes; else echo no; fi; }
password_login() {
  SSH_ASKPASS=/usr/local/bin/askpass SSH_ASKPASS_REQUIRE=force \
    setsid -w ssh -o PubkeyAuthentication=no -o NumberOfPasswordPrompts=1 lab true
}
copy() { echo content > /tmp/sent; rm -f /tmp/received; scp -o BatchMode=yes /tmp/sent lab:/tmp/received && cmp /tmp/sent /tmp/received; }

for file in /lab/*.sshd_config; do
  name=$(basename "$file" .sshd_config)
  cp "$file" /etc/ssh/sshd_config
  if ! "$sshd" -t; then echo "$name: invalid"; continue; fi
  "$sshd" -D -e 2> "/tmp/$name.log" & server=$!
  for _ in $(seq 50); do (exec 3<> /dev/tcp/127.0.0.1/22) 2> /dev/null && break; sleep 0.1; done
  echo "$name: key=$(yes_no ssh -o BatchMode=yes lab true) password=$(yes_no password_login) scp=$(yes_no copy)"
  kill "$server"; wait "$server" 2> /dev/null
done
