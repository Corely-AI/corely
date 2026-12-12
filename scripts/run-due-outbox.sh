#!/bin/sh
set -eu

# libpq reads PGHOST, PGDATABASE, PGUSER and PGPASSFILE from the environment.
export PGCONNECT_TIMEOUT="${PGCONNECT_TIMEOUT:-5}"
export PGOPTIONS="${PGOPTIONS:-} -c statement_timeout=5000 -c default_transaction_read_only=on"

due=$(psql -X -A -t -q -v ON_ERROR_STOP=1 <<'SQL'
SELECT CASE WHEN
  EXISTS (
    SELECT 1 FROM workflow."OutboxEvent"
    WHERE status = 'PENDING' AND "availableAt" <= CURRENT_TIMESTAMP
  )
  OR EXISTS (
    SELECT 1 FROM workflow."OutboxEvent"
    WHERE status = 'PROCESSING' AND "lockedUntil" < CURRENT_TIMESTAMP
  )
THEN 'yes' ELSE 'no' END;
SQL
)

case "$due" in
  no) exit 0 ;;
  yes) ;;
  *) printf 'Unexpected outbox readiness result.\n' >&2; exit 1 ;;
esac

: "${CORELY_OUTBOX_DRAIN_ORIGIN:?Set CORELY_OUTBOX_DRAIN_ORIGIN to the internal Corely API HTTPS origin}"
case "$CORELY_OUTBOX_DRAIN_ORIGIN" in
  https://*) ;;
  *) printf 'The outbox drain origin must use HTTPS.\n' >&2; exit 1 ;;
esac
if [ -n "${WORKER_API_SERVICE_TOKEN_FILE:-}" ]; then
  token=$(cat "$WORKER_API_SERVICE_TOKEN_FILE")
else
  token="${WORKER_API_SERVICE_TOKEN:-}"
fi
if [ -z "$token" ] || [ "$token" != "$(printf '%s' "$token" | tr -d '\r\n')" ]; then
  printf 'A nonempty, single-line worker service token is required.\n' >&2
  exit 1
fi

printf 'x-service-token: %s\n' "$token" |
  curl --fail --silent --show-error --max-time 150 --proto '=https' \
    --header @- --header 'Content-Type: application/json' --data '{}' \
    "${CORELY_OUTBOX_DRAIN_ORIGIN%/}/internal/background/outbox/drain"
printf '\n'
