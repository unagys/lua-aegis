#!/bin/bash
# - prestart guard (start:ws): free $PORT BEFORE the custom WS server binds. fixes the EADDRINUSE  - \\
# - crash-loop where an orphan node (npm tidak forward SIGTERM ke child tsx → reparented ke PID 1)  - \\
# - tetap nahan :3001 lintas pm2 restart. selama loop itu jalan, WS keep-alive mati dan tiap sesi    - \\
# - loader yang aktif lapse TTL-nya → mass "Session Expired". bunuh listener basi di sini biar       - \\
# - proses baru bisa bind bersih. best-effort: NEVER fails the start (always exit 0).                 - \\
set -uo pipefail

# - same default as server.ts (process.env.PORT ?? 3001 di prod). honor an explicit PORT override. - \\
PORT="${PORT:-3001}"

if command -v fuser >/dev/null 2>&1; then
  if fuser -k "${PORT}/tcp" >/dev/null 2>&1; then
    echo "[ - FREE_PORT - ] killed stale listener on :${PORT} (fuser)"
  fi
elif command -v lsof >/dev/null 2>&1; then
  PIDS="$(lsof -ti "tcp:${PORT}" -sTCP:LISTEN 2>/dev/null || true)"
  if [ -n "${PIDS}" ]; then
    echo "${PIDS}" | xargs -r kill -9 2>/dev/null || true
    echo "[ - FREE_PORT - ] killed stale listener(s) on :${PORT} (lsof): ${PIDS}"
  fi
else
  echo "[ - FREE_PORT - ] no fuser/lsof available — skipping port pre-clear"
fi

# - tiny settle so the OS fully releases the socket before listen() retries. - \\
sleep 0.5
exit 0
