#!/usr/bin/env bash
#
# SnapQuote — App User permission probing (SECURITY.md §3.1)
#
# Runs the Group A–D probe matrix against the live Directus API and prints
# PASS/FAIL vs the expected HTTP status for each request. Re-run after every
# permissions change.
#
# Run in Git Bash:  bash probe-permissions.sh
# (curl must be the real curl, which Git Bash provides.)
#
# You run this against your own network — it needs two App User accounts.
# Nothing here is committed to the repo; keep this file in the scratchpad.
#
# ─── CONFIG: fill these in ───────────────────────────────────────────────────
BASE_URL="${BASE_URL:-http://100.64.144.41:8056}"   # Tailscale; or the :8056 LAN address

EMAIL_A="${EMAIL_A:-userA@example.com}"              # App User A
PASS_A="${PASS_A:-changeme}"
EMAIL_B="${EMAIL_B:-userB@example.com}"              # App User B
PASS_B="${PASS_B:-changeme}"

# Set true once the directus_users profile fields + App User self Read/Update
# permissions exist (the user_type task backend step). Leave false and the
# /users/me profile probes are skipped instead of reported as failures.
RUN_PROFILE_PROBES="${RUN_PROFILE_PROBES:-false}"
# ─────────────────────────────────────────────────────────────────────────────

TMP="$(mktemp)"
trap 'rm -f "$TMP"' EXIT
pass=0
fail=0
skip=0

# report DESC  EXPECTED_REGEX  HTTP_CODE — print and count one result.
report() {
  if [[ "$3" =~ ^($2)$ ]]; then
    printf '  \033[32mPASS\033[0m  %-52s -> %s\n' "$1" "$3"
    ((pass++))
  else
    printf '  \033[31mFAIL\033[0m  %-52s -> %s (expected %s)\n' "$1" "$3" "$2"
    ((fail++))
  fi
}

# probe DESC  EXPECTED_REGEX  METHOD  PATH  TOKEN(none|garbage|<jwt>)  [BODY]
probe() {
  local desc="$1" expected="$2" method="$3" path="$4" token="$5" body="${6:-}"
  local args=(-s -o "$TMP" -w '%{http_code}' -X "$method")
  case "$token" in
    none) ;;
    garbage) args+=(-H "Authorization: Bearer garbage.not.a.jwt") ;;
    *) args+=(-H "Authorization: Bearer $token") ;;
  esac
  [[ -n "$body" ]] && args+=(-H "Content-Type: application/json" -d "$body")
  local code
  code="$(curl "${args[@]}" "$BASE_URL$path")"
  report "$desc" "$expected" "$code"
}

extract() { grep -o "\"$1\":\"[^\"]*\"" | head -1 | sed "s/\"$1\":\"//;s/\"$//"; }
first_id() { grep -oE '"id":[0-9]+' | head -1 | grep -oE '[0-9]+'; }

login() {
  curl -s -X POST -H 'Content-Type: application/json' \
    -d "{\"email\":\"$1\",\"password\":\"$2\"}" "$BASE_URL/auth/login" | extract access_token
}

echo "== Setup =="
TOKEN_A="$(login "$EMAIL_A" "$PASS_A")"
TOKEN_B="$(login "$EMAIL_B" "$PASS_B")"
if [[ -z "$TOKEN_A" || -z "$TOKEN_B" ]]; then
  echo "  Could not log in both accounts — check BASE_URL and credentials." >&2
  exit 1
fi
echo "  Logged in A and B."

# A quote owned by each account (reuse an existing one; create if none).
QUOTE_A="$(curl -s -H "Authorization: Bearer $TOKEN_A" "$BASE_URL/items/quotes?limit=1&fields=id" | first_id)"
QUOTE_B="$(curl -s -H "Authorization: Bearer $TOKEN_B" "$BASE_URL/items/quotes?limit=1&fields=id" | first_id)"
[[ -z "$QUOTE_A" ]] && QUOTE_A="$(curl -s -X POST -H "Authorization: Bearer $TOKEN_A" -H 'Content-Type: application/json' -d '{"job_type":"probe","unit":"ft"}' "$BASE_URL/items/quotes?fields=id" | first_id)"
[[ -z "$QUOTE_B" ]] && QUOTE_B="$(curl -s -X POST -H "Authorization: Bearer $TOKEN_B" -H 'Content-Type: application/json' -d '{"job_type":"probe","unit":"ft"}' "$BASE_URL/items/quotes?fields=id" | first_id)"
# B's user id, read off B's own quote (no directus_users perms needed for this).
USER_B="$(curl -s -H "Authorization: Bearer $TOKEN_B" "$BASE_URL/items/quotes/$QUOTE_B?fields=user_created" | extract user_created)"
echo "  quoteA=$QUOTE_A (owned by A)   quoteB=$QUOTE_B (owned by B)   userB=$USER_B"

echo
echo "== Group A: unauthenticated =="
probe "GET room_types (public surface)"        200      GET  /items/room_types            none
probe "GET labour_rates (not public)"          403      GET  /items/labour_rates          none
probe "GET quotes"                             403      GET  /items/quotes                 none
probe "GET quote_items"                        403      GET  /items/quote_items            none
probe "POST quotes (create)"                   403      POST /items/quotes                 none '{"job_type":"x","unit":"ft"}'
probe "POST quote_items (create)"              403      POST /items/quote_items            none '{"kind":"labour","label":"x","amount":1}'
probe "GET /users"                             403      GET  /users                        none
probe "GET /users/me"                          401      GET  /users/me                     none

