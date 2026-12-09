#![cfg_attr(target_arch = "wasm32", no_std)]

pub mod agent_registry;
pub mod agent_reputation;
pub mod task_coordinator;
pub mod x402;

#[cfg(test)]
mod upgrade_tests;
