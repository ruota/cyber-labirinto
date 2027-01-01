#!/usr/bin/env bash
# Validates the non-JS/Python integrations:
#   - integrations/nginx/cyber-labirinto.lua  -> LuaJIT bytecode compile (syntax)
#   - integrations/nginx/nginx.conf.example   -> nginx -t with a temporary wrapper
# Missing tools are reported and skipped (CI installs them).
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
fail=0

if command -v luajit >/dev/null 2>&1; then
  if luajit -bl "$ROOT/integrations/nginx/cyber-labirinto.lua" /dev/null >/dev/null 2>&1; then
    echo "lua: syntax OK (luajit -bl)"
  else
    echo "lua: SYNTAX ERROR"; luajit -bl "$ROOT/integrations/nginx/cyber-labirinto.lua" /dev/null; fail=1
  fi
else
  echo "lua: luajit not installed (skipped)"
fi

if command -v nginx >/dev/null 2>&1; then
  TMP="$(mktemp -d)"
  cleanup() { rm -rf "$TMP"; }
  trap cleanup EXIT
  cat > "$TMP/nginx.conf" <<CONF
worker_processes 1;
error_log $TMP/error.log;
pid $TMP/nginx.pid;
events { worker_connections 64; }
http {
  access_log off;
  client_body_temp_path $TMP/body;
  proxy_temp_path $TMP/proxy;
  fastcgi_temp_path $TMP/fastcgi;
  uwsgi_temp_path $TMP/uwsgi;
  scgi_temp_path $TMP/scgi;
  include $ROOT/integrations/nginx/nginx.conf.example;
}
CONF
  # `listen 80` needs privileges to bind; use sudo when available (CI runners have it).
  NGINX_TEST=(nginx -t)
  if [ "$(id -u)" != "0" ] && command -v sudo >/dev/null 2>&1 && sudo -n true >/dev/null 2>&1; then
    NGINX_TEST=(sudo -n nginx -t)
    chmod -R a+rX "$TMP"
  fi
  if "${NGINX_TEST[@]}" -c "$TMP/nginx.conf" -p "$TMP" >"$TMP/out" 2>&1 && grep -q "syntax is ok" "$TMP/out"; then
    echo "nginx: config OK (nginx -t)"
  else
    echo "nginx: CONFIG ERROR"; cat "$TMP/out"; fail=1
  fi
else
  echo "nginx: not installed (skipped)"
fi

# TypeScript example syntax: use bun if present, else Node's type-stripping
# parser (Node >= 22.18/24), else skip.
TS_FILES=(
  "$ROOT/examples/deno/main.ts"
  "$ROOT/examples/bun/server.ts"
  "$ROOT/examples/nextjs/middleware.ts"
  "$ROOT/test-fixtures/bun-server.ts"
  "$ROOT/test-fixtures/deno-server.ts"
)
if command -v bun >/dev/null 2>&1; then
  ts_ok=1
  for f in "${TS_FILES[@]}"; do
    if ! bun build "$f" --no-bundle --outfile /dev/null >/dev/null 2>&1; then echo "ts: SYNTAX ERROR in $f"; ts_ok=0; fi
  done
  [ "$ts_ok" = 1 ] && echo "ts: syntax OK (bun build)" || fail=1
else
  node_major="${NODE_MAJOR:-$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)}"
  if [ "$node_major" -ge 23 ] 2>/dev/null; then
    ts_ok=1
    for f in "${TS_FILES[@]}"; do
      if ! node --check "$f" >/dev/null 2>&1; then echo "ts: SYNTAX ERROR in $f"; ts_ok=0; fi
    done
    [ "$ts_ok" = 1 ] && echo "ts: syntax OK (node --check)" || fail=1
  else
    echo "ts: bun/Node>=23 not available (skipped)"
  fi
fi

exit $fail