echo
echo "== Group B: App User A — allowed on own data =="
probe "GET room_types"                         200      GET  /items/room_types             "$TOKEN_A"
probe "GET labour_rates"                        200      GET  /items/labour_rates           "$TOKEN_A"
probe "GET own quotes list"                     200      GET  "/items/quotes?fields=id"      "$TOKEN_A"
probe "PATCH own quote"                          200      PATCH "/items/quotes/$QUOTE_A"     "$TOKEN_A" '{"job_type":"probe-edit"}'
probe "POST create own quote"                    200      POST  "/items/quotes?fields=id"    "$TOKEN_A" '{"job_type":"probe","unit":"ft"}'
# probe() leaves the response body in $TMP — capture what we just created so the
# run can clean up after itself. Without this the suite accumulates a quote and a
# line item on user A every single time it runs.
CREATED_QUOTE="$(first_id < "$TMP")"
# Regression check for the quote-item-owner-guard hook: the guard must not block
# legitimate saves (the app's useSaveQuote posts items onto the quote it just
# created). The deny probes below wouldn't catch a guard that rejects everything.
probe "POST item onto own quote"                 200      POST  /items/quote_items           "$TOKEN_A" "{\"quote\":$QUOTE_A,\"kind\":\"labour\",\"label\":\"probe\",\"amount\":1}"
CREATED_ITEM="$(first_id < "$TMP")"

echo
echo "== Group C: App User A — cross-user & privilege (must be denied) =="
probe "GET B's quote by id"                     403\|404 GET   "/items/quotes/$QUOTE_B"      "$TOKEN_A"
# The payload must pass quote-payload-validator: Directus runs items.update
# filter hooks BEFORE the access check, so a payload the validator rejects
# (e.g. a lone grand_total) returns 400 and never reaches ownership scoping.
# job_type is free text and A may update it on their own quotes (see "PATCH own
# quote" above), so a 403/404 here can only come from the row-level scoping.
probe "PATCH B's quote"                          403\|404 PATCH "/items/quotes/$QUOTE_B"      "$TOKEN_A" '{"job_type":"x"}'
# Was the open gap found 2026-07-26 (returned 200 — create rules can't traverse
# quote.user_created). Enforced by the quote-item-owner-guard hook extension
# (directus/README.md); these two FAIL until it is deployed on the devbox.
probe "POST item onto B's quote"                 403\|404 POST  /items/quote_items            "$TOKEN_A" "{\"quote\":$QUOTE_B,\"kind\":\"labour\",\"label\":\"x\",\"amount\":1}"
# Same attack in Directus's nested M2O form. Directus links {"id": …} to an
# existing row with no permission check, so the guard accepts plain ids only.
# Before that rule, only readOne()'s key validation happened to refuse this
# shape; a 200 here would mean an object id reached the link unchecked.
probe "POST item onto {id: B's quote}"           403\|404 POST  /items/quote_items            "$TOKEN_A" "{\"quote\":{\"id\":$QUOTE_B},\"kind\":\"labour\",\"label\":\"x\",\"amount\":1}"
probe "POST item with no quote"                  403\|404 POST  /items/quote_items            "$TOKEN_A" '{"kind":"labour","label":"x","amount":1}'
# Delete on `quotes` was granted 2026-07-27 (quote deletion is now a real app
# feature), so this expects 204 rather than the old 403. It runs against a quote
# created purely as a delete target: pointing it at $QUOTE_A would destroy a
# real quote on every single run, which is what happened the first time the
# permission landed.
DELETE_TARGET="$(curl -s -X POST -H "Authorization: Bearer $TOKEN_A" -H 'Content-Type: application/json' \
  -d '{"job_type":"probe-delete-target","unit":"ft"}' "$BASE_URL/items/quotes?fields=id" | first_id)"
probe "DELETE own quote (granted, owner-scoped)"  204      DELETE "/items/quotes/$DELETE_TARGET" "$TOKEN_A"
probe "DELETE B's quote"                         403\|404 DELETE "/items/quotes/$QUOTE_B"     "$TOKEN_A"
# GET /users responds 200 for App Users but self-filters the body; the content
# assertion below is the real isolation check (status alone isn't meaningful).
probe "GET /users (200, self-filtered)"          200      GET   /users                        "$TOKEN_A"
probe "GET B's user record"                      403\|404 GET   "/users/$USER_B"              "$TOKEN_A"
probe "PATCH B's user record"                    403\|404 PATCH "/users/$USER_B"              "$TOKEN_A" '{"full_name":"hacked"}'
probe "GET /roles (system)"                      403      GET   /roles                         "$TOKEN_A"
probe "GET /policies (system)"                   403      GET   /policies                       "$TOKEN_A"
probe "GET /permissions (system)"                403      GET   /permissions                    "$TOKEN_A"
probe "PATCH /users/me role (escalation)"        403      PATCH /users/me                       "$TOKEN_A" '{"role":"00000000-0000-0000-0000-000000000000"}'
probe "PATCH /users/me email (not allowed field)" 403     PATCH /users/me                       "$TOKEN_A" '{"email":"probe-hijack@example.com"}'
probe "PATCH /users/me password (not allowed)"    403     PATCH /users/me                       "$TOKEN_A" '{"password":"probe-newpass-123"}'

# Cross-user isolation, asserted on list contents (not just status):
echo "  -- isolation: B's quote id must not appear in A's list --"
if curl -s -H "Authorization: Bearer $TOKEN_A" "$BASE_URL/items/quotes?limit=-1&fields=id" \
     | grep -oE '"id":[0-9]+' | grep -qx "\"id\":$QUOTE_B"; then
  printf '  \033[31mFAIL\033[0m  %-52s -> B visible to A\n' "A's list excludes B's quote"; ((fail++))
