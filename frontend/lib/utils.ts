import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function shortenAddress(address: string): string {
  if (address.length <= 10) return address;
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

/**
 * Format a Casper public key ("01..."/"02...") or "00<64hex>" account hash
 * into a valid testnet.cspr.live /account/<id> path segment.
 */
export function formatExplorerAccount(addressOrHash: string): string {
  const clean = addressOrHash.trim();
  if (/^00[0-9a-f]{64}$/i.test(clean)) {
    return `account-hash-${clean.slice(2)}`;
  }
  return clean;
}
