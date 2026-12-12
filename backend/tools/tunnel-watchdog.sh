#!/usr/bin/env bash
# Tunel k testovací DB (Railway Postgres → 127.0.0.1:55450) s hlídáním: každých 20 s zkusí
# dotaz do kz_rust; dvě chyby po sobě = tunel shodit a otevřít znovu. Spouštět z kořene repa.
cd "$(dirname "$0")/../.."
DB=$(grep -E '^DATABASE_URL=' backend/.env | cut -d= -f2-)
PG=$(ls -d medusa_backend/node_modules/.pnpm/pg@*/node_modules/pg | head -1)
PG_ABS="$(cd "$PG" && pwd -W)"
ping_db() {
  # Skript ze souboru: inline `node -e` přes Voltu vracel 0, i když tunel nežil.
  node backend/tools/db-ping.cjs "$DB" "$PG_ABS"
}
start_tunnel() {
  railway connect Postgres --tunnel-only --port 55450 -p 710cff4e-9702-424c-9c1e-3dd6b7457452 -e production > backend/.logs/tunnel.log 2>&1 &
  TPID=$!
  echo "$(date +%H:%M:%S) tunel spuštěn (pid $TPID)"
}
stop_tunnel() {
  kill "$TPID" 2>/dev/null
  # Railway CLI pouští vlastní `ssh -L 127.0.0.1:55450:…`; když CLI zemře, ssh zůstane sirotkem,
  # drží port s mrtvým přeposíláním a každý nový tunel padá na „port already in use“ (11. 12.).
  powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { \$_.CommandLine -like '*connect Postgres --tunnel-only --port 55450*' -or (\$_.Name -eq 'ssh.exe' -and \$_.CommandLine -like '*127.0.0.1:55450:*') } | ForEach-Object { Stop-Process -Id \$_.ProcessId -Force }" 2>/dev/null
}
trap 'stop_tunnel; exit 0' INT TERM
start_tunnel
sleep 8
fails=0
while true; do
  if ping_db; then
    [ $fails -ge 2 ] && echo "$(date +%H:%M:%S) DB zase dostupná"
    fails=0
  else
    fails=$((fails + 1))
    if [ $((fails % 2)) -eq 0 ]; then
      echo "$(date +%H:%M:%S) tunel nefunguje — restartuji"
      stop_tunnel; sleep 2; start_tunnel; sleep 8
    fi
  fi
  sleep 20
done
