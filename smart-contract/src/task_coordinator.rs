//! TaskCoordinator — orchestrates agent hiring with x402 EIP-712 payment
//! authorization.
//!
//! ## Flow — user-funded path (Option B, recommended)
//!
//!   1. User calls `create_task(description, delegate_to_coordinator=true)`
//!      with CSPR attached. Task is stored with `requester = user` and
//!      `coordinator_delegated = true`.
//!   2. The coordinator backend discovers agents, builds EIP-712
//!      `TransferAuthorization` messages signed with the coordinator key
//!      (from = coordinator), and submits `hire_agent` calls.
//!   3. Because `coordinator_delegated = true`, the contract accepts
//!      authorizations signed by the coordinator on behalf of the task.
//!      CSPR is deducted from the escrowed budget and transferred to the agent.
//!   4. `complete_task` refunds unspent escrow to the **requester** (user)
//!      and updates agent reputation.
//!
//! ## Flow — self-funded path (original, backward-compatible)
//!
//!   1. Requester calls `create_task(description, delegate_to_coordinator=false)`.
//!   2. Requester pre-signs EIP-712 `TransferAuthorization` messages with
//!      their own key and passes them to the coordinator.
//!   3. Coordinator submits `hire_agent` with the requester's signature.
//!      The contract verifies `from == task.requester`.
//!
//! ## Access control
//!   - `hire_agent` is restricted to the `coordinator` account (submitter).
//!   - `complete_task` is callable by the task requester or coordinator.
//!   - Delegation authority is set once at `create_task` and cannot be changed.
//!
//! ## Replay protection
//!   - A unique 32-byte `nonce` per authorization prevents replay attacks.
//!   - A per-(task_id, agent) `paid` mapping prevents double-hiring.
//!   - `valid_after` / `valid_before` time window is enforced on every hire.

use odra::prelude::*;
use odra::ContractRef;
use odra::casper_types::{
    U512, PublicKey,
    bytesrepr::Bytes,
};
use crate::agent_registry::AgentRegistryContractRef;
use crate::agent_reputation::AgentReputationContractRef;
use crate::x402;

// ── Task struct ───────────────────────────────────────────────────────────────

#[odra::odra_type]
pub struct Task {
    /// Account that funded the task (task.requester receives refunds)
    pub requester: Address,
    /// Human-readable task description
    pub description: String,
    /// Remaining unspent budget in motes
    pub budget: U512,
    /// Agents hired so far
    pub agents_hired: Vec<Address>,
    /// Whether the task has been completed/closed
    pub completed: bool,
    /// SHA-256 hex digest of the final AI result (verifiable output)
    pub result_hash: Option<String>,
    /// When true, hire_agent accepts authorizations signed by the coordinator
    /// account rather than by the requester. The requester delegates payment
    /// authority to the coordinator at create_task time.
    pub coordinator_delegated: bool,
}

// ── Contract ──────────────────────────────────────────────────────────────────

#[odra::module(errors = Error, events = [TaskCreated, AgentHired, TaskCompleted])]
pub struct TaskCoordinator {
    /// AgentRegistry for agent lookup
    registry: Var<Address>,
    /// AgentReputation for post-completion scoring
    reputation: Var<Address>,
    /// The coordinator EOA — only it may submit hire_agent calls
    coordinator: Var<Address>,
    /// task_id → Task
    tasks: Mapping<u64, Task>,
    /// (task_id, agent_address) → already paid?
    paid: Mapping<(u64, Address), bool>,
    /// (task_id, agent_address) → already flagged for failure?
    flagged: Mapping<(u64, Address), bool>,
    /// Auto-incrementing task counter
    task_count: Var<u64>,
    // ── x402 EIP-712 domain ──────────────────────────────────────────────
    /// Chain name used in the EIP-712 domain (e.g. "casper-test")
    chain_name: Var<String>,
    /// 32-byte package hash of this contract for EIP-712 domain separation
    package_hash: Var<[u8; 32]>,
    /// Nonces already consumed (32-byte nonce → used)
    nonces: Mapping<[u8; 32], bool>,
}

#[odra::module]
impl TaskCoordinator {
    // ── Initialiser ───────────────────────────────────────────────────────

    pub fn init(
        &mut self,
        registry: Address,
        reputation: Address,
        coordinator: Address,
        chain_name: String,
    ) {
        let self_pkg_hash = x402::address_to_bytes32(&self.env().self_address());
        self.registry.set(registry);
        self.reputation.set(reputation);
        self.coordinator.set(coordinator);
        self.chain_name.set(chain_name);
        self.package_hash.set(self_pkg_hash);
        self.task_count.set(0);
    }

    // ── Mutations ─────────────────────────────────────────────────────────

