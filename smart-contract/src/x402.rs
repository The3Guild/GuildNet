use odra::casper_types::{crypto, PublicKey, Signature};
use odra::prelude::Address;
use casper_eip_712::prelude::*;
use casper_eip_712::casper_native::TransferAuthorization;

pub fn guildnet_domain(chain_name: &str, package_hash: [u8; 32]) -> DomainSeparator {
    DomainBuilder::new()
        .name("GuildNet")
        .version("1")
        .custom_field("chain_name", DomainFieldValue::String(chain_name.into()))
        .custom_field(
            "contract_package_hash",
            DomainFieldValue::Bytes32(package_hash),
        )
        .build()
}

pub fn compute_auth_digest(
    domain: &DomainSeparator,
    from: [u8; 32],
    to: [u8; 32],
    value: [u8; 32],
    valid_after: u64,
    valid_before: u64,
    nonce: [u8; 32],
) -> [u8; 32] {
    let auth = TransferAuthorization {
        from,
        to,
        value,
        valid_after,
        valid_before,
        nonce,
    };
    hash_typed_data(domain, &auth)
}

/// Verify an EIP-712 `TransferAuthorization` signature and confirm that
/// `public_key`'s Casper AccountHash matches `from`.
///
/// Supports both Ed25519 and Secp256k1 via `odra::casper_types::crypto::verify`.
pub fn verify_auth(
    domain: &DomainSeparator,
    from: [u8; 32],
    to: [u8; 32],
    value: [u8; 32],
    valid_after: u64,
    valid_before: u64,
    nonce: [u8; 32],
    public_key: &PublicKey,
    signature: &Signature,
) -> bool {
    if public_key.to_account_hash().value() != from {
        return false;
    }
    let digest = compute_auth_digest(domain, from, to, value, valid_after, valid_before, nonce);
    crypto::verify(&digest, signature, public_key).is_ok()
}

/// Extract the raw 32-byte identifier from a Casper `Address` (AccountHash or ContractPackageHash).
pub fn address_to_bytes32(addr: &Address) -> [u8; 32] {
    match addr {
        Address::Account(ah) => ah.value(),
        Address::Contract(cph) => cph.value(),
    }
}

/// Backward-compatible alias for `address_to_bytes32`.
pub fn address_to_account_hash(addr: &Address) -> [u8; 32] {
    address_to_bytes32(addr)
}

/// Convert raw signature bytes (with or without algorithm tag) to a Casper `Signature`.
/// Supports:
/// - 65-byte tagged Casper signature (0x01 Ed25519 or 0x02 Secp256k1 via `FromBytes`)
/// - 64-byte untagged raw Ed25519 signature
pub fn raw_bytes_to_signature(raw: &[u8]) -> Option<Signature> {
    if raw.len() == 64 {
        let mut arr = [0u8; 64];
        arr.copy_from_slice(raw);
        Some(Signature::Ed25519(arr.into()))
    } else {
        use odra::casper_types::bytesrepr::FromBytes;
        FromBytes::from_bytes(raw).ok().map(|(sig, _)| sig)
    }
}

/// Backward-compatible alias for `raw_bytes_to_signature`.
pub fn raw_ed25519_to_signature(raw: &[u8]) -> Option<Signature> {
    raw_bytes_to_signature(raw)
}

#[cfg(test)]
mod tests {
    use super::*;
    use odra::casper_types::bytesrepr::Bytes;

    #[test]
    fn digest_is_deterministic() {
        let domain = guildnet_domain("casper-test", [0xAA; 32]);
        let d1 = compute_auth_digest(&domain, [0x11; 32], [0x22; 32], [0u8; 32], 0, 999, [0xBB; 32]);
        let d2 = compute_auth_digest(&domain, [0x11; 32], [0x22; 32], [0u8; 32], 0, 999, [0xBB; 32]);
        assert_eq!(d1, d2);
    }

    #[test]
    fn different_nonce_changes_digest() {
        let domain = guildnet_domain("casper-test", [0xAA; 32]);
        let d1 = compute_auth_digest(&domain, [0x11; 32], [0x22; 32], [0u8; 32], 0, 999, [0xBB; 32]);
        let d2 = compute_auth_digest(&domain, [0x11; 32], [0x22; 32], [0u8; 32], 0, 999, [0xCC; 32]);
        assert_ne!(d1, d2);
    }

    #[test]
    fn verify_auth_with_test_signer() {
        let env = odra_test::env();
        let sender = env.get_account(0);
        let public_key = env.public_key(&sender);
        let from_hash = address_to_bytes32(&sender);

        let to_hash = [0x22; 32];
        let value = [0u8; 32];
        let nonce = [0xBB; 32];

        let domain = guildnet_domain("casper-test", [0xAA; 32]);
        let digest = compute_auth_digest(&domain, from_hash, to_hash, value, 0, 9_999_999_999, nonce);
        let msg = Bytes::from(digest.to_vec());
        let sig_raw = env.sign_message(&msg, &sender);
        let sig = raw_bytes_to_signature(sig_raw.as_ref()).unwrap();

        assert!(verify_auth(
            &domain, from_hash, to_hash, value, 0, 9_999_999_999, nonce, &public_key, &sig,
        ));

        // Forged keypair signing the exact same digest with victim's `from_hash` MUST fail!
        let attacker = env.get_account(1);
        let attacker_pk = env.public_key(&attacker);
        let attacker_sig_raw = env.sign_message(&msg, &attacker);
        let attacker_sig = raw_bytes_to_signature(attacker_sig_raw.as_ref()).unwrap();
        assert!(!verify_auth(
            &domain, from_hash, to_hash, value, 0, 9_999_999_999, nonce, &attacker_pk, &attacker_sig,
        ));

        let wrong_value = {
            let mut buf = [0u8; 32];
            odra::casper_types::U256::from(1u64).to_big_endian(&mut buf);
            buf
        };
        assert!(!verify_auth(
            &domain, from_hash, to_hash, wrong_value, 0, 9_999_999_999, nonce, &public_key, &sig,
        ));
    }
}
