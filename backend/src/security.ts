/**
 * security.ts — SSRF protection & Casper wallet message signature verification
 */

import dns from "dns/promises";
import net from "net";

// ── IP classification for SSRF protection ─────────────────────────────────────

function ipv4ToInt(ip: string): number {
  const parts = ip.split(".").map(Number);
  return (((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]) >>> 0;
}

function inCidrV4(ipInt: number, base: string, prefix: number): boolean {
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (ipInt & mask) === (ipv4ToInt(base) & mask);
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.trim().toLowerCase();

  // IPv4-mapped IPv6 addresses (e.g. ::ffff:127.0.0.1)
  if (normalized.startsWith("::ffff:")) {
    const v4 = normalized.slice(7);
    if (net.isIPv4(v4)) return isPrivateOrReservedIp(v4);
  }

  if (net.isIPv4(normalized)) {
    const n = ipv4ToInt(normalized);
    return (
      inCidrV4(n, "0.0.0.0", 8) ||       // "this" network
      inCidrV4(n, "10.0.0.0", 8) ||      // RFC1918
      inCidrV4(n, "100.64.0.0", 10) ||   // CGNAT (RFC6598)
      inCidrV4(n, "127.0.0.0", 8) ||     // loopback
      inCidrV4(n, "169.254.0.0", 16) ||  // link-local / cloud metadata
      inCidrV4(n, "172.16.0.0", 12) ||   // RFC1918
      inCidrV4(n, "192.0.0.0", 24) ||    // IETF protocol assignments
      inCidrV4(n, "192.0.2.0", 24) ||    // TEST-NET-1
      inCidrV4(n, "192.168.0.0", 16) ||  // RFC1918
      inCidrV4(n, "198.18.0.0", 15) ||   // benchmark
      inCidrV4(n, "198.51.100.0", 24) || // TEST-NET-2
      inCidrV4(n, "203.0.113.0", 24) ||  // TEST-NET-3
      inCidrV4(n, "224.0.0.0", 4) ||     // multicast
      inCidrV4(n, "240.0.0.0", 4)        // reserved / broadcast
    );
  }

  if (net.isIPv6(normalized)) {
    if (normalized === "::" || normalized === "::1") return true;
    // Unique local (fc00::/7), link-local (fe80::/10), multicast (ff00::/8)
    const firstHextet = parseInt(normalized.split(":")[0] || "0", 16);
    if ((firstHextet & 0xfe00) === 0xfc00) return true; // fc00::/7
    if ((firstHextet & 0xffc0) === 0xfe80) return true; // fe80::/10
    if ((firstHextet & 0xff00) === 0xff00) return true; // ff00::/8
    return false;
  }

  // Unknown format — fail closed
  return true;
}

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata.google.internal",
  "metadata",
]);

/**
 * Validate that a user-supplied URL is safe for server-side outbound HTTP calls.
 * Blocks non-HTTP(S) schemes, credentials, loopback/private/link-local IPs,
 * and hostnames that resolve to internal addresses (SSRF protection).
 */
export async function assertSafeExternalUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("Invalid URL");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("URL must use http or https");
  }
  if (parsed.username || parsed.password) {
    throw new Error("URL must not include credentials");
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    !host ||
    BLOCKED_HOSTNAMES.has(host) ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localhost")
  ) {
    throw new Error("URL targets a restricted hostname");
  }

  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error("URL targets a private or reserved IP address");
    }
    return parsed;
  }

  let addresses: Array<{ address: string }>;
  try {
    addresses = await dns.lookup(host, { all: true });
  } catch {
    throw new Error("Could not resolve endpoint hostname");
  }

  if (!addresses.length) {
    throw new Error("Endpoint hostname resolved to no addresses");
  }
  for (const entry of addresses) {
    if (isPrivateOrReservedIp(entry.address)) {
      throw new Error("Endpoint resolves to a private or reserved IP address");
    }
  }

  return parsed;
}

// ── Casper wallet message signature verification ──────────────────────────────

/**
 * Verify a CSPR.click `signMessage` signature against a Casper public key.
 * CSPR.click signs `"Casper Message:\n" + message` (standard Casper message prefix).
 * Also verifies raw message bytes as fallback for SDK signers.
 */
export async function verifyCasperMessageSignature(
  publicKeyHex: string,
  message: string,
  signatureHex: string,
): Promise<{ valid: boolean; accountHash?: string }> {
  try {
    const casper = await import("casper-js-sdk");
    const sdk = (casper as any).default ?? casper;
    const { PublicKey } = sdk;

    const cleanPubKey = publicKeyHex.trim().replace(/^0x/i, "");
    const pubKey = PublicKey.fromHex(cleanPubKey);
    const accountHash = "00" + pubKey.accountHash().toHex();

    const cleanSig = signatureHex.trim().replace(/^0x/i, "");
    const rawSigBytes = Uint8Array.from(Buffer.from(cleanSig, "hex"));

    // casper-js-sdk v5 PublicKey.verifySignature(msg, sig) strips the leading
    // 1-byte algorithm tag from sig, so it expects 65 bytes (tag + 64-byte sig).
    let taggedSig: Uint8Array;
    if (rawSigBytes.length === 65) {
      taggedSig = rawSigBytes;
    } else if (rawSigBytes.length === 64) {
      const algoTag = parseInt(cleanPubKey.slice(0, 2), 16);
      if (algoTag !== 1 && algoTag !== 2) return { valid: false };
      taggedSig = new Uint8Array(65);
      taggedSig[0] = algoTag;
      taggedSig.set(rawSigBytes, 1);
    } else {
      return { valid: false };
    }

    const prefixed = new TextEncoder().encode(`Casper Message:\n${message}`);
    const raw = new TextEncoder().encode(message);

    const tryVerify = (payload: Uint8Array): boolean => {
      try {
        return Boolean(pubKey.verifySignature(payload, taggedSig));
      } catch {
        return false;
      }
    };

    const valid = tryVerify(prefixed) || tryVerify(raw);
    return valid ? { valid: true, accountHash } : { valid: false };
  } catch {
    return { valid: false };
  }
}
