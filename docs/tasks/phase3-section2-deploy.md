# Phase 3 · Section 2 — deploy checklist (devbox)

Deploys the estimation backend: the new `estimate-requests` extension (guards, worker,
sweeper) plus the updated `quote-payload-validator` and `quote-item-owner-guard`.
**Do the steps in order.** Step 4 (the permission grant) must come after the guards are
confirmed live, or the new `quotes` fields would be writable unchecked.

---

## 1. Get the API keys (free tiers)

- **Gemini:** https://aistudio.google.com/apikey → Create API key.
- **Tavily:** https://app.tavily.com → sign up → copy the API key.

⚠️ Gemini's free tier may use prompts to improve Google's products. Use test jobs only, no
real customer photos or addresses, until the paid tier at launch.

## 2. Add the environment variables

In the devbox `docker-compose.yml`, under the `directus` service's `environment:` (or the
`.env` it reads), add:

```yaml
GEMINI_API_KEY: "<your Gemini key>"
TAVILY_API_KEY: "<your Tavily key>"
# The probe test accounts: their requests use the free canned `fake` provider.
# User A is f272d4d3-1f74-4571-bee8-9ff49f92d1d9. User B's id is printed as
# "userB=" in the Setup line of probe-permissions.sh.
ESTIMATE_FAKE_USERS: "f272d4d3-1f74-4571-bee8-9ff49f92d1d9,<user B id>"
```

Optional, with the defaults shown (leave out unless you want to change them):

```yaml
ESTIMATE_PROVIDER: "gemini"
ESTIMATE_MODEL: "gemini-3.8-flash"
ESTIMATE_DAILY_CAP: "0"              # 0 = off (dev). Turn on at launch (~10).
ESTIMATE_MAX_SEARCHES_PER_TIER: "5"  # ~15 Tavily searches per estimate
ESTIMATE_MAX_ATTEMPTS: "3"
ESTIMATE_STALE_SECONDS: "120"
ESTIMATE_SWEEP_BATCH: "5"
PRICE_CACHE_DAYS: "7"
```

- [ ] Keys never go into git. The compose file / `.env` stays on the devbox.

## 3. Copy the extensions and restart

From the repo on the devbox (or after copying the folders across), into the directory
mounted at `/directus/extensions`:

```bash
cp -r directus/extensions/estimate-requests       ~/directus/extensions/
cp -r directus/extensions/quote-payload-validator ~/directus/extensions/
cp -r directus/extensions/quote-item-owner-guard  ~/directus/extensions/
docker compose up -d directus     # picks up the new env vars and restarts
docker compose logs directus | grep -i -E "extension|estimate"
```

- [ ] The logs show all three extensions loaded, with no load errors. A missing line means
      that extension is **not running**: stop and send me the log.

## 4. Grant `quotes` write access to the new fields (only after step 3)

Settings → Access Policies → **App User** → `quotes`:

- **Create** → Field Permissions: also tick `estimate_request`, `labour_total_min`,
  `labour_total_max`, `grand_total_min`, `grand_total_max`.
- **Update** → Field Permissions: tick the same 5.
- [ ] Save, then reopen the policy and confirm the ticks stuck (last time the first save
      didn't persist).

## 5. Verify

```bash
bash scripts/probe-permissions.sh
```

- [ ] All groups pass. New in this run: Group C's `{id: B's quote}` probe, the range and
      link probes in Groups F/G and the end of H, and Group H's request-validation probes.
- [ ] In the admin, the probe's `estimate_requests` rows (brief = "probe") reach `status`
      **done** within a minute or so, with `model` = `fake`. That proves the worker runs end
      to end without spending any quota.

## 6. First real estimate (optional, spends free quota)

Logged in as a **non-probe** account, create one request:

```bash
curl -s -X POST http://100.64.144.41:8056/items/estimate_requests \
  -H "Authorization: Bearer <token>" -H "Content-Type: application/json" \
  -d '{"job_type":"Bathroom","length":8,"width":5,"height":8,"unit":"ft","brief":"Retile floor and shower walls","zip":"07030","photos":[]}'
```

Poll it (`GET /items/estimate_requests/<id>`) for 30–90 s.

- [ ] `status` ends `done`, with three tiers and a labour range. Send me the row and the
      Directus log lines tagged `[estimate-requests]`. This is the first live check of the
      Gemini/Tavily request shapes and the photo-free path.
