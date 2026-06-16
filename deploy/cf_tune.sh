#!/usr/bin/env bash
# - cf_tune.sh — lightweight + fast Cloudflare tuning for the lua-aegis zone (luaegis.net).        - \\
# - derived from the cf-fast-lightweight audit (app-grounded + adversarially verified).            - \\
# -                                                                                                  - \\
# - RUN THIS ON THE VPS. the CFAPI token is IP-locked to the origin, so it ONLY works from there.   - \\
# -                                                                                                  - \\
# - usage:                                                                                            - \\
# -   CFAPI=<token> bash deploy/cf_tune.sh recon          # read-only: dump live state + danger flags - \\
# -   CFAPI=<token> bash deploy/cf_tune.sh safe           # dry-run: show the 14 safe settings diff   - \\
# -   CFAPI=<token> bash deploy/cf_tune.sh safe --apply   # actually apply the safe settings           - \\
# -   CFAPI=<token> bash deploy/cf_tune.sh rules          # read-only: cache/waf/ratelimit + ready cmds - \\
# -                                                                                                      - \\
# - token scope needed: Zone:Zone Settings:Edit (+ Zone:Zone:Read). recon also wants Zone:Bot          - \\
# - Management:Read + Zone:Page Rules:Read. `rules` wants Zone:Cache Rules / Account:Rulesets read.     - \\
# - if CFAPI is unset the script sources the nearest .env (script dir, repo root, cwd).                 - \\
set -euo pipefail

# !!! config !!! \\
ZONE_NAME="${CF_ZONE_NAME:-luaegis.net}"
API="https://api.cloudflare.com/client/v4"
CMD="${1:-recon}"
APPLY=0
[ "${2:-}" = "--apply" ] && APPLY=1
# - 0-RTT is gated behind CF_ZRT=1 — see the adversarial note: only safe once the Redis nonce store  - \\
# - is confirmed cluster-wide live, else a replayed early-data GET could pass a per-node check. we    - \\
# - set the standalone `0rtt` toggle explicitly too: enabling tls_1_3 while 0rtt is already on would  - \\
# - silently activate 0-RTT, so default forces it OFF.                                                - \\
TLS13_VALUE='"on"'; ZRT_VALUE='"off"'
if [ "${CF_ZRT:-0}" = "1" ]; then TLS13_VALUE='"zrt"'; ZRT_VALUE='"on"'; fi

# !!! token discovery !!! \\
if [ -z "${CFAPI:-}" ]; then

  __here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  for __envf in "$__here/.env" "$__here/../.env" "./.env"; do
    if [ -f "$__envf" ]; then
      CFAPI="$(grep -E '^CFAPI=' "$__envf" 2>/dev/null | head -1 | cut -d= -f2- || true)"
      [ -n "${CFAPI:-}" ] && break
    fi
  done
fi
CF_TOKEN="${CFAPI:-${CF_API_TOKEN:-}}"
[ -n "$CF_TOKEN" ] || { echo "ERROR: no token. set CFAPI=<token> (the IP-locked cfut_ token)." >&2; exit 1; }
command -v python3 >/dev/null 2>&1 || { echo "ERROR: python3 required for JSON parsing." >&2; exit 1; }

# !!! helpers !!! \\
api() {

  # - api <METHOD> <path> [json-body] — does NOT use -f so we can read CF error envelopes on 4xx.   - \\
  # - forces IPv4 (-4): the box egresses IPv6 by default (a rotating addr); the token's IP allowlist - \\
  # - must match the STABLE VPS IPv4. set CF_NO_IPV4=1 to disable if you allowlist the v6 instead.   - \\
  local method="$1" path="$2" body="${3:-}" v4="-4"
  [ "${CF_NO_IPV4:-0}" = "1" ] && v4=""
  if [ -n "$body" ]; then
    curl $v4 -sS -X "$method" "${API}${path}" -H "Authorization: Bearer ${CF_TOKEN}" -H "Content-Type: application/json" --data "$body"
  else
    curl $v4 -sS -X "$method" "${API}${path}" -H "Authorization: Bearer ${CF_TOKEN}" -H "Content-Type: application/json"
  fi
}

jget() {

  # - jget <dot.path> — read a value from stdin JSON; numeric segment = array index. blank on miss.  - \\
  # - MUST use -c (not `python3 -`): the JSON arrives on stdin via pipe; `-` would read the program  - \\
  # - from stdin and clobber the data.                                                                - \\
  python3 -c '
import sys, json
path = sys.argv[1].split(".")
try:
    d = json.load(sys.stdin)
    for k in path:
        d = d[int(k)] if k.lstrip("-").isdigit() else d[k]
    print(d if not isinstance(d, (dict, list)) else json.dumps(d))
except Exception:
    print("")
' "$1"
}

