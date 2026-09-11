#!/usr/bin/env bash
set -euo pipefail

umask 077

readonly __database='lua_aegis'
readonly __backup_dir='/var/lib/lua-aegis-postgres-backups'
readonly __lock_file='/run/lock/lua-aegis-postgres-backup.lock'
readonly __timestamp="$(date -u +'%Y%m%dT%H%M%SZ')"
readonly __final_dump="${__backup_dir}/lua_aegis_${__timestamp}.dump"
readonly __final_hash="${__final_dump}.sha256"
readonly __final_encrypted="${__final_dump}.gpg"
readonly __final_encrypted_hash="${__final_encrypted}.sha256"

mkdir -p -- "${__backup_dir}"
chmod 0700 -- "${__backup_dir}"

exec 9>"${__lock_file}"
flock -n 9 || {
  echo '[ - POSTGRES BACKUP - ] another backup is already running'
  exit 0
}

__temporary_dump="$(mktemp --tmpdir="${__backup_dir}" '.lua_aegis_XXXXXX.dump')"
__temporary_encrypted="${__temporary_dump}.gpg"
__gpg_home="$(mktemp -d --tmpdir='/tmp' 'lua-aegis-gpg-XXXXXX')"
chmod 0700 -- "${__gpg_home}"

cleanup() {
  rm -f -- "${__temporary_dump}" "${__temporary_encrypted}"
  rm -rf -- "${__gpg_home}"
}
trap cleanup EXIT

pg_dump \
  --dbname="${__database}" \
  --format=custom \
  --compress=6 \
  --file="${__temporary_dump}"

pg_restore --list "${__temporary_dump}" >/dev/null
chmod 0600 -- "${__temporary_dump}"
mv -- "${__temporary_dump}" "${__final_dump}"
sha256sum "${__final_dump}" >"${__final_hash}"
chmod 0600 -- "${__final_hash}"

gpg \
  --batch \
  --yes \
  --homedir "${__gpg_home}" \
  --pinentry-mode loopback \
  --passphrase-file "${CREDENTIALS_DIRECTORY}/backup-key" \
  --symmetric \
  --cipher-algo AES256 \
  --force-aead \
  --aead-algo OCB \
  --digest-algo SHA512 \
  --s2k-digest-algo SHA512 \
  --s2k-mode 3 \
  --s2k-count 65011712 \
  --compress-algo none \
  --output "${__temporary_encrypted}" \
  "${__final_dump}"

gpg \
  --batch \
  --yes \
  --homedir "${__gpg_home}" \
  --pinentry-mode loopback \
  --passphrase-file "${CREDENTIALS_DIRECTORY}/backup-key" \
  --decrypt \
  --output /dev/null \
  "${__temporary_encrypted}"

chmod 0600 -- "${__temporary_encrypted}"
mv -- "${__temporary_encrypted}" "${__final_encrypted}"
sha256sum "${__final_encrypted}" >"${__final_encrypted_hash}"
chmod 0600 -- "${__final_encrypted_hash}"

/usr/bin/node /usr/local/lib/lua-aegis/postgres_backup_upload.mjs "${__final_encrypted}"

find "${__backup_dir}" -maxdepth 1 -type f \
  \( -name 'lua_aegis_*.dump' -o -name 'lua_aegis_*.dump.sha256' \
     -o -name 'lua_aegis_*.dump.gpg' -o -name 'lua_aegis_*.dump.gpg.sha256' \) \
  -mtime +35 -delete

trap - EXIT
echo "[ - POSTGRES BACKUP - ] verified and uploaded ${__final_dump}"