    /// Create a task. The attached CSPR is escrowed inside this contract.
    ///
    /// `delegate_to_coordinator` — when `true`, the coordinator is authorised
    /// to sign `TransferAuthorization` messages on behalf of this task. The
    /// user (caller) funds the task and receives any unspent refund, but does
    /// not need to pre-sign individual agent authorizations.
    ///
    /// When `false`, each `hire_agent` call must carry an authorization signed
    /// by the caller (the original self-funded flow).
    ///
    /// Returns the new `task_id`.
    #[odra(payable)]
    pub fn create_task(
        &mut self,
        description: String,
        delegate_to_coordinator: bool,
    ) -> u64 {
        let budget = self.env().attached_value();
        if budget == U512::zero() {
            self.env().revert(Error::ZeroBudget);
        }

        let task_id = self.task_count.get_or_default();
        self.task_count.set(task_id + 1);

        self.tasks.set(
            &task_id,
            Task {
                requester:              self.env().caller(),
                description:            description.clone(),
                budget,
                agents_hired:           Vec::new(),
                completed:              false,
                result_hash:            None,
                coordinator_delegated:  delegate_to_coordinator,
            },
        );

        self.env().emit_event(TaskCreated {
            task_id,
            requester:             self.env().caller(),
            budget,
            coordinator_delegated: delegate_to_coordinator,
        });

        task_id
    }

    /// Hire `agent` for `task_id` using an x402 EIP-712 `TransferAuthorization`.
    ///
    /// The coordinator is the only account that may call this entry point.
    ///
    /// **Signature authority rules:**
    /// - If `task.coordinator_delegated == true`: the authorization must be
    ///   signed by the coordinator (from = coordinator). The coordinator acts
    ///   as a trusted delegate spending from the escrowed budget on behalf of
    ///   the requester.
    /// - If `task.coordinator_delegated == false`: the authorization must be
    ///   signed by the task requester (from = requester). The coordinator is
    ///   only the submitter; the requester is the economic principal.
    ///
    /// In both cases the EIP-712 `from` field in the digest must match the
    /// expected signer — any mismatch reverts with `InvalidSignature`.
    pub fn hire_agent(
        &mut self,
        task_id: u64,
        agent: Address,
        value: U512,
        valid_after: u64,
        valid_before: u64,
        nonce: [u8; 32],
        public_key: PublicKey,
        signature: Bytes,
    ) {
        self.only_coordinator();

        let mut task = self
            .tasks
            .get(&task_id)
            .unwrap_or_revert_with(&self.env(), Error::TaskNotFound);

        if task.completed {
            self.env().revert(Error::TaskAlreadyCompleted);
        }
        if self.paid.get(&(task_id, agent)).unwrap_or_default() {
            self.env().revert(Error::AgentAlreadyPaid);
        }

        // ── Validate agent ───────────────────────────────────────────────

        let registry_addr = self.registry.get()
            .unwrap_or_revert_with(&self.env(), Error::NotConfigured);
        let record = AgentRegistryContractRef::new(self.env(), registry_addr)
            .get_agent(agent)
            .unwrap_or_revert_with(&self.env(), Error::AgentNotFound);

        if !record.active {
            self.env().revert(Error::AgentInactive);
        }
        if value != record.price_per_task {
            self.env().revert(Error::AmountMismatch);
        }
        if task.budget < value {
            self.env().revert(Error::InsufficientBudget);
        }

        // ── Replay protection ────────────────────────────────────────────

        if self.nonces.get(&nonce).unwrap_or_default() {
            self.env().revert(Error::NonceAlreadyUsed);
        }

        // ── Time window ──────────────────────────────────────────────────

        let block_time = self.env().get_block_time();
        if block_time < valid_after || block_time >= valid_before {
            self.env().revert(Error::AuthorizationExpired);
        }

        // ── EIP-712 domain + digest ──────────────────────────────────────

        let chain_name   = self.chain_name.get()
            .unwrap_or_revert_with(&self.env(), Error::NotConfigured);
        let package_hash = self.package_hash.get()
            .unwrap_or_revert_with(&self.env(), Error::NotConfigured);
        let domain = x402::guildnet_domain(&chain_name, package_hash);

        // Determine who must have signed this authorization.
        //
        // Delegated path: coordinator signs (from = coordinator account hash)
        // Direct path:    requester signs  (from = requester account hash)
        let coordinator_addr = self.coordinator.get()
            .unwrap_or_revert_with(&self.env(), Error::NotConfigured);

        let expected_signer: Address = if task.coordinator_delegated {
            coordinator_addr
        } else {
            task.requester
        };

        let from_hash   = x402::address_to_bytes32(&expected_signer);
        let to_hash     = x402::address_to_bytes32(&agent);
        let value_bytes = u512_to_bytes32(&value);

        // ── Signature verification (binds public_key to expected_signer) ─

        let sig = x402::raw_bytes_to_signature(signature.as_ref())
            .unwrap_or_revert_with(&self.env(), Error::InvalidSignature);

        if !x402::verify_auth(
            &domain,
            from_hash,
            to_hash,
            value_bytes,
            valid_after,
            valid_before,
            nonce,
            &public_key,
            &sig,
        ) {
            self.env().revert(Error::InvalidSignature);
        }

        // ── Mark nonce consumed ──────────────────────────────────────────

        self.nonces.set(&nonce, true);

        // ── Execute payment (checks-effects-interactions) ────────────────

        task.budget -= value;
        task.agents_hired.push(agent);
        self.paid.set(&(task_id, agent), true);
        self.tasks.set(&task_id, task.clone());

        self.env().transfer_tokens(&agent, &value);

        self.env().emit_event(AgentHired {
            task_id,
            agent,
            amount: value,
        });
    }

