#!/usr/bin/env bash
set -euo pipefail

# Walks through the core allotment-api flows against a running, seeded server:
# 1. Health and availability check
# 2. Create a TTL hold
# 3. Confirm the hold, then replay the confirm with the same Idempotency-Key
# 4. Create a second hold and release it
# 5. Attempt an oversell hold and observe 409 Conflict

API_URL="${API_URL:-http://localhost:3000}"
RUN_ID="$(date +%s)-$$"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

request() {
  local method="$1"
  local path="$2"
  local body="${3:-}"
  local idem_key="${4:-}"

  local headers_file="$TMP_DIR/headers.txt"
  local body_file="$TMP_DIR/body.json"
  local -a args=(-sS -D "$headers_file" -o "$body_file" -w "%{http_code}" -X "$method")

  if [[ -n "$idem_key" ]]; then
    args+=(-H "Idempotency-Key: $idem_key")
  fi
  if [[ -n "$body" ]]; then
    args+=(-H "Content-Type: application/json" -d "$body")
  fi

  HTTP_STATUS="$(curl "${args[@]}" "${API_URL}${path}")"
  HTTP_HEADERS="$(cat "$headers_file")"
  HTTP_BODY="$(cat "$body_file")"
}

json_eval() {
  node -e "const data = JSON.parse(process.argv[1]); $2" "$1"
}

echo "==> 0. Checking API health at ${API_URL}/health"
if ! request GET /health; then
  echo "API is not reachable at ${API_URL}. Start it first (for example: docker compose up --build)." >&2
  exit 1
fi
if [[ "$HTTP_STATUS" != "200" ]]; then
  echo "API health check returned HTTP ${HTTP_STATUS}: ${HTTP_BODY}" >&2
  exit 1
fi
echo "HTTP ${HTTP_STATUS}: ${HTTP_BODY}"
echo

echo "==> 1. Listing seeded venues and picking Harbor Suite"
request GET /venues
if [[ "$HTTP_STATUS" != "200" ]]; then
  echo "GET /venues failed with HTTP ${HTTP_STATUS}: ${HTTP_BODY}" >&2
  exit 1
fi

VENUE_ID="$(json_eval "$HTTP_BODY" '
  const venues = data.venues ?? data;
  if (!Array.isArray(venues) || venues.length === 0) process.exit(2);
  const preferred = venues.find((v) => v.name === "Harborview Pavilion") ?? venues[0];
  console.log(preferred.id);
')" || {
  echo "No venues found. Run npm run seed before running scripts/demo.sh." >&2
  exit 1
}

request GET "/venues/${VENUE_ID}"
UNIT_INFO="$(json_eval "$HTTP_BODY" '
  const units = data.units ?? [];
  if (units.length === 0) process.exit(2);
  const preferred = units.find((u) => u.name === "Harbor Suite") ?? units[0];
  console.log(preferred.id + "|" + preferred.name);
')"
UNIT_ID="${UNIT_INFO%%|*}"
UNIT_NAME="${UNIT_INFO#*|}"
echo "Using venue ${VENUE_ID}, unit ${UNIT_NAME} (${UNIT_ID})"

WINDOW_FROM="$(node -e 'const d = new Date(); d.setUTCDate(d.getUTCDate() + 1); console.log(d.toISOString().slice(0, 10));')"
WINDOW_TO="$(node -e 'const d = new Date(); d.setUTCDate(d.getUTCDate() + 28); console.log(d.toISOString().slice(0, 10));')"

echo
echo "==> 2. Checking availability (${WINDOW_FROM} to ${WINDOW_TO})"
request GET "/units/${UNIT_ID}/availability?from=${WINDOW_FROM}&to=${WINDOW_TO}"
if [[ "$HTTP_STATUS" != "200" ]]; then
  echo "Availability check failed with HTTP ${HTTP_STATUS}: ${HTTP_BODY}" >&2
  exit 1
fi

PAIR_INFO="$(json_eval "$HTTP_BODY" '
  const days = data.days ?? [];
  for (let i = 0; i + 2 < days.length; i++) {
    if (days[i].available >= 3 && days[i + 1].available >= 3) {
      const minAvail = Math.min(days[i].available, days[i + 1].available);
      console.log(days[i].date + "|" + days[i + 2].date + "|" + minAvail);
      process.exit(0);
    }
  }
  process.exit(2);
')" || {
  echo "Could not find two consecutive seeded dates with at least 3 available slots." >&2
  exit 1
}

START_DATE="$(echo "$PAIR_INFO" | cut -d'|' -f1)"
END_DATE="$(echo "$PAIR_INFO" | cut -d'|' -f2)"
INITIAL_AVAIL="$(echo "$PAIR_INFO" | cut -d'|' -f3)"
echo "Picked two-night range ${START_DATE} to ${END_DATE} (exclusive end; min available: ${INITIAL_AVAIL})"

