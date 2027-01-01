#!/bin/bash
# ==============================================
# Approval App - Restore Script
# ==============================================
# Purpose: Restore database and/or uploads from backup
# Usage: ./restore.sh <db_backup.sql> [uploads_backup.tar.gz]
# Examples:
#   ./restore.sh backups/db_20260214_120000.sql
#   ./restore.sh backups/db_20260214_120000.sql backups/uploads_20260214_120000.tar.gz
# ==============================================

set -eo pipefail
umask 077

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [ -f "$SCRIPT_DIR/../docker-compose.prod.yml" ]; then
    PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
elif [ -f "$SCRIPT_DIR/docker-compose.prod.yml" ]; then
    PROJECT_ROOT="$SCRIPT_DIR"
else
    echo 'Cannot locate docker-compose.prod.yml' >&2
    exit 1
fi

ENV_FILE="$PROJECT_ROOT/.env.production"
PROD_COMPOSE_FILE="$PROJECT_ROOT/docker-compose.prod.yml"
DB_CONTAINER="${DB_CONTAINER:-approval-db}"
APP_CONTAINER="${APP_CONTAINER:-approval-app}"
POSTGRES_USER_VALUE="${POSTGRES_USER:-postgres}"
POSTGRES_DB_VALUE="${POSTGRES_DB:-app_db}"

# Resolve production Compose settings and database identity the same way as deployment.
DEPLOY_ROOT="$PROJECT_ROOT"
source "$PROJECT_ROOT/scripts/lib/deploy-common.sh"

db_exec() {
    if [ "$USE_DB_CONTAINER" = yes ]; then
        docker exec -i "$DB_CONTAINER" "$@"
    else
        compose_prod exec -T db "$@"
    fi
}

resolve_uploads_volume() {
    local mounts volume
    if mounts="$(docker inspect --type container -f '{{range .Mounts}}{{.Name}} {{.Destination}}{{"\n"}}{{end}}' "$APP_CONTAINER" 2>/dev/null)"; then
        volume="$(printf '%s\n' "$mounts" | awk '$2 == "/app/uploads" || $2 == "/app/public/uploads" {print $1}')"
    else
        volume="$(docker volume ls --filter label=com.docker.compose.project=approval-app \
            --filter label=com.docker.compose.volume=uploads_data --format '{{.Name}}')" || return 1
    fi
    if [[ ! "$volume" =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]*$ ]]; then
        echo "Cannot identify a unique named uploads volume for approval-app" >&2
        return 1
    fi
    printf '%s\n' "$volume"
}