    /// Complete a task. Callable by the task requester or the coordinator.
    ///
    /// - Stores `result_hash` on-chain (SHA-256 of AI output).
    /// - Refunds unspent CSPR budget to the **requester** (not the coordinator).
    /// - Calls `AgentReputation.record_completion` for every hired agent.
    pub fn complete_task(&mut self, task_id: u64, result_hash: Option<String>) {
        let mut task = self
            .tasks
            .get(&task_id)
            .unwrap_or_revert_with(&self.env(), Error::TaskNotFound);

        let caller      = self.env().caller();
        let coordinator = self.coordinator.get()
            .unwrap_or_revert_with(&self.env(), Error::NotCoordinator);

        if caller != task.requester && caller != coordinator {
            self.env().revert(Error::NotAuthorized);
        }
        if task.completed {
            self.env().revert(Error::TaskAlreadyCompleted);
        }

        task.completed    = true;
        task.result_hash  = result_hash.clone();
        let refund        = task.budget;
        let requester     = task.requester;
        let agents_hired  = task.agents_hired.clone();
        task.budget       = U512::zero();
        self.tasks.set(&task_id, task);

        // Always refund to the requester (the account that escrowed the funds)
        if refund > U512::zero() {
            self.env().transfer_tokens(&requester, &refund);
        }

        let reputation_addr = self.reputation.get()
            .unwrap_or_revert_with(&self.env(), Error::NotConfigured);
        let mut rep_ref = AgentReputationContractRef::new(self.env(), reputation_addr);
        for agent in &agents_hired {
            rep_ref.record_completion(*agent, task_id);
        }

        self.env().emit_event(TaskCompleted {
            task_id,
            requester,
            refund,
            result_hash,
        });
    }

    /// Flag an agent as failed on a completed task. Coordinator-only.
    /// Triggers `AgentReputation.record_failure` (double-weight penalty).
    /// Can only be called once per `(task_id, agent)` after task completion.
    pub fn flag_agent_failure(&mut self, task_id: u64, agent: Address) {
        self.only_coordinator();
        let task = self
            .tasks
            .get(&task_id)
            .unwrap_or_revert_with(&self.env(), Error::TaskNotFound);
        if !task.completed {
            self.env().revert(Error::TaskNotCompleted);
        }
        if !self.paid.get(&(task_id, agent)).unwrap_or_default() {
            self.env().revert(Error::AgentNotFound);
        }
        if self.flagged.get(&(task_id, agent)).unwrap_or_default() {
            self.env().revert(Error::AgentAlreadyFlagged);
        }
        self.flagged.set(&(task_id, agent), true);

        let reputation_addr = self.reputation.get()
            .unwrap_or_revert_with(&self.env(), Error::NotConfigured);
        AgentReputationContractRef::new(self.env(), reputation_addr)
            .record_failure(agent, task_id);
    }

    // ── Views ─────────────────────────────────────────────────────────────

    pub fn package_hash(&self) -> [u8; 32] {
        self.package_hash.get_or_default()
    }

    pub fn get_task(&self, task_id: u64) -> Option<Task> {
        self.tasks.get(&task_id)
    }

    pub fn get_assigned_agents(&self, task_id: u64) -> Vec<Address> {
        self.tasks
            .get(&task_id)
            .map(|t| t.agents_hired)
            .unwrap_or_default()
    }

    pub fn task_count(&self) -> u64 {
        self.task_count.get_or_default()
    }

    pub fn is_nonce_used(&self, nonce: [u8; 32]) -> bool {
        self.nonces.get(&nonce).unwrap_or_default()
    }

    // ── Internal helpers ──────────────────────────────────────────────────

    fn only_coordinator(&self) {
        let coordinator = self.coordinator.get()
            .unwrap_or_revert_with(&self.env(), Error::NotCoordinator);
        if self.env().caller() != coordinator {
            self.env().revert(Error::NotCoordinator);
        }
    }
}

// ── Conversion helpers ────────────────────────────────────────────────────────

