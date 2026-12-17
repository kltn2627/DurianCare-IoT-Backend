#!/usr/bin/env bash
# Nightly backup of PostgreSQL, MongoDB and uploaded files into /var/backups/duriancare, keeping the last 7 days.
#   sudo ./infrastructure/deploy/backup.sh
# Cron (daily 02:30):  30 2 * * * /opt/duriancare/infrastructure/deploy/backup.sh >> /var/log/duriancare-backup.log 2>&1
# Restore: see docs/DEPLOY_VPS.md ("Sao lưu và khôi phục").
set -euo pipefail
cd "$(dirname "$0")/.."
BACKUP_DIR="${BACKUP_DIR:-/var/backups/duriancare}"
KEEP_DAYS="${KEEP_DAYS:-7}"
stamp="$(date +%Y%m%d-%H%M%S)"
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

echo "[$stamp] PostgreSQL"
docker exec duriancare-postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$BACKUP_DIR/postgres-$stamp.dump"

echo "[$stamp] MongoDB"
docker exec duriancare-mongodb sh -c 'mongodump --quiet --archive --gzip -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin' \
  > "$BACKUP_DIR/mongo-$stamp.archive.gz"

echo "[$stamp] Uploaded files (engineer certificates, covers, community media)"
docker cp duriancare-auth-service:/app/uploads - | gzip > "$BACKUP_DIR/uploads-$stamp.tar.gz"

find "$BACKUP_DIR" -type f \( -name 'postgres-*.dump' -o -name 'mongo-*.archive.gz' -o -name 'uploads-*.tar.gz' \) -mtime +"$KEEP_DAYS" -delete
echo "[$stamp] Done: $(du -sh "$BACKUP_DIR" | cut -f1) in $BACKUP_DIR"
