#!/usr/bin/env bash
set -Eeuo pipefail

ROOT="${CASTLINK_ROOT:-/opt/studiolink}"
COMPOSE_FILE="${CASTLINK_COMPOSE_FILE:-$ROOT/infrastructure/production/docker-compose.yml}"
BACKUP="${1:-}"

if [[ -z "$BACKUP" ]]; then
  echo "usage: $0 <pre-update-backup-directory>" >&2
  exit 2
fi

IMAGE_FILE="$BACKUP/previous-web-image.txt"
if [[ ! -s "$IMAGE_FILE" ]]; then
  echo "previous image record not found: $IMAGE_FILE" >&2
  exit 2
fi

OLD_IMAGE="$(tr -d '\r\n' < "$IMAGE_FILE")"
if [[ -z "$OLD_IMAGE" ]]; then
  echo "previous image record is empty" >&2
  exit 2
fi

cd "$ROOT"
LOCK="$ROOT/.castlink-production-update.lock"
if [[ -L "$LOCK" ]]; then echo 'refusing symlink update lock' >&2; exit 2; fi
exec {operation_lock}>>"$LOCK"
if ! flock -n "$operation_lock"; then echo 'another production update or rollback is running' >&2; exit 2; fi
export CASTLINK_WEB_IMAGE="$OLD_IMAGE"
rollback_id="$(docker image inspect "$OLD_IMAGE" --format '{{.Id}}')"
current_image="$(docker inspect studiolink-web --format '{{.Config.Image}}' 2>/dev/null || true)"
current_id="$(docker inspect studiolink-web --format '{{.Image}}' 2>/dev/null || true)"
previous_build=()
if [[ -n "$current_image" && -n "$current_id" ]] && observed="$(node scripts/production-image-retention.mjs observe --root "$ROOT" --scope "$COMPOSE_FILE" --image "$current_image" --identity "$current_id" 2>/dev/null)" && [[ -n "$observed" ]]; then
  previous_build=(--previous "$observed")
fi
pending_roots=()
if [[ "$current_image" =~ ^castlink-easy-web:[a-f0-9]{40}$ && "$current_id" =~ ^sha256:[a-f0-9]{64}$ ]]; then
  pending_roots=(--pending "$current_image"$'\t'"$current_id")
fi
if ! node scripts/production-image-retention.mjs begin --root "$ROOT" --scope "$COMPOSE_FILE" --image "$OLD_IMAGE" --identity "$rollback_id" "${pending_roots[@]}"; then
  echo 'rollback image receipt unavailable; runtime rollback will still be attempted' >&2
fi

rollback_services=(web)
if docker run --rm --pull never --network none --read-only --entrypoint /bin/sh "$OLD_IMAGE" -c 'test -r /app/scripts/presentation-converter/server.py' >/dev/null 2>&1; then
  rollback_services=(presentation-converter web)
else
  # Releases before the isolated converter keep their original web-only behavior.
  docker compose -f "$COMPOSE_FILE" stop presentation-converter
fi
docker compose -f "$COMPOSE_FILE" up -d "${rollback_services[@]}"

for _ in $(seq 1 36); do
  status="$(docker inspect studiolink-web --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' 2>/dev/null || true)"
  if [[ "$status" == "healthy" ]]; then
    curl -fsS http://127.0.0.1:"${CASTLINK_WEB_PORT:-3000}"/api/version
    if ! node scripts/production-image-retention.mjs commit --root "$ROOT" --scope "$COMPOSE_FILE" --image "$OLD_IMAGE" --identity "$rollback_id" "${previous_build[@]}"; then
      echo 'verified rollback history unavailable; images preserved' >&2
    fi
    printf '\nrollback complete: %s\n' "$OLD_IMAGE"
    exit 0
  fi
  sleep 5
done

echo "rollback image did not become healthy" >&2
exit 1