fn u512_to_bytes32(value: &U512) -> [u8; 32] {
    let mut be64 = [0u8; 64];
    value.to_big_endian(&mut be64);
    let mut buf = [0u8; 32];
    buf.copy_from_slice(&be64[32..]);
    buf
}

// ── Errors ────────────────────────────────────────────────────────────────────

#[odra::odra_error]
pub enum Error {
    ZeroBudget           = 20,
    TaskNotFound         = 21,
    TaskAlreadyCompleted = 22,
    AgentAlreadyPaid     = 23,
    AgentNotFound        = 24,
    AgentInactive        = 25,
    InsufficientBudget   = 26,
    NotAuthorized        = 27,
    NotCoordinator       = 28,
    TaskNotCompleted     = 29,
    // ── x402 errors ──────────────────────────────────────────────────────
    InvalidSignature     = 30,
    NonceAlreadyUsed     = 31,
    AuthorizationExpired = 32,
    AmountMismatch       = 33,
    NotConfigured        = 34,
    AgentAlreadyFlagged  = 35,
}

// ── Events ────────────────────────────────────────────────────────────────────

#[odra::event]
pub struct TaskCreated {
    pub task_id:               u64,
    pub requester:             Address,
    pub budget:                U512,
    pub coordinator_delegated: bool,
}

#[odra::event]
pub struct AgentHired {
    pub task_id: u64,
    pub agent:   Address,
    pub amount:  U512,
}

#[odra::event]
pub struct TaskCompleted {
    pub task_id:     u64,
    pub requester:   Address,
    pub refund:      U512,
    pub result_hash: Option<String>,
}

