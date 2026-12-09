//! GuildNet livenet upgrade script.
//!
//! Upgrades one or all previously deployed **upgradable** GuildNet contracts
//! (`AgentRegistry`, `AgentReputation`, `TaskCoordinator`) in place while
//! preserving their package hashes and on-chain state.
//!
//! Requirements:
//!   - Target contract package must have been deployed with `odra_cfg_is_upgradable = true`
//!     (the default in `deploy.rs`).
//!   - `ODRA_CASPER_LIVENET_SECRET_KEY_PATH` must be the same deployer account that
//!     holds the contract package access URef.
//!   - Run `cargo odra build` before running this binary so `wasm/*.wasm` is up to date.
//!
//! Usage:
//!   cargo run --bin upgrade --features=livenet -- registry [hash-...]
//!   cargo run --bin upgrade --features=livenet -- reputation [hash-...]
//!   cargo run --bin upgrade --features=livenet -- coordinator [hash-...]
//!   cargo run --bin upgrade --features=livenet -- all
//!
//! When `[hash-...]` is omitted (or when upgrading `all`), package hashes are
//! read from environment variables:
//!   AGENT_REGISTRY_PACKAGE_HASH   (fallback: AGENT_REGISTRY_HASH)
//!   AGENT_REPUTATION_PACKAGE_HASH (fallback: AGENT_REPUTATION_HASH)
//!   TASK_COORDINATOR_PACKAGE_HASH (fallback: TASK_COORDINATOR_HASH)

use std::str::FromStr;

use guildnet::{
    agent_registry::AgentRegistry,
    agent_reputation::AgentReputation,
    task_coordinator::TaskCoordinator,
    x402,
};
use odra::host::{Deployer, HostEnv, NoArgs};
use odra::prelude::{Address, Addressable};
use odra_casper_livenet_env::env;

const DEFAULT_UPGRADE_GAS: u64 = 450_000_000_000; // 450 CSPR

#[derive(Clone, Copy, Debug)]
enum Target {
    Registry,
    Reputation,
    Coordinator,
}

impl Target {
    fn display_name(self) -> &'static str {
        match self {
            Target::Registry => "AgentRegistry",
            Target::Reputation => "AgentReputation",
            Target::Coordinator => "TaskCoordinator",
        }
    }

    fn env_keys(self) -> (&'static str, &'static str) {
        match self {
            Target::Registry => ("AGENT_REGISTRY_PACKAGE_HASH", "AGENT_REGISTRY_HASH"),
            Target::Reputation => ("AGENT_REPUTATION_PACKAGE_HASH", "AGENT_REPUTATION_HASH"),
            Target::Coordinator => ("TASK_COORDINATOR_PACKAGE_HASH", "TASK_COORDINATOR_HASH"),
        }
    }
}

fn usage() -> ! {
    eprintln!(
        "Usage:\n  \
         cargo run --bin upgrade --features=livenet -- <registry|reputation|coordinator> [package-hash]\n  \
         cargo run --bin upgrade --features=livenet -- all\n\n\
         Accepted hash formats:\n  \
         hash-<64-hex> | contract-package-<64-hex> | package-<64-hex> | <64-hex>\n\n\
         Environment variable fallbacks:\n  \
         AGENT_REGISTRY_PACKAGE_HASH   (or AGENT_REGISTRY_HASH)\n  \
         AGENT_REPUTATION_PACKAGE_HASH (or AGENT_REPUTATION_HASH)\n  \
         TASK_COORDINATOR_PACKAGE_HASH (or TASK_COORDINATOR_HASH)\n  \
         UPGRADE_GAS                   (default: {DEFAULT_UPGRADE_GAS} motes)"
    );
    std::process::exit(1);
}

fn format_contract_hash(addr: &Address) -> String {
    let bytes = x402::address_to_bytes32(addr);
    format!("hash-{}", hex::encode(bytes))
}

/// Normalize common Casper package hash formats into Odra's `hash-<64-hex>` form.
fn parse_package_address(raw: &str) -> Result<Address, String> {
    let trimmed = raw.trim();
    let hex_part = trimmed
        .strip_prefix("hash-")
        .or_else(|| trimmed.strip_prefix("contract-package-wasm"))
        .or_else(|| trimmed.strip_prefix("contract-package-"))
        .or_else(|| trimmed.strip_prefix("package-"))
        .unwrap_or(trimmed);

    if hex_part.len() != 64 || !hex_part.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(format!(
            "invalid contract package hash '{trimmed}': expected 64 hex characters (optionally prefixed with hash-, package-, or contract-package-)"
        ));
    }

    let formatted = format!("hash-{}", hex_part.to_ascii_lowercase());
    Address::from_str(&formatted)
        .map_err(|e| format!("failed to parse address '{formatted}': {e:?}"))
}

