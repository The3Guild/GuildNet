//! Integration tests verifying in-place upgrades across all three GuildNet
//! contracts preserve package addresses, wiring, escrowed tasks, and agent state.

use crate::{
    agent_registry::AgentRegistry,
    agent_reputation::AgentReputation,
    task_coordinator::{TaskCoordinator, TaskCoordinatorInitArgs},
    x402,
};
use odra::{
    casper_types::{bytesrepr::Bytes, PublicKey, U512},
    host::{Deployer, HostEnv, HostRef, InstallConfig, NoArgs},
    prelude::{Address, Addressable},
};

const CHAIN_NAME: &str = "casper-test";

fn u512_to_bytes32(value: &U512) -> [u8; 32] {
    let mut be64 = [0u8; 64];
    value.to_big_endian(&mut be64);
    let mut buf = [0u8; 32];
    buf.copy_from_slice(&be64[32..]);
    buf
}

fn sign_hire_auth(
    env: &HostEnv,
    pkg_hash: [u8; 32],
    signer: &Address,
    agent: &Address,
    amount: U512,
    nonce: [u8; 32],
    valid_after: u64,
    valid_before: u64,
) -> (PublicKey, Bytes) {
    let from_hash = x402::address_to_bytes32(signer);
    let to_hash = x402::address_to_bytes32(agent);
    let value_bytes = u512_to_bytes32(&amount);
    let domain = x402::guildnet_domain(CHAIN_NAME, pkg_hash);
    let digest = x402::compute_auth_digest(
        &domain,
        from_hash,
        to_hash,
        value_bytes,
        valid_after,
        valid_before,
        nonce,
    );
    let msg = Bytes::from(digest.to_vec());
    let pub_key = env.public_key(signer);
    let sig = env.sign_message(&msg, signer);
    (pub_key, sig)
}

#[test]
fn test_upgrade_all_contracts_preserves_state_and_wiring() {
    let env = odra_test::env();
    let deployer = env.get_account(0);
    let agent = env.get_account(1);
    let user = env.get_account(2);

    // 1. Deploy all three contracts as upgradable packages
    let mut registry = AgentRegistry::deploy_with_cfg(
        &env,
        NoArgs,
        InstallConfig::upgradable::<AgentRegistry>(),
    );
    let mut reputation = AgentReputation::deploy_with_cfg(
        &env,
        NoArgs,
        InstallConfig::upgradable::<AgentReputation>(),
    );
    let coordinator = TaskCoordinator::deploy_with_cfg(
        &env,
        TaskCoordinatorInitArgs {
            registry: registry.address(),
            reputation: reputation.address(),
            coordinator: deployer,
            chain_name: CHAIN_NAME.to_string(),
        },
        InstallConfig::upgradable::<TaskCoordinator>(),
    );

    let orig_registry_addr = registry.address();
    let orig_reputation_addr = reputation.address();
    let orig_coordinator_addr = coordinator.address();
    let orig_pkg_hash = coordinator.package_hash();

    // 2. Wire contracts and create pre-upgrade state
    reputation.configure(orig_coordinator_addr, orig_registry_addr);
    registry.set_reputation_contract(orig_reputation_addr);

    let price = U512::from(1_000_000_000u64);
    env.set_caller(agent);
    registry.register(
        "https://agent.guildnet.example/v1".to_string(),
        "research".to_string(),
        price,
    );

    env.set_caller(user);
    let task_id = coordinator
        .with_tokens(U512::from(3_000_000_000u64))
        .create_task("pre-upgrade escrowed task".to_string(), true);

    // 3. Upgrade all three contracts in place as deployer
    env.set_caller(deployer);
    let registry = AgentRegistry::try_upgrade(&env, orig_registry_addr, NoArgs)
        .expect("AgentRegistry upgrade should succeed");
    let reputation = AgentReputation::try_upgrade(&env, orig_reputation_addr, NoArgs)
        .expect("AgentReputation upgrade should succeed");
    let mut coordinator = TaskCoordinator::try_upgrade(&env, orig_coordinator_addr, NoArgs)
        .expect("TaskCoordinator upgrade should succeed");

    // Package addresses must remain identical
    assert_eq!(registry.address(), orig_registry_addr);
    assert_eq!(reputation.address(), orig_reputation_addr);
    assert_eq!(coordinator.address(), orig_coordinator_addr);
    assert_eq!(coordinator.package_hash(), orig_pkg_hash);

    // Pre-upgrade state must still be present
    let stored_agent = registry.get_agent(agent).expect("agent should survive upgrade");
    assert_eq!(stored_agent.capability, "research");
    assert_eq!(stored_agent.price_per_task, price);

    let stored_task = coordinator.get_task(task_id).expect("task should survive upgrade");
    assert_eq!(stored_task.requester, user);
    assert_eq!(stored_task.budget, U512::from(3_000_000_000u64));
    assert!(!stored_task.completed);

    // 4. Cross-contract workflow continues seamlessly after upgrade
    let nonce = [0x42u8; 32];
    let (pub_key, sig) = sign_hire_auth(
        &env,
        orig_pkg_hash,
        &deployer,
        &agent,
        price,
        nonce,
        0,
        9_999_999_999,
    );
    env.set_caller(deployer);
    coordinator.hire_agent(
        task_id,
        agent,
        price,
        0,
        9_999_999_999,
        nonce,
        pub_key,
        sig,
    );
    coordinator.complete_task(task_id, Some("post-upgrade-hash".to_string()));

    // Verify reputation push-back into upgraded AgentRegistry worked
    let updated_agent = registry.get_agent(agent).unwrap();
    assert_eq!(updated_agent.tasks_completed, 1);
    assert_eq!(updated_agent.reputation_score, 9900);
    assert_eq!(reputation.get_score(agent), 9900);
}
