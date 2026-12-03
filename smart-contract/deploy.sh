#!/usr/bin/env bash
# ============================================================================
# GuildNet — Casper Testnet/Mainnet Deploy Script
#
# Builds the three Odra Wasm contracts and deploys + wires them together
# using the Odra livenet deployer (`src/bin/deploy.rs`).
#
# Prerequisites:
#   1. cargo-odra installed     (cargo install cargo-odra --locked)
#   2. Keys generated           (casper-client keygen ./keys)
#   3. Account funded           (https://testnet.cspr.live/tools/faucet)
#   4. .env configured          (cp .env.sample .env)
#
# Usage:
#   chmod +x deploy.sh && ./deploy.sh
# ============================================================================

set -euo pipefail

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
  echo "    Generate one with: casper-client keygen ./keys" >&2
  exit 1
fi

echo "═══════════════════════════════════════════════════════════"
echo " GuildNet — Build & Deploy (${ODRA_CASPER_LIVENET_CHAIN_NAME})"
echo "═══════════════════════════════════════════════════════════"
echo " Node : ${ODRA_CASPER_LIVENET_NODE_ADDRESS}"
echo " Key  : ${ODRA_CASPER_LIVENET_SECRET_KEY_PATH}"
echo "═══════════════════════════════════════════════════════════"

echo "[1/2] Building Odra Wasm contracts…"
cargo odra build

echo "[2/2] Deploying and wiring AgentRegistry, AgentReputation, TaskCoordinator…"
cargo run --bin deploy --features=livenet