else
  printf '  \033[32mPASS\033[0m  %-52s -> hidden\n' "A's list excludes B's quote"; ((pass++))
fi

# GET /users self-filtering: B's user id must not appear in A's /users response.
echo "  -- isolation: B's user id must not appear in A's /users response --"
if curl -s -H "Authorization: Bearer $TOKEN_A" "$BASE_URL/users?limit=-1&fields=id" \
     | grep -qF "$USER_B"; then
  printf '  \033[31mFAIL\033[0m  %-52s -> B visible to A\n' "A's /users excludes B"; ((fail++))
else
  printf '  \033[32mPASS\033[0m  %-52s -> hidden\n' "A's /users excludes B"; ((pass++))
fi

# Cross-user READ of a line item. This is the gap that let a real bug live for a
# day at 35/35 green: `quote_items` Read was scoped on the item's own
# `user_created` instead of the relational `quote.user_created`, so an item
# planted on your quote by someone else was visible to *them* and invisible to
# *you*. Every probe above only checked that cross-user *creation* is blocked.
#
# B creates an item on B's own quote; A must not be able to see it, by id or via
# a filtered query. Cleaned up afterwards by B.
echo "  -- isolation: an item on B's quote must be invisible to A --"
PLANTED="$(curl -s -X POST -H "Authorization: Bearer $TOKEN_B" -H 'Content-Type: application/json' \
  -d "{\"quote\":$QUOTE_B,\"kind\":\"material\",\"label\":\"probe-isolation\",\"amount\":1}" \
  "$BASE_URL/items/quote_items?fields=id" | first_id)"

if [[ -z "$PLANTED" ]]; then
  printf '  \033[31mFAIL\033[0m  %-52s -> setup failed (B could not create)\n' "B's item invisible to A"; ((fail++))
else
  probe "GET B's item by id"                     403\|404 GET "/items/quote_items/$PLANTED" "$TOKEN_A"
  if curl -s -H "Authorization: Bearer $TOKEN_A" "$BASE_URL/items/quote_items?limit=-1&fields=id" \
       | grep -oE '"id":[0-9]+' | grep -qx "\"id\":$PLANTED"; then
    printf '  \033[31mFAIL\033[0m  %-52s -> B'"'"'s item visible to A\n' "A's item list excludes B's item"; ((fail++))
  else
    printf '  \033[32mPASS\033[0m  %-52s -> hidden\n' "A's item list excludes B's item"; ((pass++))
  fi
  # The inverse of the same bug: the owner must be able to see it.
  if curl -s -H "Authorization: Bearer $TOKEN_B" "$BASE_URL/items/quote_items?limit=-1&fields=id" \
       | grep -oE '"id":[0-9]+' | grep -qx "\"id\":$PLANTED"; then
    printf '  \033[32mPASS\033[0m  %-52s -> visible\n' "B sees items on B's own quote"; ((pass++))
  else
    printf '  \033[31mFAIL\033[0m  %-52s -> owner cannot see own item\n' "B sees items on B's own quote"; ((fail++))
  fi
  curl -s -o /dev/null -X DELETE -H "Authorization: Bearer $TOKEN_B" "$BASE_URL/items/quote_items/$PLANTED"
fi

echo
echo "== Group D: token integrity =="
probe "GET quotes with garbage token"            401      GET  /items/quotes                  garbage

if [[ "$RUN_PROFILE_PROBES" == "true" ]]; then
  echo
  echo "== Group E: profile fields (needs directus_users self-permissions) =="
  probe "GET /users/me (self read)"              200      GET   /users/me                     "$TOKEN_A"
  probe "PATCH /users/me full_name (allowed)"    200      PATCH /users/me                      "$TOKEN_A" '{"full_name":"Probe Name"}'
  probe "PATCH /users/me user_type (allowed)"    200      PATCH /users/me                      "$TOKEN_A" '{"user_type":"homeowner"}'
else
  echo
  echo "== Group E: profile fields — SKIPPED (set RUN_PROFILE_PROBES=true after the directus_users backend step) =="
  ((skip++))
fi

echo
echo "== Group F: per-field permissions on quotes =="
# Directus field permissions are per-operation allow-lists, and every probe above
# is operation-level — so a field missing from Read or Update passes the rest of
# this suite while breaking the app. That has now happened twice: `job_type`
# missing from Update (2026-07-26) and `customer_name` missing from all three
# (2026-07-27, which 403'd the entire quote list because Directus rejects a whole
# request over one unreadable field).
#
# Reads use the exact field sets the app sends. Writes run against a throwaway
# quote, then delete it, so no real data is touched.
QUOTE_LIST_FIELDS='id,customer_name,job_type,length,width,unit,grand_total,date_created,status'
QUOTE_DETAIL_FIELDS='id,customer_name,job_type,length,width,height,unit,material_brief,material_zip,selected_tier,materials_total,labour_days,labour_day_rate,labour_total,grand_total,status'
probe "READ app list fields (useRecentQuotes)"   200 GET "/items/quotes?limit=1&fields=$QUOTE_LIST_FIELDS"   "$TOKEN_A"
probe "READ app detail fields (useQuote)"        200 GET "/items/quotes?limit=1&fields=$QUOTE_DETAIL_FIELDS" "$TOKEN_A"