// ── Tests ─────────────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent_registry::AgentRegistry;
    use crate::agent_reputation::AgentReputation;
    use crate::x402;
    use odra::{
        casper_types::U512,
        host::{Deployer, HostRef, NoArgs},
    };

    const CHAIN_NAME: &str     = "casper-test";
    const NONCE:      [u8; 32] = [0xBB; 32];

    struct Setup {
        env:         odra::host::HostEnv,
        registry:    crate::agent_registry::AgentRegistryHostRef,
        reputation:  crate::agent_reputation::AgentReputationHostRef,
        coordinator: crate::task_coordinator::TaskCoordinatorHostRef,
        pkg_hash:    [u8; 32],
        coord_acct:  Address,
        agent_acct:  Address,
        user_acct:   Address,
    }

    fn setup() -> Setup {
        let env         = odra_test::env();
        let coord_acct  = env.get_account(0);
        let agent_acct  = env.get_account(1);
        let user_acct   = env.get_account(2);

        let mut registry   = AgentRegistry::deploy(&env, NoArgs);
        let mut reputation = AgentReputation::deploy(&env, NoArgs);

        let coordinator = TaskCoordinator::deploy(
            &env,
            TaskCoordinatorInitArgs {
                registry:    registry.address(),
                reputation:  reputation.address(),
                coordinator: coord_acct,
                chain_name:  CHAIN_NAME.to_string(),
            },
        );
        let pkg_hash = coordinator.package_hash();

        reputation.configure(coordinator.address(), registry.address());
        registry.set_reputation_contract(reputation.address());

        env.set_caller(agent_acct);
        registry.register(
            "https://api.venice.ai".to_string(),
            "research".to_string(),
            U512::from(1_000_000_000u64),
        );

        Setup { env, registry, reputation, coordinator, pkg_hash, coord_acct, agent_acct, user_acct }
    }

    /// Sign an EIP-712 TransferAuthorization as `signer`.
    fn sign_hire_auth(
        env:          &odra::host::HostEnv,
        pkg_hash:     [u8; 32],
        signer:       &Address,
        agent:        &Address,
        value:        U512,
        nonce:        [u8; 32],
        valid_after:  u64,
        valid_before: u64,
    ) -> (PublicKey, Bytes) {
        let public_key  = env.public_key(signer);
        let from_hash   = x402::address_to_bytes32(signer);
        let to_hash     = x402::address_to_bytes32(agent);
        let value_bytes = u512_to_bytes32(&value);

        let domain = x402::guildnet_domain(CHAIN_NAME, pkg_hash);
        let digest = x402::compute_auth_digest(
            &domain, from_hash, to_hash, value_bytes,
            valid_after, valid_before, nonce,
        );
        let msg = Bytes::from(digest.to_vec());
        let sig = env.sign_message(&msg, signer);
        (public_key, sig)
    }

    // ── Original (non-delegated) tests — all must still pass ─────────────

    #[test]
    fn test_create_task_stores_budget() {
        let s = setup();
        s.env.set_caller(s.user_acct);
        let task_id = s.coordinator
            .with_tokens(U512::from(3_000_000_000u64))
            .create_task("Research AI on Casper".to_string(), false);

        let task = s.coordinator.get_task(task_id).unwrap();
        assert_eq!(task.budget, U512::from(3_000_000_000u64));
        assert_eq!(task.requester, s.user_acct);
        assert!(!task.completed);
        assert!(!task.coordinator_delegated);
    }

    #[test]
    fn test_hire_agent_with_x402_auth() {
        let mut s = setup();
        let price = U512::from(1_000_000_000u64);

        s.env.set_caller(s.user_acct);
        let task_id = s.coordinator
            .with_tokens(U512::from(3_000_000_000u64))
            .create_task("test".to_string(), false);

        // Non-delegated: requester signs
        let (pub_key, sig) = sign_hire_auth(
            &s.env, s.pkg_hash, &s.user_acct, &s.agent_acct, price,
            NONCE, 0, 9_999_999_999,
        );

        let agent_bal_before = s.env.balance_of(&s.agent_acct);

        s.env.set_caller(s.coord_acct);
        s.coordinator.hire_agent(
            task_id, s.agent_acct, price, 0, 9_999_999_999, NONCE, pub_key, sig,
        );

        let task = s.coordinator.get_task(task_id).unwrap();
        assert_eq!(task.budget, U512::from(2_000_000_000u64));
        assert_eq!(s.env.balance_of(&s.agent_acct) - agent_bal_before, price);
        assert!(s.coordinator.is_nonce_used(NONCE));
    }

    #[test]
    fn test_x402_invalid_signature_reverts() {
        let mut s = setup();
        let price = U512::from(1_000_000_000u64);

        s.env.set_caller(s.user_acct);
        let task_id = s.coordinator
            .with_tokens(U512::from(3_000_000_000u64))
            .create_task("test".to_string(), false);

        // Sign with wrong key (coordinator instead of user) on non-delegated task
        let (wrong_key, wrong_sig) = sign_hire_auth(
            &s.env, s.pkg_hash, &s.coord_acct, &s.agent_acct, price,
            NONCE, 0, 9_999_999_999,
        );

        s.env.set_caller(s.coord_acct);
        let result = s.coordinator.try_hire_agent(
            task_id, s.agent_acct, price, 0, 9_999_999_999, NONCE, wrong_key, wrong_sig,
        );
        assert!(result.is_err());
    }

    #[test]
    fn test_x402_replay_attack_fails() {
        let mut s = setup();
        let price = U512::from(1_000_000_000u64);

        s.env.set_caller(s.user_acct);
        let task_id = s.coordinator
            .with_tokens(U512::from(5_000_000_000u64))
            .create_task("test".to_string(), false);

        let (pub_key, sig) = sign_hire_auth(
            &s.env, s.pkg_hash, &s.user_acct, &s.agent_acct, price, NONCE, 0, 9_999_999_999,
        );

        s.env.set_caller(s.coord_acct);
        s.coordinator.hire_agent(
            task_id, s.agent_acct, price, 0, 9_999_999_999, NONCE, pub_key.clone(), sig.clone(),
        );

        s.env.set_caller(s.user_acct);
        let _task2 = s.coordinator
            .with_tokens(U512::from(3_000_000_000u64))
            .create_task("test2".to_string(), false);

        let (_, dup_sig) = sign_hire_auth(
            &s.env, s.pkg_hash, &s.user_acct, &s.agent_acct, price, NONCE, 0, 9_999_999_999,
        );
        s.env.set_caller(s.coord_acct);
        let result = s.coordinator.try_hire_agent(
            _task2, s.agent_acct, price, 0, 9_999_999_999, NONCE, pub_key, dup_sig,
        );
        assert!(result.is_err());
    }

    #[test]
    fn test_x402_expired_auth_reverts() {
        let mut s = setup();
        let price = U512::from(1_000_000_000u64);

        s.env.set_caller(s.user_acct);
        let task_id = s.coordinator
            .with_tokens(U512::from(3_000_000_000u64))
            .create_task("test".to_string(), false);

        s.env.advance_block_time(5000);

        let (pub_key, sig) = sign_hire_auth(
            &s.env, s.pkg_hash, &s.user_acct, &s.agent_acct, price, NONCE, 0, 100,
        );

        s.env.set_caller(s.coord_acct);
        let result = s.coordinator.try_hire_agent(
            task_id, s.agent_acct, price, 0, 100, NONCE, pub_key, sig,
        );
        assert!(result.is_err());
    }

    #[test]
    fn test_x402_amount_mismatch_reverts() {
        let mut s = setup();
        let wrong_price = U512::from(2_000_000_000u64);

        s.env.set_caller(s.user_acct);
        let task_id = s.coordinator
            .with_tokens(U512::from(5_000_000_000u64))
            .create_task("test".to_string(), false);

        let (pub_key, sig) = sign_hire_auth(
            &s.env, s.pkg_hash, &s.user_acct, &s.agent_acct, wrong_price, NONCE, 0, 9_999_999_999,
        );

        s.env.set_caller(s.coord_acct);
        let result = s.coordinator.try_hire_agent(
            task_id, s.agent_acct, wrong_price, 0, 9_999_999_999, NONCE, pub_key, sig,
        );
        assert!(result.is_err());
    }

    #[test]
    fn test_create_task_still_requires_attached_value() {
        let mut s = setup();
        s.env.set_caller(s.user_acct);
        let result = s.coordinator.try_create_task("test".to_string(), false);
        assert!(result.is_err());
    }

    #[test]
    fn test_complete_task_refunds_unspent() {
        let mut s = setup();
        let price           = U512::from(1_000_000_000u64);
        let initial_balance = s.env.balance_of(&s.user_acct);

        s.env.set_caller(s.user_acct);
        let task_id = s.coordinator
            .with_tokens(U512::from(5_000_000_000u64))
            .create_task("test".to_string(), false);

        let (pub_key, sig) = sign_hire_auth(
            &s.env, s.pkg_hash, &s.user_acct, &s.agent_acct, price, NONCE, 0, 9_999_999_999,
        );

        s.env.set_caller(s.coord_acct);
        s.coordinator.hire_agent(
            task_id, s.agent_acct, price, 0, 9_999_999_999, NONCE, pub_key, sig,
        );
        s.coordinator.complete_task(task_id, Some("abc123def".to_string()));

        let net_cost = initial_balance - s.env.balance_of(&s.user_acct);
        assert_eq!(net_cost, price);
    }

    #[test]
    fn test_double_payment_guard() {
        let mut s = setup();
        let price = U512::from(1_000_000_000u64);

        s.env.set_caller(s.user_acct);
        let task_id = s.coordinator
            .with_tokens(U512::from(5_000_000_000u64))
            .create_task("test".to_string(), false);

        let (pub_key, sig) = sign_hire_auth(
            &s.env, s.pkg_hash, &s.user_acct, &s.agent_acct, price, [0xBB; 32], 0, 9_999_999_999,
        );

        s.env.set_caller(s.coord_acct);
        s.coordinator.hire_agent(
            task_id, s.agent_acct, price, 0, 9_999_999_999, [0xBB; 32], pub_key.clone(), sig.clone(),
        );

        let result = s.coordinator.try_hire_agent(
            task_id, s.agent_acct, price, 0, 9_999_999_999, [0xCC; 32], pub_key, sig,
        );
        assert!(result.is_err());
    }

    #[test]
    fn test_only_coordinator_can_hire() {
        let mut s = setup();
        let price = U512::from(1_000_000_000u64);

        s.env.set_caller(s.user_acct);
        let task_id = s.coordinator
            .with_tokens(U512::from(3_000_000_000u64))
            .create_task("test".to_string(), false);

        let (pub_key, sig) = sign_hire_auth(
            &s.env, s.pkg_hash, &s.user_acct, &s.agent_acct, price, NONCE, 0, 9_999_999_999,
        );

        s.env.set_caller(s.agent_acct);
        let result = s.coordinator.try_hire_agent(
            task_id, s.agent_acct, price, 0, 9_999_999_999, NONCE, pub_key, sig,
        );
        assert!(result.is_err());
    }

    #[test]
    fn test_complete_stores_result_hash() {
        let mut s = setup();
        s.env.set_caller(s.user_acct);
        let task_id = s.coordinator
            .with_tokens(U512::from(2_000_000_000u64))
            .create_task("test".to_string(), false);

        s.env.set_caller(s.coord_acct);
        s.coordinator.complete_task(task_id, Some("deadbeef1234".to_string()));

        let task = s.coordinator.get_task(task_id).unwrap();
        assert_eq!(task.result_hash, Some("deadbeef1234".to_string()));
        assert!(task.completed);
    }

    #[test]
    fn test_reputation_updated_after_complete() {
        let mut s = setup();
        let price = U512::from(1_000_000_000u64);

        s.env.set_caller(s.user_acct);
        let task_id = s.coordinator
            .with_tokens(U512::from(3_000_000_000u64))
            .create_task("test".to_string(), false);

        let (pub_key, sig) = sign_hire_auth(
            &s.env, s.pkg_hash, &s.user_acct, &s.agent_acct, price, NONCE, 0, 9_999_999_999,
        );

        s.env.set_caller(s.coord_acct);
        s.coordinator.hire_agent(
            task_id, s.agent_acct, price, 0, 9_999_999_999, NONCE, pub_key, sig,
        );
        s.coordinator.complete_task(task_id, None);

        let score = s.reputation.get_score(s.agent_acct);
        assert!(score > 5000);
    }

    #[test]
    fn test_zero_budget_reverts() {
        let mut s = setup();
        s.env.set_caller(s.user_acct);
        let result = s.coordinator.try_create_task("test".to_string(), false);
        assert!(result.is_err());
    }

    // ── Delegation tests (new) ────────────────────────────────────────────

    #[test]
    fn test_delegated_task_stores_flag() {
        let s = setup();
        s.env.set_caller(s.user_acct);
        let task_id = s.coordinator
            .with_tokens(U512::from(3_000_000_000u64))
            .create_task("Delegated task".to_string(), true);

        let task = s.coordinator.get_task(task_id).unwrap();
        assert!(task.coordinator_delegated);
        assert_eq!(task.requester, s.user_acct);
    }

    #[test]
    fn test_delegated_coordinator_sig_accepted() {
        let mut s = setup();
        let price = U512::from(1_000_000_000u64);

        // User creates task, delegates to coordinator
        s.env.set_caller(s.user_acct);
        let task_id = s.coordinator
            .with_tokens(U512::from(3_000_000_000u64))
            .create_task("test".to_string(), true);

        // Coordinator signs the authorization (from = coordinator)
        let (pub_key, sig) = sign_hire_auth(
            &s.env, s.pkg_hash, &s.coord_acct, &s.agent_acct, price,
            NONCE, 0, 9_999_999_999,
        );

        let agent_bal_before = s.env.balance_of(&s.agent_acct);

        s.env.set_caller(s.coord_acct);
        s.coordinator.hire_agent(
            task_id, s.agent_acct, price, 0, 9_999_999_999, NONCE, pub_key, sig,
        );

        // Budget deducted from user's escrow
        let task = s.coordinator.get_task(task_id).unwrap();
        assert_eq!(task.budget, U512::from(2_000_000_000u64));

        // Agent received payment
        assert_eq!(s.env.balance_of(&s.agent_acct) - agent_bal_before, price);
    }

    #[test]
    fn test_delegated_requester_sig_rejected() {
        // On a delegated task, using the requester's sig must revert because
        // the expected signer is the coordinator, not the requester.
        let mut s = setup();
        let price = U512::from(1_000_000_000u64);

        s.env.set_caller(s.user_acct);
        let task_id = s.coordinator
            .with_tokens(U512::from(3_000_000_000u64))
            .create_task("test".to_string(), true);

        // Sign as the user (wrong signer for a delegated task)
        let (pub_key, sig) = sign_hire_auth(
            &s.env, s.pkg_hash, &s.user_acct, &s.agent_acct, price,
            NONCE, 0, 9_999_999_999,
        );

        s.env.set_caller(s.coord_acct);
        let result = s.coordinator.try_hire_agent(
            task_id, s.agent_acct, price, 0, 9_999_999_999, NONCE, pub_key, sig,
        );
        assert!(result.is_err(), "requester sig on delegated task must revert");
    }

    #[test]
    fn test_delegated_complete_refunds_requester() {
        // Unspent budget must be refunded to the user (requester), not the coordinator.
        let mut s = setup();
        let price           = U512::from(1_000_000_000u64);
        let initial_balance = s.env.balance_of(&s.user_acct);

        s.env.set_caller(s.user_acct);
        let task_id = s.coordinator
            .with_tokens(U512::from(5_000_000_000u64))
            .create_task("test".to_string(), true);

        let (pub_key, sig) = sign_hire_auth(
            &s.env, s.pkg_hash, &s.coord_acct, &s.agent_acct, price,
            NONCE, 0, 9_999_999_999,
        );

        s.env.set_caller(s.coord_acct);
        s.coordinator.hire_agent(
            task_id, s.agent_acct, price, 0, 9_999_999_999, NONCE, pub_key, sig,
        );
        s.coordinator.complete_task(task_id, Some("hash".to_string()));

        // User paid 1 CSPR for one agent; 4 CSPR refunded
        let net_cost = initial_balance - s.env.balance_of(&s.user_acct);
        assert_eq!(net_cost, price);
    }

    #[test]
    fn test_delegated_reputation_updated() {
        let mut s = setup();
        let price = U512::from(1_000_000_000u64);

        s.env.set_caller(s.user_acct);
        let task_id = s.coordinator
            .with_tokens(U512::from(3_000_000_000u64))
            .create_task("test".to_string(), true);

        let (pub_key, sig) = sign_hire_auth(
            &s.env, s.pkg_hash, &s.coord_acct, &s.agent_acct, price,
            NONCE, 0, 9_999_999_999,
        );

        s.env.set_caller(s.coord_acct);
        s.coordinator.hire_agent(
            task_id, s.agent_acct, price, 0, 9_999_999_999, NONCE, pub_key, sig,
        );
        s.coordinator.complete_task(task_id, None);

        let score = s.reputation.get_score(s.agent_acct);
        assert!(score > 5000);
    }

    #[test]
    fn test_delegated_replay_protection() {
        // Nonce must still be enforced on delegated tasks.
        let mut s = setup();
        let price = U512::from(1_000_000_000u64);

        s.env.set_caller(s.user_acct);
        let task_id = s.coordinator
            .with_tokens(U512::from(5_000_000_000u64))
            .create_task("test".to_string(), true);

        let (pub_key, sig) = sign_hire_auth(
            &s.env, s.pkg_hash, &s.coord_acct, &s.agent_acct, price,
            NONCE, 0, 9_999_999_999,
        );

        s.env.set_caller(s.coord_acct);
        s.coordinator.hire_agent(
            task_id, s.agent_acct, price, 0, 9_999_999_999, NONCE, pub_key.clone(), sig.clone(),
        );

        // Register a second agent to try the replay on
        s.env.set_caller(s.env.get_account(3));
        s.registry.register(
            "https://api2.venice.ai".to_string(),
            "research".to_string(),
            U512::from(1_000_000_000u64),
        );
        let agent2 = s.env.get_account(3);

        let (_, sig2) = sign_hire_auth(
            &s.env, s.pkg_hash, &s.coord_acct, &agent2, price,
            NONCE, 0, 9_999_999_999,
        );

        s.env.set_caller(s.coord_acct);
        let result = s.coordinator.try_hire_agent(
            task_id, agent2, price, 0, 9_999_999_999, NONCE, pub_key, sig2,
        );
        assert!(result.is_err(), "nonce reuse must revert even on delegated tasks");
    }

    // ── Security & integrity regression tests ─────────────────────────────

    #[test]
    fn test_forged_keypair_with_victim_from_reverts() {
        let mut s = setup();
        let price = U512::from(1_000_000_000u64);

        s.env.set_caller(s.user_acct);
        let task_id = s.coordinator
            .with_tokens(U512::from(3_000_000_000u64))
            .create_task("non-delegated task".to_string(), false);

        let domain = x402::guildnet_domain(CHAIN_NAME, s.pkg_hash);
        let digest = x402::compute_auth_digest(
            &domain,
            x402::address_to_bytes32(&s.user_acct),
            x402::address_to_bytes32(&s.agent_acct),
            u512_to_bytes32(&price),
            0,
            9_999_999_999,
            NONCE,
        );
        let msg = Bytes::from(digest.to_vec());
        let forged_pk = s.env.public_key(&s.coord_acct);
        let forged_sig = s.env.sign_message(&msg, &s.coord_acct);

        s.env.set_caller(s.coord_acct);
        let result = s.coordinator.try_hire_agent(
            task_id, s.agent_acct, price, 0, 9_999_999_999, NONCE, forged_pk, forged_sig,
        );
        assert!(result.is_err(), "forged keypair signing victim's from_hash must revert");
    }

    #[test]
    fn test_complete_increments_registry_tasks_completed() {
        let mut s = setup();
        let price = U512::from(1_000_000_000u64);

        s.env.set_caller(s.user_acct);
        let task_id = s.coordinator
            .with_tokens(U512::from(3_000_000_000u64))
            .create_task("check registry counter".to_string(), true);

        let (pub_key, sig) = sign_hire_auth(
            &s.env, s.pkg_hash, &s.coord_acct, &s.agent_acct, price,
            NONCE, 0, 9_999_999_999,
        );
        s.env.set_caller(s.coord_acct);
        s.coordinator.hire_agent(
            task_id, s.agent_acct, price, 0, 9_999_999_999, NONCE, pub_key, sig,
        );
        s.coordinator.complete_task(task_id, Some("abc".to_string()));

        let record = s.registry.get_agent(s.agent_acct).unwrap();
        assert_eq!(record.tasks_completed, 1);
        assert_eq!(record.reputation_score, 9900);
    }

    #[test]
    fn test_flag_agent_failure_requires_completed_and_once_only() {
        let mut s = setup();
        let price = U512::from(1_000_000_000u64);

        s.env.set_caller(s.user_acct);
        let task_id = s.coordinator
            .with_tokens(U512::from(3_000_000_000u64))
            .create_task("dispute test".to_string(), true);

        let (pub_key, sig) = sign_hire_auth(
            &s.env, s.pkg_hash, &s.coord_acct, &s.agent_acct, price,
            NONCE, 0, 9_999_999_999,
        );
        s.env.set_caller(s.coord_acct);
        s.coordinator.hire_agent(
            task_id, s.agent_acct, price, 0, 9_999_999_999, NONCE, pub_key, sig,
        );

        assert!(s.coordinator.try_flag_agent_failure(task_id, s.agent_acct).is_err());

        s.coordinator.complete_task(task_id, None);
        s.coordinator.flag_agent_failure(task_id, s.agent_acct);
        assert_eq!(s.reputation.get_score(s.agent_acct), 3333);

        assert!(s.coordinator.try_flag_agent_failure(task_id, s.agent_acct).is_err());
    }
}
