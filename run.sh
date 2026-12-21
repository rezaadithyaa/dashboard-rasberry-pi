#!/usr/bin/env bash
# ==============================================================================
# SmokeGuard Pi - Script Menjalankan Server Node.js
# ==============================================================================
cd "$(dirname "$0")"

echo "Memulai SmokeGuard Pi (Node.js)..."
exec node server.js