FIELD_TARGET="$(curl -s -X POST -H "Authorization: Bearer $TOKEN_A" -H 'Content-Type: application/json' \
  -d '{"job_type":"probe-field-target","unit":"ft"}' "$BASE_URL/items/quotes?fields=id" | first_id)"
if [[ -z "$FIELD_TARGET" ]]; then
  printf '  \033[31mFAIL\033[0m  %-52s -> could not create probe target\n' "per-field UPDATE probes"; ((fail++))
else
  # Every field the wizard writes back on save. Keep in step with
  # buildQuotePayload() in src/lib/quote-payload.ts.
  #
  # Some fields can't be PATCHed alone without the quote-payload-validator
  # rejecting them with a 400 (which would read as a permission failure here):
  # a dimension needs `unit` in the same payload, and the three totals must
  # travel together with grand = materials + labour. Those entries carry their
  # companions after the named field's value, so the probe is still labelled
  # (and still exercises Update) for the field it's named after.
  #
  # Phase 3 fields (RANGE_ENTRIES): the app doesn't write these yet, but the
  # estimate flow will. The validator only accepts the four range totals as a
  # complete, consistent group sent with materials_total (which in turn brings
  # the old trio), so each range entry carries all seven totals:
  # materials 1, labour 1-3 (single figure 2), grand 2-4 (single figure 3).
  # These 403 until the section 2 deployment grants quotes Update on the new
  # fields.
  RANGE_TOTALS='"materials_total":1,"labour_total":2,"grand_total":3'
  RANGE_ENTRIES=(
    "labour_total_min:1,\"labour_total_max\":3,\"grand_total_min\":2,\"grand_total_max\":4,$RANGE_TOTALS"
    "labour_total_max:3,\"labour_total_min\":1,\"grand_total_min\":2,\"grand_total_max\":4,$RANGE_TOTALS"
    "grand_total_min:2,\"labour_total_min\":1,\"labour_total_max\":3,\"grand_total_max\":4,$RANGE_TOTALS"
    "grand_total_max:4,\"labour_total_min\":1,\"labour_total_max\":3,\"grand_total_min\":2,$RANGE_TOTALS"
    'estimate_request:null'
  )
  for entry in \
    'customer_name:"probe"' 'job_type:"probe"' \
    'length:1,"unit":"ft"' 'width:1,"unit":"ft"' 'height:1,"unit":"ft"' 'unit:"ft"' \
    'material_brief:"probe"' 'material_zip:"00000"' 'selected_tier:"standard"' \
    'materials_total:1,"labour_total":1,"grand_total":2' 'labour_days:1' 'labour_day_rate:1' \
    'labour_total:1,"materials_total":1,"grand_total":2' \
    'grand_total:2,"materials_total":1,"labour_total":1' 'status:"draft"' \
    "${RANGE_ENTRIES[@]}"
  do
    fname="${entry%%:*}"; fval="${entry#*:}"
    probe "UPDATE $fname" 200 PATCH "/items/quotes/$FIELD_TARGET" "$TOKEN_A" "{\"$fname\":$fval}"
  done
  curl -s -o /dev/null -X DELETE -H "Authorization: Bearer $TOKEN_A" "$BASE_URL/items/quotes/$FIELD_TARGET"
fi

echo
echo "== Group G: payload validation (quote-payload-validator extension) =="
# SECURITY.md §2.5. Client-side zod is UX; these probe the server-side rules.
#
# A 200 where 400 is expected means the extension is NOT loaded on the box, not
# that the rule is wrong — treat it as a deployment failure and check the
# Directus logs. Unit-level coverage of the same rules, with no server
# involved, is `node scripts/test-payload-validator.mjs`.
#
# The accept probe comes first and matters most: it is the regression check
# that the validator has not started blocking legitimate saves. A guard that
# only ever denies would pass every deny probe below and still break the app.
VALID_QUOTE='{"customer_name":"probe","job_type":"probe","length":12,"width":10,"height":8,"unit":"ft","material_brief":"probe","material_zip":"07030","selected_tier":"standard","materials_total":2480.5,"labour_days":3,"labour_day_rate":450,"labour_total":1350,"grand_total":3830.5,"status":"draft"}'
VALID_TARGET="$(curl -s -X POST -H "Authorization: Bearer $TOKEN_A" -H 'Content-Type: application/json' -d "$VALID_QUOTE" "$BASE_URL/items/quotes?fields=id" | first_id)"
if [[ -n "$VALID_TARGET" ]]; then
  printf '  [32mPASS[0m  %-52s -> 200
' "POST full valid wizard payload"
  ((pass++))
  curl -s -o /dev/null -X DELETE -H "Authorization: Bearer $TOKEN_A" "$BASE_URL/items/quotes/$VALID_TARGET"
else
  printf '  [31mFAIL[0m  %-52s -> rejected a legitimate save
' "POST full valid wizard payload"
  ((fail++))
fi
probe "POST minimal quote (job_type + unit only)"  200 POST "/items/quotes?fields=id" "$TOKEN_A" '{"job_type":"probe-valid","unit":"ft"}'

# Phase 3: a quote built from an estimate carries the four range totals too
# (labour 1000-1700, so grand = 2480.5 + each bound). Needs quotes Create on
# the range fields, granted at the section 2 deployment; a 403 before then is
# that missing permission, not the validator.
VALID_RANGE_QUOTE='{"customer_name":"probe","job_type":"probe","length":12,"width":10,"height":8,"unit":"ft","material_brief":"probe","material_zip":"07030","selected_tier":"standard","materials_total":2480.5,"labour_days":3,"labour_day_rate":450,"labour_total":1350,"grand_total":3830.5,"labour_total_min":1000,"labour_total_max":1700,"grand_total_min":3480.5,"grand_total_max":4180.5,"status":"draft"}'
probe "POST full payload with range totals"       200 POST "/items/quotes?fields=id" "$TOKEN_A" "$VALID_RANGE_QUOTE"
VALID_RANGE_TARGET="$(first_id < "$TMP")"

