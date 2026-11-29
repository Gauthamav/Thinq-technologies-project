#!/bin/sh
set -eu
key=/data/db/.thinq-replica-key
if [ ! -s "$key" ]; then
  (umask 077; openssl rand -base64 756 > "$key")
fi
chown mongodb:mongodb "$key"
chmod 400 "$key"
exec docker-entrypoint.sh mongod --replSet rs0 --bind_ip_all --keyFile "$key" --auth