jvalue() {

  # - jvalue — json-encode result.value from stdin (robust scalar compare: "on" vs on, 0 vs "0").    - \\
  python3 -c 'import sys,json
try: print(json.dumps(json.load(sys.stdin)["result"]["value"]))
except Exception: print("")'
}

resolve_zone() {

  if [ -n "${CF_ZONE_ID:-}" ]; then ZID="$CF_ZONE_ID"; ZPLAN="(preset)"; return; fi
  local resp; resp="$(api GET "/zones?name=${ZONE_NAME}")"
  [ "$(printf '%s' "$resp" | jget success)" = "True" ] || { echo "zone lookup failed: $(printf '%s' "$resp" | jget errors.0.message)" >&2; exit 1; }
  ZID="$(printf '%s' "$resp" | jget result.0.id)"
  ZPLAN="$(printf '%s' "$resp" | jget result.0.plan.name)"
  [ -n "$ZID" ] || { echo "zone ${ZONE_NAME} not visible to this token" >&2; exit 1; }
}

# !!! safe settings (PATCH /zones/{id}/settings/{id}) — the 14 verified-safe changes !!! \\
safe_settings() {

  printf 'http3 "on"\ntls_1_3 %s\n0rtt %s\nhttp2 "on"\nmin_tls_version "1.2"\nrocket_loader "off"\nmirage "off"\npolish "off"\nemail_obfuscation "off"\nserver_side_exclude "off"\nhotlink_protection "off"\nalways_online "off"\nspeed_brain "off"\nfonts "off"\nbrowser_cache_ttl 0\n' "$TLS13_VALUE" "$ZRT_VALUE"
}

apply_safe() {

  resolve_zone
  echo "zone: ${ZONE_NAME} (${ZID})  plan: ${ZPLAN}"
  [ "$APPLY" = "1" ] && echo "MODE: APPLY (writing changes)" || echo "MODE: dry-run (no changes — pass --apply to write)"
  echo "tls_1_3 target: ${TLS13_VALUE} ($([ "${CF_ZRT:-0}" = 1 ] && echo '0-RTT ON — ensure Redis nonce store is cluster-wide' || echo '1-RTT only; set CF_ZRT=1 for 0-RTT after Redis check'))"
  echo
  while read -r sid target; do
    [ -z "$sid" ] && continue
    local resp ok cur
    resp="$(api GET "/zones/${ZID}/settings/${sid}")"
    ok="$(printf '%s' "$resp" | jget success)"
    if [ "$ok" != "True" ]; then
      printf '  %-22s SKIP (unavailable on plan: %s)\n' "$sid" "$(printf '%s' "$resp" | jget errors.0.message)"
      continue
    fi
    cur="$(printf '%s' "$resp" | jvalue)"
    if [ "$cur" = "$target" ]; then
      printf '  %-22s already %s\n' "$sid" "$cur"
      continue
    fi
    if [ "$APPLY" = "1" ]; then
      resp="$(api PATCH "/zones/${ZID}/settings/${sid}" "{\"value\":${target}}")"
      if [ "$(printf '%s' "$resp" | jget success)" = "True" ]; then
        printf '  %-22s %s -> %s  OK\n' "$sid" "$cur" "$(printf '%s' "$resp" | jvalue)"
      else
        printf '  %-22s %s -> %s  FAILED: %s\n' "$sid" "$cur" "$target" "$(printf '%s' "$resp" | jget errors.0.message)"
      fi
    else
      printf '  %-22s %s => %s  (would change)\n' "$sid" "$cur" "$target"
    fi
  done < <(safe_settings)
  echo
  echo "done. re-run 'recon' to verify, and review danger flags."
}