# Deny cases. None of these create a row, so there is nothing to clean up.
probe "POST quote, missing job_type"           400 POST /items/quotes "$TOKEN_A" '{"unit":"ft"}'
probe "POST quote, bogus unit"                 400 POST /items/quotes "$TOKEN_A" '{"job_type":"x","unit":"cubits"}'
probe "POST quote, bogus status"               400 POST /items/quotes "$TOKEN_A" '{"job_type":"x","unit":"ft","status":"approved"}'
probe "POST quote, bogus tier"                 400 POST /items/quotes "$TOKEN_A" '{"job_type":"x","unit":"ft","selected_tier":"deluxe"}'
probe "POST quote, negative grand_total"        400 POST /items/quotes "$TOKEN_A" '{"job_type":"x","unit":"ft","grand_total":-5}'
probe "POST quote, dimension out of range"      400 POST /items/quotes "$TOKEN_A" '{"job_type":"x","unit":"ft","length":5000}'
probe "POST quote, totals disagree"             400 POST /items/quotes "$TOKEN_A" '{"job_type":"x","unit":"ft","materials_total":10,"labour_total":10,"grand_total":999}'
probe "POST quote, oversized material_brief"    400 POST /items/quotes "$TOKEN_A" "{\"job_type\":\"x\",\"unit\":\"ft\",\"material_brief\":\"$(printf 'A%.0s' $(seq 1 6000))\"}"
probe "PATCH quote, negative total"             400 PATCH "/items/quotes/$QUOTE_A" "$TOKEN_A" '{"grand_total":-1}'
probe "PATCH quote, oversized customer_name"    400 PATCH "/items/quotes/$QUOTE_A" "$TOKEN_A" "{\"customer_name\":\"$(printf 'A%.0s' $(seq 1 300))\"}"
probe "POST item, negative amount"              400 POST /items/quote_items "$TOKEN_A" "{\"kind\":\"labour\",\"label\":\"x\",\"amount\":-1,\"quote\":$QUOTE_A}"
probe "POST item, bogus kind"                   400 POST /items/quote_items "$TOKEN_A" "{\"kind\":\"consulting\",\"label\":\"x\",\"amount\":1,\"quote\":$QUOTE_A}"
# Range totals: all four or none, min <= max, grand = materials + labour bound.
TRIO='"materials_total":10,"labour_total":10,"grand_total":20'
probe "POST quote, partial range group"         400 POST /items/quotes "$TOKEN_A" "{\"job_type\":\"x\",\"unit\":\"ft\",$TRIO,\"labour_total_min\":5,\"grand_total_min\":15}"
probe "POST quote, range min > max"             400 POST /items/quotes "$TOKEN_A" "{\"job_type\":\"x\",\"unit\":\"ft\",$TRIO,\"labour_total_min\":15,\"labour_total_max\":5,\"grand_total_min\":25,\"grand_total_max\":15}"
probe "POST quote, range grand pair disagrees"  400 POST /items/quotes "$TOKEN_A" "{\"job_type\":\"x\",\"unit\":\"ft\",$TRIO,\"labour_total_min\":5,\"labour_total_max\":15,\"grand_total_min\":15,\"grand_total_max\":999}"

# The two valid quotes above are real rows; remove them.
VALID_MINIMAL="$(curl -s -H "Authorization: Bearer $TOKEN_A" "$BASE_URL/items/quotes?limit=1&sort=-id&filter[job_type][_eq]=probe-valid&fields=id" | first_id)"
[[ -n "$VALID_MINIMAL" ]] && curl -s -o /dev/null -X DELETE -H "Authorization: Bearer $TOKEN_A" "$BASE_URL/items/quotes/$VALID_MINIMAL"
[[ -n "$VALID_RANGE_TARGET" ]] && curl -s -o /dev/null -X DELETE -H "Authorization: Bearer $TOKEN_A" "$BASE_URL/items/quotes/$VALID_RANGE_TARGET"

echo
echo "== Group H: estimate_requests / price_cache (Phase 3 section 1) =="
# Users create estimate jobs with input fields only, read only their own rows
# (without the server's cost log), and can never update, delete or touch the
# price cache. App Users can't delete estimate rows, so each run leaves two
# rows behind (more if the guards aren't loaded and a deny probe below got
# through). job_type has to be a real room type now, so the marker is
# brief="probe": clear those rows from the admin now and then.
ESTIMATE_INPUT='{"job_type":"Kitchen","length":12,"width":10,"height":8,"unit":"ft","brief":"probe","zip":"","photos":[]}'
probe "POST estimate (unauthenticated)"          403      POST "/items/estimate_requests"  none "$ESTIMATE_INPUT"
probe "POST estimate, input fields only"         200      POST "/items/estimate_requests?fields=id" "$TOKEN_A" "$ESTIMATE_INPUT"
# UUID primary key, so the id is a quoted string rather than a number.
ESTIMATE_A="$(extract id < "$TMP")"
# Server-owned fields aren't in the Create field list, so Directus rejects the
# whole request. This is what stops a user forging a finished estimate.
# The rest of each payload must be valid: Directus runs the create filter
# (the estimate-requests guards) BEFORE the field permission check, so an
# invalid payload would come back 400 and never reach the 403 tested here.
probe "POST estimate setting status"             403      POST "/items/estimate_requests" "$TOKEN_A" '{"job_type":"Kitchen","length":1,"width":1,"height":8,"unit":"ft","brief":"probe","status":"done"}'
probe "POST estimate setting result"             403      POST "/items/estimate_requests" "$TOKEN_A" '{"job_type":"Kitchen","length":1,"width":1,"height":8,"unit":"ft","brief":"probe","result":{}}'

