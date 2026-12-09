#!/usr/bin/env bash
# ============================================================================
# GuildNet — Casper Testnet/Mainnet Upgrade Script
#
# Rebuilds the Odra Wasm contracts and upgrades one or all upgradable
# GuildNet contracts in place using `src/bin/upgrade.rs`.
#
# Usage:
#   chmod +x upgrade.sh
#   ./upgrade.sh coordinator                  # uses TASK_COORDINATOR_PACKAGE_HASH from .env
#   ./upgrade.sh coordinator hash-...         # explicit package hash
#   ./upgrade.sh registry [hash-...]
#   ./upgrade.sh reputation [hash-...]
#   ./upgrade.sh all                          # upgrades all 3 using .env hashes
# ============================================================================

set -euo pipefail

if [ "$#" -lt 1 ] || [ "$#" -gt 2 ]; then
  echo "Usage: $0 <registry|reputation|coordinator|all> [package-hash]" >&2
  exit 1
fi

# Load .env safely if present
if [ -f .env ]; then
  set -a
  # shellcheck disable=SC1091
  source .env
  set +a
fi

SECRET_KEY="${ODRA_CASPER_LIVENET_SECRET_KEY_PATH:-${CASPER_SECRET_KEY_PATH:-./keys/secret_key.pem}}"
export ODRA_CASPER_LIVENET_SECRET_KEY_PATH="$SECRET_KEY"
export ODRA_CASPER_LIVENET_NODE_ADDRESS="${ODRA_CASPER_LIVENET_NODE_ADDRESS:-${CASPER_NODE_ADDRESS:-https://node.testnet.cspr.cloud}}"
export ODRA_CASPER_LIVENET_EVENTS_URL="${ODRA_CASPER_LIVENET_EVENTS_URL:-https://node.testnet.cspr.cloud/events}"
export ODRA_CASPER_LIVENET_CHAIN_NAME="${ODRA_CASPER_LIVENET_CHAIN_NAME:-${CASPER_CHAIN_NAME:-casper-test}}"

if [ ! -f "$SECRET_KEY" ]; then
  echo "  ✗ Secret key not found: $SECRET_KEY" >&2
  exit 1
fi

echo "═══════════════════════════════════════════════════════════"
echo " GuildNet — Build & Upgrade ($1 on ${ODRA_CASPER_LIVENET_CHAIN_NAME})"
echo "═══════════════════════════════════════════════════════════"
echo " Node : ${ODRA_CASPER_LIVENET_NODE_ADDRESS}"
echo " Key  : ${ODRA_CASPER_LIVENET_SECRET_KEY_PATH}"
echo "═══════════════════════════════════════════════════════════"

echo "[1/2] Building Odra Wasm contracts…"
cargo odra build

echo "[2/2] Upgrading contract(s)…"
cargo run --bin upgrade --features=livenet -- "$@"