# !!! recon — read-only live state + danger flags !!! \\
recon() {

  resolve_zone
  echo "==================== CLOUDFLARE RECON: ${ZONE_NAME} ===================="
  echo "zone id : ${ZID}"
  echo "plan    : ${ZPLAN}"
  echo
  echo "---- zone settings ----"
  local sid
  for sid in http3 http2 tls_1_3 0rtt min_tls_version ssl security_level challenge_ttl \
             browser_check browser_cache_ttl cache_level rocket_loader mirage polish \
             email_obfuscation server_side_exclude hotlink_protection always_online \
             speed_brain fonts brotli early_hints websockets always_use_https \
             opportunistic_encryption automatic_https_rewrites automatic_platform_optimization \
             origin_h2_max_streams development_mode; do
    local resp ok val
    resp="$(api GET "/zones/${ZID}/settings/${sid}")"
    ok="$(printf '%s' "$resp" | jget success)"
    if [ "$ok" = "True" ]; then
      val="$(printf '%s' "$resp" | jvalue)"
      printf '  %-30s %s\n' "$sid" "$val"
    else
      printf '  %-30s (n/a: %s)\n' "$sid" "$(printf '%s' "$resp" | jget errors.0.message)"
    fi
  done

  echo
  echo "---- bot management (Bot Fight Mode / SBFM) ----"
  local bm; bm="$(api GET "/zones/${ZID}/bot_management")"
  if [ "$(printf '%s' "$bm" | jget success)" = "True" ]; then
    printf '  fight_mode               %s\n' "$(printf '%s' "$bm" | jget result.fight_mode)"
    printf '  sbfm_definitely_automated %s\n' "$(printf '%s' "$bm" | jget result.sbfm_definitely_automated)"
    printf '  sbfm_likely_automated     %s\n' "$(printf '%s' "$bm" | jget result.sbfm_likely_automated)"
    printf '  sbfm_static_resource_prot %s\n' "$(printf '%s' "$bm" | jget result.sbfm_static_resource_protection)"
  else
    printf '  (n/a: %s)\n' "$(printf '%s' "$bm" | jget errors.0.message)"
  fi

  echo
  echo "---- legacy page rules (watch for stale Cache Everything) ----"
  local pr; pr="$(api GET "/zones/${ZID}/pagerules")"
  if [ "$(printf '%s' "$pr" | jget success)" = "True" ]; then
    printf '%s' "$pr" | python3 -c 'import sys,json
d=json.load(sys.stdin).get("result",[])
if not d: print("  (none)")
for r in d:
    tgt=";".join(t.get("constraint",{}).get("value","") for t in r.get("targets",[]))
    acts=",".join(a.get("id","") for a in r.get("actions",[]))
    flag=" <-- CACHE-EVERYTHING!" if any(a.get("id")=="cache_level" and a.get("value")=="cache_everything" for a in r.get("actions",[])) else ""
    print("  ["+str(r.get("status"))+"] "+tgt+" :: "+acts+flag)'
  else
    printf '  (n/a: %s)\n' "$(printf '%s' "$pr" | jget errors.0.message)"
  fi

  echo
  echo "---- ruleset entrypoints (ids needed for cache/waf/ratelimit rules) ----"
  local rs; rs="$(api GET "/zones/${ZID}/rulesets")"
  if [ "$(printf '%s' "$rs" | jget success)" = "True" ]; then
    printf '%s' "$rs" | python3 -c 'import sys,json
want={"http_request_cache_settings","http_request_firewall_custom","http_ratelimit"}
d=json.load(sys.stdin).get("result",[])
seen={r.get("phase"):r.get("id") for r in d if r.get("phase") in want and r.get("kind")=="zone"}
for p in want:
    print("  "+p.ljust(34)+" "+seen.get(p,"(no entrypoint yet - created on first rule)"))'
  else
    printf '  (n/a: %s)\n' "$(printf '%s' "$rs" | jget errors.0.message)"
  fi

  echo
  echo "==================== DANGER FLAGS ===================="
  danger_flags
}

danger_flags() {

  # - re-reads the handful of break-the-fleet settings and shouts if any is in a bad state.          - \\
  local found=0
  local fm; fm="$(api GET "/zones/${ZID}/bot_management" | jget result.fight_mode)"
  if [ "$fm" = "True" ]; then echo "  [CRITICAL] Bot Fight Mode is ON — hard-blocks ALL executors/bots/WS (unskippable). Turn OFF."; found=1; fi
  local sl; sl="$(api GET "/zones/${ZID}/settings/security_level" | jvalue)"
  case "$sl" in '"high"'|'"under_attack"') echo "  [CRITICAL] security_level=$sl — challenges machine traffic. Set \"medium\"."; found=1;; esac
  local ssl; ssl="$(api GET "/zones/${ZID}/settings/ssl" | jvalue)"
  [ "$ssl" = '"flexible"' ] && { echo "  [CRITICAL] SSL mode=flexible — plaintext to origin, breaks HTTPS contract. Set Full (Strict)."; found=1; }
  local mt; mt="$(api GET "/zones/${ZID}/settings/min_tls_version" | jvalue)"
  [ "$mt" = '"1.3"' ] && { echo "  [CRITICAL] min_tls_version=1.3 — hard-rejects TLS1.2-only executors. Set \"1.2\"."; found=1; }
  local rl; rl="$(api GET "/zones/${ZID}/settings/rocket_loader" | jvalue)"
  [ "$rl" = '"on"' ] && { echo "  [WARN] rocket_loader=on — risk of mutating .lua/.luau bodies. Set off."; found=1; }
  local apo; apo="$(api GET "/zones/${ZID}/settings/automatic_platform_optimization" | jget result.value.enabled)"
  [ "$apo" = "True" ] && { echo "  [CRITICAL] APO enabled — edge-caches dynamic/auth HTML. Disable."; found=1; }
  local ws; ws="$(api GET "/zones/${ZID}/settings/websockets" | jvalue)"
  [ "$ws" = '"off"' ] && { echo "  [CRITICAL] websockets=off — breaks every /ws/* upgrade. Set on."; found=1; }
  [ "$found" = "0" ] && echo "  none — no break-the-fleet settings detected."
}