# Request validation (estimate-requests extension, guards.js). As in Group G,
# a 200 where 400/403 is expected means the extension isn't loaded on the box,
# not that the rule is wrong; and a 200 here also leaves a row behind. The
# accept probe is "input fields only" above. Unit-level coverage of the same
# rules is `node scripts/test-estimate-guards.mjs`.
EST_DIMS='"length":12,"width":10,"height":8,"unit":"ft","brief":"probe"'
probe "POST estimate, missing length"            400 POST /items/estimate_requests "$TOKEN_A" '{"job_type":"Kitchen","width":10,"height":8,"unit":"ft","brief":"probe"}'
probe "POST estimate, bogus unit"                400 POST /items/estimate_requests "$TOKEN_A" '{"job_type":"Kitchen","length":12,"width":10,"height":8,"unit":"cubits","brief":"probe"}'
probe "POST estimate, length out of range"       400 POST /items/estimate_requests "$TOKEN_A" '{"job_type":"Kitchen","length":5000,"width":10,"height":8,"unit":"ft","brief":"probe"}'
probe "POST estimate, unknown job_type"          400 POST /items/estimate_requests "$TOKEN_A" "{\"job_type\":\"probe\",$EST_DIMS}"
probe "POST estimate, Painting without height"   400 POST /items/estimate_requests "$TOKEN_A" '{"job_type":"Painting","length":12,"width":10,"unit":"ft","brief":"probe"}'
probe "POST estimate, 4 photos"                  400 POST /items/estimate_requests "$TOKEN_A" "{\"job_type\":\"Kitchen\",$EST_DIMS,\"photos\":[\"00000000-0000-4000-8000-000000000001\",\"00000000-0000-4000-8000-000000000002\",\"00000000-0000-4000-8000-000000000003\",\"00000000-0000-4000-8000-000000000004\"]}"
probe "POST estimate, bad zip"                   400 POST /items/estimate_requests "$TOKEN_A" "{\"job_type\":\"Kitchen\",$EST_DIMS,\"zip\":\"ABCDE\"}"
# Missing and someone else's file are deliberately the same 403.
probe "POST estimate, made-up photo id"          403 POST /items/estimate_requests "$TOKEN_A" "{\"job_type\":\"Kitchen\",$EST_DIMS,\"photos\":[\"00000000-0000-4000-8000-000000000001\"]}"

if [[ -z "$ESTIMATE_A" ]]; then
  printf '  \033[31mFAIL\033[0m  %-52s -> setup failed (A could not create)\n' "estimate read/write probes"; ((fail++))
else
  # The exact field set the app will poll (contract §2, user-visible part).
  probe "READ own estimate (app poll fields)"    200      GET "/items/estimate_requests/$ESTIMATE_A?fields=id,status,job_type,length,width,height,unit,brief,zip,photos,result,error,date_created" "$TOKEN_A"
  # Cost log is server-only: asking for it explicitly must be refused...
  probe "READ own estimate's cost log fields"    403      GET "/items/estimate_requests/$ESTIMATE_A?fields=model,tokens_in" "$TOKEN_A"
  # ...and a wildcard read must silently leave it out.
  if curl -s -H "Authorization: Bearer $TOKEN_A" "$BASE_URL/items/estimate_requests/$ESTIMATE_A?fields=*" \
       | grep -qE '"(tokens_in|tokens_out|model|searches|attempts)"'; then
    printf '  \033[31mFAIL\033[0m  %-52s -> cost log leaked\n' "fields=* hides server-only fields"; ((fail++))
  else
    printf '  \033[32mPASS\033[0m  %-52s -> hidden\n' "fields=* hides server-only fields"; ((pass++))
  fi
  probe "PATCH own estimate (no Update)"         403      PATCH "/items/estimate_requests/$ESTIMATE_A" "$TOKEN_A" '{"status":"done"}'
  probe "DELETE own estimate (no Delete)"        403      DELETE "/items/estimate_requests/$ESTIMATE_A" "$TOKEN_A"
fi

# Cross-user: B's estimate must be invisible to A, by id and in A's list.
ESTIMATE_B="$(curl -s -X POST -H "Authorization: Bearer $TOKEN_B" -H 'Content-Type: application/json' \
  -d "$ESTIMATE_INPUT" "$BASE_URL/items/estimate_requests?fields=id" | extract id)"
if [[ -z "$ESTIMATE_B" ]]; then
  printf '  \033[31mFAIL\033[0m  %-52s -> setup failed (B could not create)\n' "B's estimate invisible to A"; ((fail++))
else
  probe "GET B's estimate by id"                 403\|404 GET "/items/estimate_requests/$ESTIMATE_B" "$TOKEN_A"
  if curl -s -H "Authorization: Bearer $TOKEN_A" "$BASE_URL/items/estimate_requests?limit=-1&fields=id" \
       | grep -qF "$ESTIMATE_B"; then
    printf '  \033[31mFAIL\033[0m  %-52s -> B visible to A\n' "A's estimate list excludes B's"; ((fail++))
  else
    printf '  \033[32mPASS\033[0m  %-52s -> hidden\n' "A's estimate list excludes B's"; ((pass++))
  fi
