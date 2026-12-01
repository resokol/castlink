#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

ROOT="${CASTLINK_ROOT:-/opt/studiolink}"
COMPOSE_FILE="${CASTLINK_COMPOSE_FILE:-$ROOT/infrastructure/production/docker-compose.yml}"
BACKUP="${1:-}"
CONFIRM="${2:-}"

if [[ -z "$BACKUP" || "$CONFIRM" != "--confirm-replace" ]]; then
  echo "usage: $0 <backup.dump> --confirm-replace" >&2
  exit 2
fi
if [[ ! -s "$BACKUP" ]]; then
  echo "backup not found or empty: $BACKUP" >&2
  exit 2
fi

# Restore the same bytes that were checked, even if the operator moves the archive.
snapshot="$(mktemp)"
trap 'rm -f -- "$snapshot"' EXIT
cat -- "$BACKUP" > "$snapshot"
if [[ -f "$BACKUP.sha256" ]]; then
  read -r expected _ < "$BACKUP.sha256"
  actual="$(sha256sum < "$snapshot")"
  if [[ ! "$expected" =~ ^[0-9a-f]{64}$ || "$expected" != "${actual%% *}" ]]; then
    echo "PostgreSQL backup checksum does not match the selected archive" >&2
    exit 1
  fi
fi

running="$(docker inspect studiolink-web --format '{{.State.Running}}' 2>/dev/null || true)"
if [[ "$running" == "true" ]]; then
  echo "refusing restore while studiolink-web is running; stop web first" >&2
  exit 3
fi
expected_id="${STUDIOLINK_INSTALLATION_ID:-}"
if [[ -n "$expected_id" && ! "$expected_id" =~ ^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$ ]]; then
  echo "Invalid expected PostgreSQL installation UUID" >&2
  exit 2
fi
suffix="${snapshot##*.}"
if [[ ! "$suffix" =~ ^[A-Za-z0-9]+$ ]]; then
  echo "Could not generate a private recovery name" >&2
  exit 2
fi

