"use client";

import { useCallback, useEffect, useState, useRef } from "react";
import type { SignTypedDataParams, SignTypedDataResult } from "@make-software/csprclick-core-types";
import { useClickRef } from "@/contexts/click-context";
import { BACKEND_URL } from "@/lib/constants";

interface WalletState {
  connected:     boolean;
  address:       string;       // Casper public key hex ("01..." or "02...")
  accountHash:   string;       // Derived "00<64hex>" account hash for settlement matching
  connecting:    boolean;
  sdkReady:      boolean;
  error:         string | null;
  copied:        boolean;
  connect:       () => void;
  disconnect:    () => void;
  copyAddress:   () => void;
  signTypedData: (params: SignTypedDataParams) => Promise<SignTypedDataResult | undefined>;
  signMessage:   (message: string) => Promise<string | undefined>;
}

export function useWallet(): WalletState {
  const { publicKey, clickRef, ready, error: sdkError, signTypedData: clickSignTypedData } = useClickRef();
  const [connecting, setConnecting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [resolvedHash, setResolvedHash] = useState<{ key: string; hash: string } | null>(null);
  const connectTimeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    return () => {
      if (connectTimeoutRef.current) clearTimeout(connectTimeoutRef.current);
    };
  }, []);

  useEffect(() => {
    if (connectTimeoutRef.current) {
      clearTimeout(connectTimeoutRef.current);
      connectTimeoutRef.current = undefined;
    }
  }, [publicKey, ready]);

  // Resolve Casper account hash ("00<64hex>") whenever publicKey changes
  useEffect(() => {
    if (!publicKey) return;
    let cancelled = false;
    fetch(`${BACKEND_URL}/wallet/account-hash?publicKey=${encodeURIComponent(publicKey)}`)
      .then(r => (r.ok ? r.json() : null))
      .then((data: { accountHash?: string } | null) => {
        if (!cancelled && data?.accountHash) {
          setResolvedHash({ key: publicKey, hash: data.accountHash });
        }
      })
      .catch(() => { /* ignore */ });
    return () => { cancelled = true; };
  }, [publicKey]);

  const accountHash = publicKey && resolvedHash?.key === publicKey ? resolvedHash.hash : "";

  const connect = useCallback(() => {
    if (!clickRef) return;
    setConnecting(true);
    connectTimeoutRef.current = setTimeout(() => setConnecting(false), 30000);
    try {
      clickRef.signIn();
    } catch {
      setConnecting(false);
      if (connectTimeoutRef.current) {
        clearTimeout(connectTimeoutRef.current);
        connectTimeoutRef.current = undefined;
      }
    }
  }, [clickRef]);

  const disconnect = useCallback(() => {
    try {
      clickRef?.signOut();
    } catch {
      // Ignore disconnect errors
    }
  }, [clickRef]);

  const copyAddress = useCallback(() => {
    if (!publicKey) return;
    navigator.clipboard.writeText(publicKey);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, [publicKey]);

  const signMessage = useCallback(
    async (message: string): Promise<string | undefined> => {
      if (!clickRef || !publicKey) return undefined;
      const res = await clickRef.signMessage(message, publicKey);
      if (!res || res.cancelled || res.error || !res.signatureHex) return undefined;
      return res.signatureHex;
    },
    [clickRef, publicKey],
  );

  return {
    connected: !!publicKey,
    address: publicKey ?? "",
    accountHash,
    connecting: connecting && !publicKey,
    sdkReady: ready,
    error: sdkError,
    copied,
    connect,
    disconnect,
    copyAddress,
    signTypedData: clickSignTypedData,
    signMessage,
  };
}