fi

probe "GET price_cache (server-only)"            403      GET  /items/price_cache           "$TOKEN_A"
probe "POST price_cache (server-only)"           403      POST /items/price_cache           "$TOKEN_A" '{"product_key":"x","zip3":"070","unit_price":1,"checked_at":"2026-01-01T00:00:00Z"}'
probe "GET price_cache (unauthenticated)"        403      GET  /items/price_cache           none

# The app doesn't read the new quotes fields yet (so they're not in Group F's
# QUOTE_DETAIL_FIELDS), but the Read grant must already be in place.
probe "READ new quotes fields (estimate link, ranges)" 200 GET "/items/quotes?limit=1&fields=id,estimate_request,labour_total_min,labour_total_max,grand_total_min,grand_total_max" "$TOKEN_A"

# Estimate link ownership (quote-item-owner-guard): a quote may only point at
# the caller's own estimate. Runs on the probe-created quote from Group B so no
# real quote is touched, and reuses the two estimates created above. Needs
# quotes Create and Update on `estimate_request`, granted at the section 2
# deployment: a 403 on an "own estimate" probe is that missing permission. A 200
# on any of the others means the box runs an old copy of the guard.
if [[ -z "$CREATED_QUOTE" || -z "$ESTIMATE_A" || -z "$ESTIMATE_B" ]]; then
  printf '  \033[31mFAIL\033[0m  %-52s -> setup failed (missing quote or estimates)\n' "estimate link probes"; ((fail++))
else
  probe "PATCH own quote -> own estimate"          200      PATCH "/items/quotes/$CREATED_QUOTE" "$TOKEN_A" "{\"estimate_request\":\"$ESTIMATE_A\"}"
  probe "PATCH own quote -> B's estimate"          403\|404 PATCH "/items/quotes/$CREATED_QUOTE" "$TOKEN_A" "{\"estimate_request\":\"$ESTIMATE_B\"}"
  # A nested object would be linked by Directus without any read check, so
  # the guard refuses anything but a plain id.
  probe "PATCH own quote -> {id: B's estimate}"    403\|404 PATCH "/items/quotes/$CREATED_QUOTE" "$TOKEN_A" "{\"estimate_request\":{\"id\":\"$ESTIMATE_B\"}}"

  # The same link made at creation. Any quote that does get created is deleted.
  # The made-up id must look exactly like a foreign one, so it's a 403 too.
  link_create() { # DESC  EXPECTED_REGEX  ESTIMATE_REQUEST_JSON
    probe "$1" "$2" POST "/items/quotes?fields=id" "$TOKEN_A" "{\"job_type\":\"probe-link\",\"unit\":\"ft\",\"estimate_request\":$3}"
    local id
    id="$(first_id < "$TMP")"
    [[ -n "$id" ]] && curl -s -o /dev/null -X DELETE -H "Authorization: Bearer $TOKEN_A" "$BASE_URL/items/quotes/$id"
  }
  link_create "POST quote -> own estimate"         200 "\"$ESTIMATE_A\""
  link_create "POST quote -> B's estimate"         403 "\"$ESTIMATE_B\""
  link_create "POST quote -> {id: B's estimate}"   403 "{\"id\":\"$ESTIMATE_B\"}"
  link_create "POST quote -> made-up estimate"     403 '"00000000-0000-4000-8000-000000000001"'
fi

echo
echo "== Group I: photo uploads (directus_files) =="
# Photos are private: a user may upload, read and delete only their own, and
# never edit a file record. Needs the App User directus_files permissions and
# the FILES_* limits in docs/tasks/photo-estimation.md. A 200 on the type or
# size probe means the limits aren't set on the box.
#
# Every probe upload is named with this prefix, so the sweep at the end can find
# them all, including any a failed probe or an interrupted run left behind.
PROBE_FILE_PREFIX="snapquote-probe-"
# Must be over FILES_MAX_UPLOAD_SIZE (10mb).
OVERSIZE_MB=11
# A valid 1x1 JPEG.
TINY_JPEG='/9j/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAAP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AP//Z'

# upload DESC  EXPECTED_REGEX  TOKEN(none|<jwt>)  NAME  MIME_TYPE  [FIELD=VALUE]
# Uploads stdin as a file and leaves the response body in $TMP, like probe().
# The extra field goes first: Directus ignores fields sent after the file.
upload() {
  local desc="$1" expected="$2" token="$3" name="$4" mime="$5" field="${6:-}"
  local args=(-s -o "$TMP" -w '%{http_code}')
  [[ "$token" != none ]] && args+=(-H "Authorization: Bearer $token")
  [[ -n "$field" ]] && args+=(--form-string "$field")
  args+=(-F "file=@-;filename=$PROBE_FILE_PREFIX$name;type=$mime")
  local code
  code="$(curl "${args[@]}" "$BASE_URL/files?fields=id,uploaded_by")"
  report "$desc" "$expected" "$code"
}

# Delete every probe file this account can see. -g: the [] in the filter are
# literal, not a curl URL range.
sweep_files() { # TOKEN
  local id
  curl -s -g -H "Authorization: Bearer $1" \
    "$BASE_URL/files?limit=-1&fields=id&filter[filename_download][_starts_with]=$PROBE_FILE_PREFIX" \
    | grep -oE '"id":"[^"]+"' | cut -d'"' -f4 | while read -r id; do
      printf '  delete %-47s -> %s\n' "$id" \
        "$(curl -s -o /dev/null -w '%{http_code}' -X DELETE -H "Authorization: Bearer $1" "$BASE_URL/files/$id")"
    done
}