echo
echo "==> 3. Creating a hold of quantity 2"
HOLD_KEY="demo-hold-${RUN_ID}"
HOLD_BODY="{\"unitId\":\"${UNIT_ID}\",\"startDate\":\"${START_DATE}\",\"endDate\":\"${END_DATE}\",\"quantity\":2,\"customerRef\":\"demo-guest-1\"}"
request POST /holds "$HOLD_BODY" "$HOLD_KEY"
echo "HTTP ${HTTP_STATUS}: ${HTTP_BODY}"
if [[ "$HTTP_STATUS" != "201" ]]; then
  echo "Expected HTTP 201 when creating hold" >&2
  exit 1
fi
HOLD_ID="$(json_eval "$HTTP_BODY" 'console.log(data.id);')"

echo
echo "==> 4. Confirming hold ${HOLD_ID}"
CONFIRM_KEY="demo-confirm-${RUN_ID}"
request POST "/holds/${HOLD_ID}/confirm" '{"customerRef":"demo-guest-1"}' "$CONFIRM_KEY"
echo "HTTP ${HTTP_STATUS}: ${HTTP_BODY}"
if [[ "$HTTP_STATUS" != "200" ]]; then
  echo "Expected HTTP 200 when confirming hold" >&2
  exit 1
fi

echo
echo "==> 5. Replaying the same confirm with the same Idempotency-Key (${CONFIRM_KEY})"
request POST "/holds/${HOLD_ID}/confirm" '{"customerRef":"demo-guest-1"}' "$CONFIRM_KEY"
REPLAY_HEADER="$(printf '%s\n' "$HTTP_HEADERS" | grep -i '^idempotent-replayed:' | tr -d '\r' || true)"
echo "HTTP ${HTTP_STATUS} (${REPLAY_HEADER:-no replay header}): ${HTTP_BODY}"
if [[ "$HTTP_STATUS" != "200" ]] || [[ -z "$REPLAY_HEADER" ]]; then
  echo "Expected HTTP 200 with Idempotent-Replayed header on replay" >&2
  exit 1
fi

echo
echo "==> 6. Creating a second hold of quantity 1 and releasing it"
HOLD2_KEY="demo-hold2-${RUN_ID}"
HOLD2_BODY="{\"unitId\":\"${UNIT_ID}\",\"startDate\":\"${START_DATE}\",\"endDate\":\"${END_DATE}\",\"quantity\":1,\"customerRef\":\"demo-guest-2\"}"
request POST /holds "$HOLD2_BODY" "$HOLD2_KEY"
echo "Create hold HTTP ${HTTP_STATUS}: ${HTTP_BODY}"
if [[ "$HTTP_STATUS" != "201" ]]; then
  echo "Expected HTTP 201 when creating second hold" >&2
  exit 1
fi
HOLD2_ID="$(json_eval "$HTTP_BODY" 'console.log(data.id);')"

RELEASE_KEY="demo-release-${RUN_ID}"
request POST "/holds/${HOLD2_ID}/release" "" "$RELEASE_KEY"
echo "Release hold HTTP ${HTTP_STATUS}: ${HTTP_BODY}"
if [[ "$HTTP_STATUS" != "200" ]]; then
  echo "Expected HTTP 200 when releasing hold" >&2
  exit 1
fi

echo
echo "==> 7. Attempting an oversell hold (requesting more than remaining capacity)"
OVERSELL_QTY="$((INITIAL_AVAIL - 2 + 1))"
if (( OVERSELL_QTY > 10 )); then
  OVERSELL_QTY=10
fi
OVERSELL_KEY="demo-oversell-${RUN_ID}"
OVERSELL_BODY="{\"unitId\":\"${UNIT_ID}\",\"startDate\":\"${START_DATE}\",\"endDate\":\"${END_DATE}\",\"quantity\":${OVERSELL_QTY},\"customerRef\":\"demo-guest-3\"}"
request POST /holds "$OVERSELL_BODY" "$OVERSELL_KEY"
echo "Oversell attempt (quantity ${OVERSELL_QTY}) HTTP ${HTTP_STATUS}: ${HTTP_BODY}"
if [[ "$HTTP_STATUS" != "409" ]]; then
  echo "Expected HTTP 409 Conflict on oversell attempt" >&2
  exit 1
fi

echo
echo "==> 8. Final availability for ${START_DATE} to ${END_DATE}"
request GET "/units/${UNIT_ID}/availability?from=${START_DATE}&to=${END_DATE}"
echo "HTTP ${HTTP_STATUS}: ${HTTP_BODY}"
echo
echo "Demo complete."
