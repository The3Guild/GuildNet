//! GuildNet livenet deploy script.
//!
//! Deploys AgentRegistry, AgentReputation, and TaskCoordinator to Casper
//! Testnet (or Mainnet) in the correct order and wires them together.
//!
//! Run with:
//!   cargo run --bin deploy --features=livenet
//!
//! Reads configuration from environment variables (or a .env file):
//!   ODRA_CASPER_LIVENET_NODE_ADDRESS
//!   ODRA_CASPER_LIVENET_SECRET_KEY_PATH
//!   ODRA_CASPER_LIVENET_EVENTS_URL
//!   ODRA_CASPER_LIVENET_CHAIN_NAME
//!   UPGRADABLE          (optional, default: "true" — set "false" to lock packages)
//!   DEMO_AGENT_ENDPOINT (optional A2A URL — if set, registers deployer as a demo agent)
//!
//! See .env.sample for the full list of required variables.

use guildnet::{
    agent_registry::AgentRegistry,
    agent_reputation::AgentReputation,
    task_coordinator::{TaskCoordinator, TaskCoordinatorInitArgs},
    x402,
};
use odra::casper_types::U512;
use odra::host::{Deployer, HostEnv, InstallConfig, NoArgs};
use odra::prelude::{Address, Addressable};
use odra_casper_livenet_env::env;

fn format_contract_hash(addr: &Address) -> String {
    let bytes = x402::address_to_bytes32(addr);
    format!("hash-{}", hex::encode(bytes))
}

fn main() {
    // Gas budget constants (in motes)
    const DEPLOY_GAS:   u64 = 450_000_000_000; // 450 CSPR per deployment
    const CALL_GAS:     u64 =   3_000_000_000; //   3 CSPR per call
    const REGISTER_GAS: u64 =   5_000_000_000; //   5 CSPR for register calls

    let chain_name = std::env::var("ODRA_CASPER_LIVENET_CHAIN_NAME")
        .unwrap_or_else(|_| "casper-test".to_string());

    let upgradable = std::env::var("UPGRADABLE")
        .map(|v| !matches!(v.trim().to_ascii_lowercase().as_str(), "false" | "0" | "no"))
        .unwrap_or(true);

    let env: HostEnv = env();
    let deployer = env.caller();

    println!("═══════════════════════════════════════════════════════════");
    println!(" GuildNet — Casper Deploy ({chain_name})");
    println!("═══════════════════════════════════════════════════════════");
    println!(" Deployer : {:?}", deployer);
    println!(
        " Mode     : {}",
        if upgradable {
            "upgradable (unlocked package)"
        } else {
            "immutable (locked package)"
        }
    );
    println!();

    // ── 1. Deploy AgentRegistry ───────────────────────────────────────────
    println!("[1/6] Deploying AgentRegistry…");
    env.set_gas(DEPLOY_GAS);
    let mut registry = AgentRegistry::deploy_with_cfg(
        &env,
        NoArgs,
        InstallConfig::new::<AgentRegistry>(upgradable, true),
    );
    let reg_hash = format_contract_hash(&registry.address());
    println!("      ✓ AgentRegistry   : {reg_hash}");

    // ── 2. Deploy AgentReputation ─────────────────────────────────────────
    println!("[2/6] Deploying AgentReputation…");
    env.set_gas(DEPLOY_GAS);
    let mut reputation = AgentReputation::deploy_with_cfg(
        &env,
        NoArgs,
        InstallConfig::new::<AgentReputation>(upgradable, true),
    );
    let rep_hash = format_contract_hash(&reputation.address());
    println!("      ✓ AgentReputation : {rep_hash}");

    // ── 3. Deploy TaskCoordinator ─────────────────────────────────────────
    // TaskCoordinator derives its own contract_package_hash from self_address()
    println!("[3/6] Deploying TaskCoordinator…");
    env.set_gas(DEPLOY_GAS);
    let coordinator = TaskCoordinator::deploy_with_cfg(
        &env,
        TaskCoordinatorInitArgs {
            registry:    registry.address(),
            reputation:  reputation.address(),
            coordinator: deployer,
            chain_name:  chain_name.clone(),
        },
        InstallConfig::new::<TaskCoordinator>(upgradable, true),
    );
    let coord_hash = format_contract_hash(&coordinator.address());
    println!("      ✓ TaskCoordinator : {coord_hash}");

    // ── 4. Wire AgentReputation → knows TaskCoordinator + AgentRegistry ───
    println!("[4/6] Configuring AgentReputation (coordinator + registry)…");
    env.set_gas(CALL_GAS);
    reputation.configure(coordinator.address(), registry.address());
    println!("      ✓ Done");

    // ── 5. Wire AgentRegistry → knows AgentReputation ────────────────────
    println!("[5/6] Configuring AgentRegistry (reputation_contract)…");
    env.set_gas(CALL_GAS);
    registry.set_reputation_contract(reputation.address());
    println!("      ✓ Done");

    // ── 6. Optional demo agent registration ───────────────────────────────
    if let Some(demo_endpoint) = std::env::var("DEMO_AGENT_ENDPOINT")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
    {
        let capability = std::env::var("DEMO_AGENT_CAPABILITY")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "research".to_string());
        println!("[6/6] Registering deployer as demo `{capability}` agent ({demo_endpoint})…");
        env.set_gas(REGISTER_GAS);
        registry.register(
            demo_endpoint,
            capability.clone(),
            U512::from(500_000_000u64), // 0.5 CSPR per task
        );
        println!("      ✓ {capability} agent registered (deployer account)");
    } else {
        println!("[6/6] Skipping demo agent registration (set DEMO_AGENT_ENDPOINT to enable)");
    }

    let explorer = if chain_name == "casper" {
        "https://cspr.live"
    } else {
        "https://testnet.cspr.live"
    };

    // ── Summary ───────────────────────────────────────────────────────────
    println!();
    println!("═══════════════════════════════════════════════════════════");
    println!(" Deployment complete — copy these into backend/.env & render.yaml");
    println!("═══════════════════════════════════════════════════════════");
    println!(" AGENT_REGISTRY_HASH={reg_hash}");
    println!(" AGENT_REPUTATION_HASH={rep_hash}");
    println!(" TASK_COORDINATOR_HASH={coord_hash}");
    println!("═══════════════════════════════════════════════════════════");
    println!();
    println!(" Explorer links:");
    println!("   {explorer}/contract-package/{}", reg_hash.trim_start_matches("hash-"));
    println!("   {explorer}/contract-package/{}", rep_hash.trim_start_matches("hash-"));
    println!("   {explorer}/contract-package/{}", coord_hash.trim_start_matches("hash-"));
    println!("═══════════════════════════════════════════════════════════");
}