fn resolve_target_address(target: Target, cli_hash: Option<&str>) -> Address {
    let raw = if let Some(hash) = cli_hash {
        hash.to_string()
    } else {
        let (primary, fallback) = target.env_keys();
        std::env::var(primary)
            .ok()
            .filter(|v| !v.trim().is_empty())
            .or_else(|| {
                std::env::var(fallback)
                    .ok()
                    .filter(|v| !v.trim().is_empty())
            })
            .unwrap_or_else(|| {
                eprintln!(
                    "✗ Missing package hash for {}. Pass it as a CLI argument or set {primary} (or {fallback}).",
                    target.display_name()
                );
                std::process::exit(1);
            })
    };

    parse_package_address(&raw).unwrap_or_else(|err| {
        eprintln!("✗ {}: {err}", target.display_name());
        std::process::exit(1);
    })
}

fn upgrade_one(env: &HostEnv, target: Target, addr: Address, gas: u64, explorer: &str) {
    let hash_str = format_contract_hash(&addr);
    println!("Upgrading {} ({hash_str})…", target.display_name());
    env.set_gas(gas);

    let result = match target {
        Target::Registry => AgentRegistry::try_upgrade(env, addr, NoArgs)
            .map(|r| format_contract_hash(&r.address())),
        Target::Reputation => AgentReputation::try_upgrade(env, addr, NoArgs)
            .map(|r| format_contract_hash(&r.address())),
        Target::Coordinator => TaskCoordinator::try_upgrade(env, addr, NoArgs)
            .map(|r| format_contract_hash(&r.address())),
    };

    match result {
        Ok(upgraded_hash) => {
            println!("  ✓ {} upgraded in place", target.display_name());
            println!(
                "  ✓ Explorer: {explorer}/contract-package/{}",
                upgraded_hash.trim_start_matches("hash-")
            );
        }
        Err(err) => {
            eprintln!("  ✗ Failed to upgrade {}: {err:?}", target.display_name());
            eprintln!("    Check that:");
            eprintln!("      1. The package was deployed upgradable (odra_cfg_is_upgradable = true).");
            eprintln!("      2. Your secret key is the original deployer account.");
            eprintln!("      3. You ran `cargo odra build` and have enough CSPR for gas.");
            std::process::exit(1);
        }
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.is_empty() || args.len() > 2 {
        usage();
    }

    let targets: Vec<(Target, Option<&str>)> = match args[0].to_ascii_lowercase().as_str() {
        "registry" | "agent_registry" | "agentregistry" => {
            vec![(Target::Registry, args.get(1).map(String::as_str))]
        }
        "reputation" | "agent_reputation" | "agentreputation" => {
            vec![(Target::Reputation, args.get(1).map(String::as_str))]
        }
        "coordinator" | "task_coordinator" | "taskcoordinator" => {
            vec![(Target::Coordinator, args.get(1).map(String::as_str))]
        }
        "all" => {
            if args.len() > 1 {
                eprintln!("✗ Do not pass a package hash argument with `all`; set env vars instead.");
                usage();
            }
            vec![
                (Target::Registry, None),
                (Target::Reputation, None),
                (Target::Coordinator, None),
            ]
        }
        _ => usage(),
    };

    // Resolve and validate all target hashes before sending any on-chain deploy.
    let plan: Vec<(Target, Address)> = targets
        .into_iter()
        .map(|(t, h)| (t, resolve_target_address(t, h)))
        .collect();

    let upgrade_gas = std::env::var("UPGRADE_GAS")
        .or_else(|_| std::env::var("DEPLOY_GAS"))
        .ok()
        .and_then(|v| v.trim().parse::<u64>().ok())
        .unwrap_or(DEFAULT_UPGRADE_GAS);

    let chain_name = std::env::var("ODRA_CASPER_LIVENET_CHAIN_NAME")
        .unwrap_or_else(|_| "casper-test".to_string());

    let explorer = if chain_name == "casper" {
        "https://cspr.live"
    } else {
        "https://testnet.cspr.live"
    };

    let env: HostEnv = env();
    let deployer = env.caller();

    println!("═══════════════════════════════════════════════════════════");
    println!(" GuildNet — Casper Contract Upgrade ({chain_name})");
    println!("═══════════════════════════════════════════════════════════");
    println!(" Deployer : {:?}", deployer);
    println!(" Gas/call : {} motes", upgrade_gas);
    println!();

    for (idx, (target, addr)) in plan.iter().enumerate() {
        println!("[{}/{}]", idx + 1, plan.len());
        upgrade_one(&env, *target, *addr, upgrade_gas, explorer);
        println!();
    }

    println!("═══════════════════════════════════════════════════════════");
    println!(" Upgrade complete — package hashes and state preserved");
    println!("═══════════════════════════════════════════════════════════");
}
