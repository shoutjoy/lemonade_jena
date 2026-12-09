#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
state="${XDG_STATE_HOME:-$HOME/.local/state}/lemonade-jena"
mkdir -p "$state"
if ! curl --fail --silent --max-time 2 http://127.0.0.1:13305/api/v1/health >/dev/null; then
  nohup "$root/bin/lemond" >>"$state/server.log" 2>&1 &
  server_pid=$!
  ready=false
  for ((i=0; i<60; i++)); do
    if curl --fail --silent --max-time 2 http://127.0.0.1:13305/api/v1/health >/dev/null; then ready=true; break; fi
    if ! kill -0 "$server_pid" 2>/dev/null; then break; fi
    sleep 1
  done
  if [[ "$ready" != true ]]; then echo "Server failed to start: $state/server.log" >&2; exit 1; fi
fi
if [[ "$(uname -s)" == Darwin ]]; then
  open "$root/app/lemonade-app.app"
else
  exec "$root/app/lemonade-app"
fi
