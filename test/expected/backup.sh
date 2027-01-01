#!/bin/sh
# Daily backup of the database and the installation directory (keys).
# Run one now:  docker compose ... run --rm backup now
set -eu

target=/backups
umask 077

backup() {
  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  work="$target/.partial-$stamp"
  mkdir -p "$work"
  # Kept apart from the dump: whoever holds both can read every stored secret.
  mkdir -p "$target/database" "$target/installation"
  if pg_dump --format=custom --no-owner --file="$work/database.dump" "$RAYNO_DATABASE_URL" \
    && pg_restore --list "$work/database.dump" >/dev/null \
    && tar -czf "$work/installation.tar.gz" -C /installation .; then
    mv "$work/database.dump" "$target/database/rayno-$stamp.dump"
    mv "$work/installation.tar.gz" "$target/installation/rayno-$stamp.tar.gz"
    printf '%s\n' "${RAYNO_VERSION:-unknown}" >"$target/database/rayno-$stamp.version"
    rmdir "$work"
    # Old copies go only after a new one exists, so a failing backup never empties the folder.
    find "$target/database" "$target/installation" -type f -name 'rayno-*' \
      -mtime "+$RAYNO_BACKUP_KEEP_DAYS" -delete
    date -u +%s >"$target/last-success"
    echo "Backup finished: $stamp"
  else
    rm -rf "$work"
    echo "BACKUP FAILED: $stamp" >&2
    return 1
  fi
}

case "${RAYNO_BACKUP_HOUR_UTC:-}" in
  [0-9] | 1[0-9] | 2[0-3]) ;;
  *) echo "RAYNO_BACKUP_HOUR_UTC must be 0-23" >&2; exit 1 ;;
esac
case "${RAYNO_BACKUP_KEEP_DAYS:-}" in
  '' | *[!0-9]* | 0) echo "RAYNO_BACKUP_KEEP_DAYS must be a positive number" >&2; exit 1 ;;
esac

if [ "${1:-}" = now ]; then
  backup
  exit
fi

while :; do
  now=$(date -u +%s)
  next=$((now / 86400 * 86400 + RAYNO_BACKUP_HOUR_UTC * 3600))
  [ "$next" -gt "$now" ] || next=$((next + 86400))
  sleep $((next - now))
  backup || true
done