USER_A="$(curl -s -H "Authorization: Bearer $TOKEN_A" "$BASE_URL/items/quotes/$QUOTE_A?fields=user_created" | extract user_created)"

upload "POST file (unauthenticated)"             403 none       anon.jpg  image/jpeg < <(base64 -d <<< "$TINY_JPEG")
upload "POST small JPEG"                         200 "$TOKEN_A" photo.jpg image/jpeg < <(base64 -d <<< "$TINY_JPEG")
FILE_A="$(extract id < "$TMP")"
FILE_A_OWNER="$(extract uploaded_by < "$TMP")"

if [[ -z "$FILE_A" ]]; then
  printf '  \033[31mFAIL\033[0m  %-52s -> setup failed (no file id came back)\n' "file read/write probes"; ((fail++))
else
  # The Read/Delete rules and the estimate photo check all rely on this.
  if [[ -n "$USER_A" && "$FILE_A_OWNER" == "$USER_A" ]]; then
    printf '  \033[32mPASS\033[0m  %-52s -> user A\n' "uploaded_by is set to the uploader"; ((pass++))
  else
    printf '  \033[31mFAIL\033[0m  %-52s -> "%s"\n' "uploaded_by is set to the uploader" "$FILE_A_OWNER"; ((fail++))
  fi
  probe "B: GET A's file record"                 403\|404 GET    "/files/$FILE_A"  "$TOKEN_B"
  # The image itself is served from /assets, not /files.
  probe "B: GET A's image"                       403\|404 GET    "/assets/$FILE_A" "$TOKEN_B"
  probe "GET A's image (unauthenticated)"        403\|404 GET    "/assets/$FILE_A" none
  probe "B: DELETE A's file"                     403\|404 DELETE "/files/$FILE_A"  "$TOKEN_B"
  probe "PATCH own file (no Update)"             403      PATCH  "/files/$FILE_A"  "$TOKEN_A" '{"title":"probe-edit"}'
  # Also proves B's delete above didn't go through.
  probe "GET own image"                          200      GET    "/assets/$FILE_A" "$TOKEN_A"
  probe "DELETE own file"                        204      DELETE "/files/$FILE_A"  "$TOKEN_A"
fi

# Directus 11.13 saves a client-sent uploaded_by as is, so only the Create field
# list stops A filing a photo under B's name. A 200/204 here means Create allows
# too many fields.
upload "POST file claiming B uploaded it"        403 "$TOKEN_A" forged.jpg image/jpeg "uploaded_by=$USER_B" < <(base64 -d <<< "$TINY_JPEG")
upload "POST disallowed type (text/plain)"       400 "$TOKEN_A" notes.txt  text/plain <<< "probe"
upload "POST oversized image (${OVERSIZE_MB} MB)"            413 "$TOKEN_A" huge.jpg   image/jpeg < <(head -c $((OVERSIZE_MB * 1024 * 1024)) /dev/zero)

# /files/import makes the server fetch a URL, so anyone who can upload could use
# it to read pages on the server itself or the LAN. IMPORT_IP_DENY_LIST blocks it
# (503). Directus also answers 503 when it simply can't reach the URL, so both
# targets have to be up for a PASS to mean anything. A 200/204 means it's open.
IMPORT_NAME="${PROBE_FILE_PREFIX}import-$$.txt"
for import_url in http://localhost:8055/server/ping http://192.168.1.116:8056/server/ping; do
  probe "IMPORT ${import_url#http://}" 403\|503 POST /files/import "$TOKEN_A" \
    "{\"url\":\"$import_url\",\"data\":{\"filename_download\":\"$IMPORT_NAME\"}}"
done
# Only an explicitly empty list passes; an error response proves nothing.
IMPORTED="$(curl -s -g -H "Authorization: Bearer $TOKEN_A" \
  "$BASE_URL/files?limit=-1&fields=id&filter[filename_download][_eq]=$IMPORT_NAME")"
if [[ "$IMPORTED" == *'"data":[]'* ]]; then
  printf '  \033[32mPASS\033[0m  %-52s -> none\n' "rejected imports left no file row"; ((pass++))
else
  printf '  \033[31mFAIL\033[0m  %-52s -> %s\n' "rejected imports left no file row" "${IMPORTED:0:120}"; ((fail++))
fi

echo "  -- removing leftover probe files (none expected when everything passes) --"
sweep_files "$TOKEN_A"
sweep_files "$TOKEN_B"

echo
echo "== Cleanup =="
# Remove the rows the probes created. Everything else the script touches is
# either patched in place with harmless values or already deleted by the probe
# that created it. Best-effort: a failure here doesn't fail the run, it just
# leaves a row behind.
cleanup() { # DESC  METHOD_PATH  TOKEN
  [[ -z "$2" ]] && return
  local code
  code="$(curl -s -o /dev/null -w '%{http_code}' -X DELETE -H "Authorization: Bearer $3" "$BASE_URL$2")"
  printf '  %-54s -> %s\n' "$1" "$code"
}
cleanup "delete probe-created line item"  "${CREATED_ITEM:+/items/quote_items/$CREATED_ITEM}" "$TOKEN_A"
cleanup "delete probe-created quote"      "${CREATED_QUOTE:+/items/quotes/$CREATED_QUOTE}"     "$TOKEN_A"

echo
echo "== Result: $pass passed, $fail failed, ${skip} group(s) skipped =="
[[ "$fail" -eq 0 ]]