restore_script="$(cat <<'SCRIPT'
  set -eu
  export LC_ALL=C
  : "${POSTGRES_USER:?POSTGRES_USER is required}"
  : "${POSTGRES_DB:?POSTGRES_DB is required}"
  candidate="castlink_restore_$1"
  previous="castlink_previous_$1"
  expected_id="$2"
  sql() { psql -X -qAt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$1" -c "$2"; }
  destination_oid=$(psql -X -qAt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres -v destination="$POSTGRES_DB" <<\SQL
SELECT coalesce((SELECT oid::text FROM pg_database WHERE datname = :'destination'), '0');
SQL
  )

  createdb -T template0 -U "$POSTGRES_USER" -- "$candidate"
  cleanup() { dropdb --if-exists -U "$POSTGRES_USER" -- "$candidate" >/dev/null; }
  trap cleanup EXIT
  pg_restore --single-transaction --exit-on-error --no-owner --no-acl -U "$POSTGRES_USER" -d "$candidate"

  catalogs="SELECT to_regclass('public.castlink_installations') IS NOT NULL
    OR to_regclass('public.castlink_schema_migrations') IS NOT NULL
    OR to_regclass('public.castlink_rooms') IS NOT NULL
    OR to_regclass('public.castlink_server_staff_access') IS NOT NULL
    OR to_regclass('public.castlink_caster_slots') IS NOT NULL
    OR to_regclass('public.castlink_guest_admissions') IS NOT NULL"
  control_catalog="SELECT exists (SELECT 1 FROM pg_namespace WHERE nspname = 'castlink_control')"
  app_archive=$(sql "$candidate" "$catalogs")
  target_app=f
  target_control=f
  if test "$destination_oid" != 0; then
    target_app=$(sql "$POSTGRES_DB" "$catalogs")
    target_control=$(sql "$POSTGRES_DB" "$control_catalog")
  fi
  if test "$target_app" = t; then
    count=$(sql "$POSTGRES_DB" "SELECT count(*) FROM public.castlink_installations")
    if test "$count" -gt 1; then echo "PostgreSQL target has an ambiguous installation scope" >&2; exit 1; fi
    if test "$count" -eq 1; then
      live_id=$(sql "$POSTGRES_DB" "SELECT installation_id FROM public.castlink_installations")
      if test -n "$expected_id" && test "$(printf "%s" "$expected_id" | tr A-F a-f)" != "$live_id"; then
        echo "Expected UUID does not match the current PostgreSQL installation" >&2
        exit 1
      fi
      expected_id="$live_id"
    fi
  fi
  if test "$target_app" = t && test "$app_archive" != t; then
    echo "Backup does not contain the PostgreSQL application schema" >&2
    exit 1
  fi
  if test "$app_archive" = t || test -n "$expected_id"; then
    if test -z "$expected_id"; then
      echo "Set STUDIOLINK_INSTALLATION_ID to the trusted installation UUID before restoring to a clean target" >&2
      exit 1
    fi
    schema_ok=$(sql "$candidate" "SELECT array_agg(version ORDER BY version) = ARRAY[1,2,3,4,5,6]
      FROM public.castlink_schema_migrations")
    if test "$schema_ok" != t; then echo "Backup needs a compatible PostgreSQL schema ledger" >&2; exit 1; fi
    # Verify the persisted room, slot, and admission schema against the current runtime fields.
    sql "$candidate" "SELECT installation_id, created_at FROM public.castlink_installations LIMIT 0"
    sql "$candidate" "SELECT version, applied_at FROM public.castlink_schema_migrations LIMIT 0"
    sql "$candidate" "SELECT installation_id, studio_id, name, sort_order, studio_only, created_at, updated_at, creator_access_id,
      slot_association_id, studio_password_hash, diagnostic_creation_id, diagnostic_revision, password_hash,
      password_ciphertext, transfer_room_id, admin_access_version, guest_invite_version, viewer_access_version,
      output_access_version FROM public.castlink_rooms LIMIT 0"
    sql "$candidate" "SELECT installation_id,scope,state FROM public.castlink_server_staff_access LIMIT 0"
    sql "$candidate" "SELECT installation_id,scope,state FROM public.castlink_caster_slots LIMIT 0"
    sql "$candidate" "SELECT installation_id,scope,state FROM public.castlink_guest_admissions LIMIT 0"
    matched=$(psql -X -qAt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$candidate" -v identity="$expected_id" <<\SQL
SELECT (SELECT COUNT(*) = 1 AND COALESCE(BOOL_AND(installation_id = :'identity'::uuid), false)
        FROM public.castlink_installations)
   AND NOT EXISTS (SELECT 1 FROM public.castlink_rooms WHERE installation_id <> :'identity'::uuid)
   AND NOT EXISTS (SELECT 1 FROM public.castlink_server_staff_access WHERE installation_id <> :'identity'::uuid)
   AND NOT EXISTS (SELECT 1 FROM public.castlink_caster_slots WHERE installation_id <> :'identity'::uuid)
   AND NOT EXISTS (SELECT 1 FROM public.castlink_guest_admissions WHERE installation_id <> :'identity'::uuid);
SQL
    )
    if test "$matched" != t; then
      echo "Backup belongs to another or ambiguous PostgreSQL installation" >&2
      exit 1
    fi
  fi
  archive_control=$(sql "$candidate" "$control_catalog")
  if test "$target_control" = t && test "$archive_control" != t; then
    echo "Backup does not contain the current PostgreSQL control schema" >&2
    exit 1
  fi
  if test "$archive_control" = t && test "$app_archive" != t; then
    echo "Control-plane-only PostgreSQL recovery needs a verified topology-specific backup procedure" >&2
    exit 1
  fi
  if test "$archive_control" = t; then
    # The combined Standalone database must retain the control-plane fields
    # used by node admission, room routing, assignments and platform access.
    sql "$candidate" "SELECT account_id,email,display_name,created_at FROM castlink_control.accounts LIMIT 0"
    sql "$candidate" "SELECT organization_id,name,created_at FROM castlink_control.organizations LIMIT 0"
    sql "$candidate" "SELECT organization_id,account_id,role FROM castlink_control.organization_members LIMIT 0"
    sql "$candidate" "SELECT node_id,name,region,node_type,endpoint,state,health,last_seen_at,max_active_studios,
      max_participants,max_video_tracks,active_studios,active_participants,active_video_tracks,network_out_mbps,cpu_load,
      memory_load,created_at,updated_at,operational_revision,applied_revision,applied_at FROM castlink_control.nodes LIMIT 0"
    sql "$candidate" "SELECT studio_id,organization_id,name,assignment_mode,assigned_node_id,broadcast_state,
      owner_access_version,created_at,updated_at FROM castlink_control.studios LIMIT 0"
    sql "$candidate" "SELECT room_id,studio_id,name,settings,created_at,updated_at FROM castlink_control.rooms LIMIT 0"
    sql "$candidate" "SELECT access_key,access_version,updated_at FROM castlink_control.platform_access LIMIT 0"
    sql "$candidate" "SELECT token_hash,kind,principal_id,issued_by,access_version,expires_at,consumed_at,created_at
      FROM castlink_control.platform_credentials LIMIT 0"
    sql "$candidate" "SELECT node_id,media_room,identity,expires_at,created_at FROM castlink_control.participant_blocks LIMIT 0"
  fi

  psql -X -qAt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres -v destination="$POSTGRES_DB" \
    -v expected_oid="$destination_oid" -v candidate="$candidate" -v previous="$previous" <<\SQL
BEGIN;
SELECT pg_advisory_xact_lock(hashtext('castlink manual restore:' || :'destination'));
SELECT 1 / (coalesce((SELECT oid::text FROM pg_database WHERE datname = :'destination'), '0') = :'expected_oid')::int AS target_unchanged \gset
SELECT format('ALTER DATABASE %I RENAME TO %I', :'destination', :'previous')
 WHERE :'expected_oid' <> '0' \gexec
ALTER DATABASE :"candidate" RENAME TO :"destination";
COMMIT;
SQL
  trap - EXIT
  if test "$destination_oid" != 0; then printf "Previous database retained as: %s\\n" "$previous"; fi
SCRIPT
)"
docker compose -f "$COMPOSE_FILE" exec -T postgres sh -lc "$restore_script" sh "$suffix" "$expected_id" < "$snapshot"

echo "PostgreSQL restore complete."
echo "Start web and verify /api/version, /api/health and tenant room access."