# Stage on the same filesystem so cutover and rollback use renames. A previous
# interrupted restore must be recovered before another one can claim this path.
uploads_step() {
    # Docker would otherwise create an empty volume if the selected one vanished.
    docker volume inspect "$UPLOADS_VOLUME" >/dev/null || return 1
    docker run --rm --pull=never -i -v "$UPLOADS_VOLUME:/data" -w /data alpine:latest sh -ec '
        stage=.approval-restore
        move_files() {
            for item in "$1"/* "$1"/.[!.]* "$1"/..?*; do
                [ -e "$item" ] || [ -L "$item" ] || continue
                [ "$item" != "./$stage" ] || continue
                mv "$item" "$2/"
            done
        }
        case "$1" in
            stage)
                mkdir -m 700 "$stage"
                trap "rm -rf $stage" EXIT
                mkdir "$stage/incoming" "$stage/previous"
                tar -xzf - -C "$stage/incoming"
                [ ! -e "$stage/incoming/$stage" ] && [ ! -L "$stage/incoming/$stage" ] || exit 1
                trap - EXIT
                ;;
            activate)
                move_files . "$stage/previous"
                mkdir "$stage/activating"
                move_files "$stage/incoming" .
                ;;
            rollback)
                if [ -d "$stage/activating" ]; then
                    move_files . "$stage/incoming"
                fi
                move_files "$stage/previous" .
                rm -rf "$stage"
                ;;
            finish) rm -rf "$stage" ;;
        esac
    ' sh "$1"
}

cleanup() {
    if [ "$UPLOADS_STAGED" = yes ]; then
        uploads_step rollback </dev/null || echo "Uploads rollback failed. Keep writers stopped and recover .approval-restore on $UPLOADS_VOLUME." >&2
    fi
    if [ "$TRIAL_CREATED" = yes ]; then
        db_exec dropdb -U "$POSTGRES_USER_VALUE" "$TRIAL_DB" || echo "Could not remove temporary database $TRIAL_DB" >&2
    fi
    rm -rf "$WORK_DIR"
}

# Check arguments
if [ $# -eq 0 ]; then
    echo "============================================"
    echo "  Approval App - Restore"
    echo "============================================"
    echo ""
    echo -e "${RED}✗ ERROR: No backup file specified${NC}"
    echo ""
    echo "Usage: $0 <db_backup.sql> [uploads_backup.tar.gz]"
    echo ""
    echo "Examples:"
    echo "  $0 backups/db_20260214_120000.sql"
    echo "  $0 backups/db_20260214_120000.sql backups/uploads_20260214_120000.tar.gz"
    echo ""
    echo "Available backups:"
    echo ""
    echo "Database backups:"
    find "$PROJECT_ROOT/backups" -maxdepth 1 -name 'db_*.sql' -type f -size +0 -print 2>/dev/null | xargs -r ls -1ht || echo "  (none found)"
    echo ""
    echo "Uploads backups:"
    ls -1ht "$PROJECT_ROOT"/backups/uploads_*.tar.gz 2>/dev/null || echo "  (none found)"
    echo ""
    exit 1
fi

DB_BACKUP="$1"
UPLOADS_BACKUP="${2:-}"

echo "============================================"
echo "  Approval App - Restore"
echo "============================================"
echo ""

# Validate database backup file
if [ ! -f "$DB_BACKUP" ]; then
    echo -e "${RED}✗ ERROR: Database backup file not found: $DB_BACKUP${NC}"
    exit 1
fi

echo -e "${BLUE}[1/4]${NC} Validating database backup: $DB_BACKUP"
if [ -f "$ENV_FILE" ]; then
    identity="$(postgres_identity)"
    POSTGRES_USER_VALUE="${identity%%$'\n'*}"
    POSTGRES_DB_VALUE="${identity#*$'\n'}"
elif [[ "$POSTGRES_DB_VALUE" == *=* || "$POSTGRES_DB_VALUE" == postgres://* || "$POSTGRES_DB_VALUE" == postgresql://* ]]; then
    echo 'POSTGRES_DB must be a literal database name' >&2
    exit 1
fi

TRIAL_CREATED=no
UPLOADS_STAGED=no
WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/approval-restore.XXXXXXXX")"
trap cleanup EXIT

# Rehearse and restore exactly the same plain pg_dump bytes from backup.sh.
cat <"$DB_BACKUP" >"$WORK_DIR/backup.sql"
if ! grep -qx -- '-- PostgreSQL database dump' "$WORK_DIR/backup.sql" ||
   ! grep -qx -- '-- PostgreSQL database dump complete' "$WORK_DIR/backup.sql" ||
   grep -Eiq '^[[:space:]]*\\(connect|c)[[:space:]]' "$WORK_DIR/backup.sql"; then
    echo "Expected a complete plain PostgreSQL dump without reconnects" >&2
    exit 1
fi
# The guard disappears on an early commit. Only a complete stdin stream adds
# the column checked by the final command, even if Docker closes stdin early.
printf '\nALTER TABLE pg_temp.restore_guard ADD COLUMN finished boolean;\n' >>"$WORK_DIR/backup.sql"
if [ -n "$UPLOADS_BACKUP" ]; then
    if [ ! -s "$UPLOADS_BACKUP" ] || [ ! -f "$UPLOADS_BACKUP" ]; then
        echo "Uploads backup file missing or empty: $UPLOADS_BACKUP" >&2
        exit 1
    fi
    cat <"$UPLOADS_BACKUP" >"$WORK_DIR/uploads.tar.gz"
    gzip -t <"$WORK_DIR/uploads.tar.gz"
    UPLOADS_VOLUME="$(resolve_uploads_volume)"
    echo "Uploads volume to replace: $UPLOADS_VOLUME"
fi

# Start only the production database when its container is absent.
USE_DB_CONTAINER=yes
if ! docker ps --format '{{.Names}}' | grep -Fx "$DB_CONTAINER" >/dev/null; then
    USE_DB_CONTAINER=no
    echo -e "${YELLOW}⚠ WARNING: The database container is not running${NC}"
    echo "Starting the production database for restore..."
    compose_prod up -d db
    echo "Waiting for database to be ready..."
    sleep "${RESTORE_WAIT_SECONDS:-10}"
fi

# ==============================================
# Confirmation Prompt
# ==============================================
echo -e "${YELLOW}⚠ WARNING: This will REPLACE database $POSTGRES_DB_VALUE as $POSTGRES_USER_VALUE. Keep writers stopped!${NC}"
echo ""
read -p "Are you sure you want to restore from $DB_BACKUP? (yes/no): " -r
echo ""

if [[ ! $REPLY =~ ^[Yy][Ee][Ss]$ ]]; then
    echo "Restore cancelled."
    exit 0
fi

# ==============================================
# 1. Restore Database
# ==============================================
echo -e "${BLUE}[2/4]${NC} Checking the backup in a temporary database..."
TRIAL_DB="approval_restore_$$_$RANDOM"
db_exec createdb -U "$POSTGRES_USER_VALUE" --template=template0 "$TRIAL_DB"
TRIAL_CREATED=yes

# pg_dump resets search_path. Verify the application tables inside the same
# transaction as the import, so a missing table also rolls back the schema drop.
VERIFY_SQL='SELECT finished FROM pg_temp.restore_guard LIMIT 0;
SELECT id FROM public.requests LIMIT 0;
SELECT id FROM public.solutions LIMIT 0;
SELECT id FROM public.file_attachments LIMIT 0;
SELECT count(*) FROM public.users;'
restore_database() {
    local target="$1"
    shift
    db_exec psql -X -qAt -U "$POSTGRES_USER_VALUE" -d "$target" -v ON_ERROR_STOP=1 \
        --single-transaction -c 'CREATE TEMP TABLE restore_guard () ON COMMIT DROP;' \
        "$@" -f - -c "$VERIFY_SQL" <"$WORK_DIR/backup.sql" | tail -n 1
}

trial_users="$(restore_database "$TRIAL_DB")"
if [[ ! "$trial_users" =~ ^[0-9]+$ ]]; then
    echo 'Could not verify restored users in the temporary database' >&2
    exit 1
fi
db_exec dropdb -U "$POSTGRES_USER_VALUE" "$TRIAL_DB"
TRIAL_CREATED=no

echo -e "${BLUE}[3/4]${NC} Restoring verified backup..."
if [ -n "$UPLOADS_BACKUP" ]; then
    uploads_step stage <"$WORK_DIR/uploads.tar.gz"
    UPLOADS_STAGED=yes
    uploads_step activate </dev/null
fi

# Until this commits, any error restores the previous uploads via the EXIT trap.
RESTORED_USERS="$(restore_database "$POSTGRES_DB_VALUE" -c 'drop schema public cascade; create schema public;')"
UPLOADS_STAGED=no
if [ -n "$UPLOADS_BACKUP" ]; then
    uploads_step finish </dev/null
fi
echo "Restored users: $RESTORED_USERS"
if [ "$RESTORED_USERS" = "0" ]; then
    echo -e "${YELLOW}⚠ WARNING: Restored database has 0 users${NC}"
fi

# ==============================================
# 3. Restart Application Services
# ==============================================
echo -e "${BLUE}[4/4]${NC} Restarting application services..."

# Restart app container to ensure clean state
if docker ps --format '{{.Names}}' | grep -Fx "$APP_CONTAINER" >/dev/null; then
    docker restart "$APP_CONTAINER" >/dev/null
else
    compose_prod restart app
fi

echo -e "${GREEN}✓ Application services restarted${NC}"

# ==============================================
# Summary
# ==============================================
echo ""
echo "============================================"
echo -e "${GREEN}✓ Restore Complete!${NC}"
echo "============================================"
echo ""
echo "Restored from:"
echo "  - Database: $DB_BACKUP"
if [ -n "$UPLOADS_BACKUP" ]; then
    echo "  - Uploads: $UPLOADS_BACKUP"
fi
echo ""
echo "Application is restarting..."
echo "Check logs with: docker compose -p approval-app --env-file '$ENV_FILE' -f '$PROD_COMPOSE_FILE' logs -f app"
echo ""
echo "Visit: http://localhost:3000"
echo ""