# !!! rules — read-only show + ready-to-run commands for the rulesets layer (CONFIRM_FIRST) !!! \\
show_rules() {

  resolve_zone
  local rs; rs="$(api GET "/zones/${ZID}/rulesets")"
  local cache_id waf_id rl_id
  cache_id="$(printf '%s' "$rs" | python3 -c 'import sys,json;d=json.load(sys.stdin).get("result",[]);print(next((r["id"] for r in d if r.get("phase")=="http_request_cache_settings" and r.get("kind")=="zone"),""))')"
  waf_id="$(printf '%s' "$rs" | python3 -c 'import sys,json;d=json.load(sys.stdin).get("result",[]);print(next((r["id"] for r in d if r.get("phase")=="http_request_firewall_custom" and r.get("kind")=="zone"),""))')"
  rl_id="$(printf '%s' "$rs" | python3 -c 'import sys,json;d=json.load(sys.stdin).get("result",[]);print(next((r["id"] for r in d if r.get("phase")=="http_ratelimit" and r.get("kind")=="zone"),""))')"

  echo "==================== RULESETS (CONFIRM_FIRST — review before applying) ===================="
  echo "zone id: ${ZID}"
  echo "cache entrypoint    : ${cache_id:-<none yet>}"
  echo "firewall entrypoint : ${waf_id:-<none yet>}"
  echo "ratelimit entrypoint: ${rl_id:-<none yet>}"
  echo
  echo ">>> CURRENT cache rules (PUT replaces this whole array — merge, do not clobber):"
  if [ -n "$cache_id" ]; then api GET "/zones/${ZID}/rulesets/${cache_id}" | python3 -m json.tool 2>/dev/null | sed -n '1,80p'; else echo "  (no cache entrypoint yet)"; fi
  echo
  echo ">>> RECOMMENDED cache rules (cf-01 bypass dynamic + cf-02 edge-cache the 2 bootstrap .luau). Run:"
  cat <<EOF
  api PUT /zones/${ZID}/rulesets/${cache_id:-<CACHE_ID>} with rules:
  [
    {"action":"set_cache_settings","action_parameters":{"cache":false},
     "expression":"(starts_with(http.request.uri.path,\"/api/\")) or (starts_with(http.request.uri.path,\"/ws/\")) or (starts_with(http.request.uri.path,\"/scripts/v4/loaders/\")) or (starts_with(http.request.uri.path,\"/scripts/v4/req/luaegisdev.luau\")) or (http.request.uri.path eq \"/api/executor-compability.lua\") or (starts_with(http.request.uri.path,\"/server/sync\")) or (starts_with(http.request.uri.path,\"/ads/\")) or (starts_with(http.request.uri.path,\"/ad-reward/\"))",
     "description":"bypass cache: dynamic + auth + ws + dynamic-loader + reward + sync"},
    {"action":"set_cache_settings","action_parameters":{"cache":true,"edge_ttl":{"mode":"respect_origin","status_code_ttl":[{"status_code_range":{"from":300,"to":499},"value":0},{"status_code_range":{"from":500},"value":-1}]},"browser_ttl":{"mode":"respect_origin"},"respect_strong_etags":true},
     "expression":"(http.request.uri.path eq \"/scripts/v4/req/luaegisinit.luau\") or (http.request.uri.path eq \"/scripts/v4/req/_ui.message.luau\")",
     "description":"edge-cache the 2 bootstrap modules, honor origin s-maxage=300 + strong ETag"}
  ]
EOF
  echo
  echo ">>> RECOMMENDED WAF skip (cf-04) — exempt machine paths from challenge layers (firewall_custom phase):"
  echo "  skip products [bic,securityLevel,uaBlock,hot,zoneLockdown] + phases [sbfm,managed] for /api,/scripts/v4,/ws"
  echo ">>> RECOMMENDED rate-limit (cf-06) — keyed on Authorization+ip+colo, SIZE period above real RPS first."
  echo
  echo "NOTE: applying these is a deliberate second step. GET the current arrays above, MERGE your rule in,"
  echo "      then PUT. Sizing the rate-limit requires real heartbeat/poll RPS (see open questions)."
}

# !!! dispatch !!! \\
case "$CMD" in
  recon)  recon ;;
  safe)   apply_safe ;;
  rules)  show_rules ;;
  danger) resolve_zone; danger_flags ;;
  *) echo "usage: cf_tune.sh {recon|safe [--apply]|rules|danger}" >&2; exit 1 ;;
esac
