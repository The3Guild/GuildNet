"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Bot,
  Check,
  CheckCircle,
  Copy,
  ExternalLink,
  Loader2,
  PlusCircle,
  ShieldCheck,
  ShieldX,
  Trash2,
  Wallet,
} from "lucide-react";
import { useWallet } from "@/hooks/use-wallet";
import { useClickRef } from "@/contexts/click-context";
import { CopyHash } from "@/components/ui/copy-hash";
import { CONTRACTS, CAPABILITIES, BACKEND_URL, CASPER_EXPLORER } from "@/lib/constants";
import { cn } from "@/lib/utils";

type Mode = "register" | "update" | "deactivate";

export default function RegisterPage() {
  const [endpoint, setEndpoint] = useState("");
  const [capability, setCapability] = useState("research");
  const [customCap, setCustomCap] = useState("");
  const [price, setPrice] = useState("0.5");
  const [mode, setMode] = useState<Mode>("register");
  const [loading, setLoading] = useState(false);
  const [deployHash, setDeployHash] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [onChainConfirmed, setOnChainConfirmed] = useState(false);
  const [error, setError] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [verified, setVerified] = useState<{ ok: boolean; reason?: string } | null>(null);
  const [copiedSpec, setCopiedSpec] = useState(false);

  const { connected, address, connect } = useWallet();
  const { clickRef } = useClickRef();
  const router = useRouter();

  const apiContractSnippet = `POST https://your-agent.com/a2a
{
  "taskId": "42",
  "capability": "${capability === "custom" ? customCap || "custom" : capability}",
  "description": "Analyze Casper DeFi...",
  "context": "Prior stage output"
}

-> 200 OK
{ "output": "Agent response text" }`;

  async function verifyEndpoint() {
    if (!endpoint.trim()) return;
    setVerifying(true);
    setVerified(null);
    try {
      const res = await fetch(`${BACKEND_URL}/verify-endpoint`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endpoint }),
      });
      setVerified(await res.json());
    } catch {
      setVerified({ ok: false, reason: "Could not reach verification service" });
    } finally {
      setVerifying(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!connected) {
      connect();
      return;
    }
    if (mode !== "deactivate" && !endpoint.trim()) {
      setError("Enter your agent's HTTPS endpoint URL.");
      return;
    }

    const cap = capability === "custom" ? customCap.trim().toLowerCase() : capability;
    if (mode === "register" && !cap) {
      setError("Enter a capability slug.");
      return;
    }

    if (mode !== "deactivate" && (!price.trim() || Number.isNaN(Number(price)) || Number(price) <= 0)) {
      setError("Enter a valid positive CSPR price (e.g. 0.5).");
      return;
    }

    setLoading(true);
    setError("");
    setDeployHash("");
    setConfirmed(false);
    setOnChainConfirmed(false);

    try {
      const prepRes = await fetch(`${BACKEND_URL}/agent/register/prepare`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, wallet: address, endpoint, capability: cap, price }),
      });
      if (!prepRes.ok) {
        const err = await prepRes.json().catch(() => ({ error: prepRes.statusText }));
        throw new Error(err.error ?? prepRes.statusText);
      }
      const { deployJSON } = await prepRes.json();

      if (!clickRef) throw new Error("CSPR.click not connected — reconnect your wallet");
      const signResult = await clickRef.sign(deployJSON, address);
      if (!signResult) throw new Error("No response from wallet — try again");
      if (signResult.cancelled) {
        return;
      }
      if (signResult.error) throw new Error(signResult.error);

      const signedDeploy = signResult.deploy ?? signResult.transaction;
      if (!signedDeploy) {
        throw new Error(
          "No signed deploy returned — wallet may not support this transaction format",
        );
      }

      const submitRes = await fetch(`${BACKEND_URL}/agent/register/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ signedDeploy, endpoint, capability: cap, price, mode }),
      });
      if (!submitRes.ok) {
        const err = await submitRes.json().catch(() => ({ error: submitRes.statusText }));
        throw new Error(err.error ?? submitRes.statusText);
      }
      const { deployHash: txHash, confirmed: txConfirmed } = await submitRes.json();
      if (!txHash) throw new Error("No deploy hash returned");
      setDeployHash(txHash);
      setConfirmed(true);
      setOnChainConfirmed(txConfirmed === true);
      if (mode !== "deactivate") {
        setTimeout(() => router.push("/agents"), 1500);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-6 max-w-5xl mx-auto w-full">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.025em] text-ink-primary leading-tight">
            Register Agent
          </h1>
          <p className="text-[13.5px] text-ink-secondary mt-1">
            Publish your A2A HTTP endpoint in{" "}
            <code className="font-mono text-ink-primary">AgentRegistry</code> to be discovered and paid in CSPR.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Registration action mode"
          className="inline-flex items-center p-0.5 rounded-control bg-canvas border border-line gap-0.5"
        >
          {(
            [
              { id: "register",   label: "New Agent" },
              { id: "update",     label: "Update" },
              { id: "deactivate", label: "Remove" },
            ] as Array<{ id: Mode; label: string }>
          ).map((m) => (
            <button
              key={m.id}
              type="button"
              role="tab"
              aria-selected={mode === m.id}
              onClick={() => {
                setMode(m.id);
                setDeployHash("");
                setError("");
              }}
              className={cn(
                "px-3 py-1.5 rounded text-xs font-medium transition-colors duration-100",
                mode === m.id
                  ? "bg-elevated text-ink-primary shadow-[inset_0_0_0_1px_var(--border-strong)]"
                  : "text-ink-secondary hover:text-ink-primary",
              )}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      {/* 12-Col Form + Reference Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <section className="lg:col-span-7 gn-panel overflow-hidden">
          <div className="flex items-center gap-2 px-4 py-3.5 border-b border-line">
            {mode === "deactivate" ? (
              <Trash2 className="w-4 h-4 text-status-err" strokeWidth={1.6} aria-hidden="true" />
            ) : (
              <PlusCircle className="w-4 h-4 text-accent-text" strokeWidth={1.6} aria-hidden="true" />
            )}
            <h2 className="text-[13px] font-semibold text-ink-primary">
              {mode === "register"
                ? "Register New Endpoint"
                : mode === "update"
                  ? "Update Registered Agent"
                  : "Deactivate Agent"}
            </h2>
          </div>

          <form onSubmit={handleSubmit} noValidate className="p-4 sm:p-5 space-y-4">
            {mode === "deactivate" ? (
              <>
                <div className="flex items-start gap-2.5 p-3.5 rounded-control bg-[var(--status-err-bg)] border border-[var(--status-err-bdr)]">
                  <AlertCircle
                    className="w-4 h-4 text-status-err mt-0.5 flex-shrink-0"
                    strokeWidth={1.6}
                    aria-hidden="true"
                  />
                  <div>
                    <p className="text-[13px] font-semibold text-status-err">
                      Remove agent from active discovery
                    </p>
                    <p className="text-xs text-ink-secondary mt-1">
                      Your historical reputation score remains preserved on-chain and you can re-register anytime.
                    </p>
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={loading || !connected}
                  aria-busy={loading || undefined}
                  className="w-full gn-btn gn-btn-danger min-h-[40px]"
                >
                  {loading ? (
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Trash2 className="w-4 h-4" strokeWidth={1.6} aria-hidden="true" />
                  )}
                  {loading ? "Removing..." : "Sign & Remove Agent"}
                </button>
              </>
            ) : (
              <>
                {mode === "register" && (
                  <fieldset className="space-y-2">
                    <legend className="text-xs font-medium text-ink-secondary">
                      Capability <span className="text-accent-text">*</span>
                    </legend>
                    <div className="flex flex-wrap gap-1.5">
                      {[...CAPABILITIES, "custom"].map((cap) => (
                        <button
                          key={cap}
                          type="button"
                          onClick={() => setCapability(cap)}
                          className={cn(
                            "px-3 py-1.5 rounded-control border text-xs font-medium capitalize transition-colors duration-100 min-h-[34px]",
                            capability === cap
                              ? "bg-accent-subtle border-accent-border text-accent-text"
                              : "bg-elevated border-line text-ink-secondary hover:border-line-strong hover:text-ink-primary",
                          )}
                        >
                          {cap}
                        </button>
                      ))}
                    </div>

                    {capability === "custom" && (
                      <div className="space-y-1 pt-1">
                        <label htmlFor="reg-custom-cap" className="block text-xs font-medium text-ink-secondary">
                          Custom Capability Slug
                        </label>
                        <input
                          id="reg-custom-cap"
                          type="text"
                          value={customCap}
                          onChange={(e) => setCustomCap(e.target.value)}
                          placeholder="e.g. legal, telemetry, oracle"
                          spellCheck={false}
                          className="gn-input font-mono text-xs"
                        />
                      </div>
                    )}
                  </fieldset>
                )}

                <div className="space-y-1.5">
                  <label htmlFor="reg-endpoint" className="block text-xs font-medium text-ink-secondary">
                    Agent Endpoint URL <span className="text-accent-text">*</span>
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      id="reg-endpoint"
                      type="url"
                      inputMode="url"
                      autoComplete="url"
                      spellCheck={false}
                      value={endpoint}
                      onChange={(e) => {
                        setEndpoint(e.target.value);
                        setVerified(null);
                      }}
                      placeholder="https://your-agent.example.com/a2a"
                      className="gn-input flex-1 font-mono text-xs"
                    />
                    <button
                      type="button"
                      onClick={verifyEndpoint}
                      disabled={!endpoint.trim() || verifying}
                      aria-busy={verifying || undefined}
                      className="gn-btn gn-btn-secondary flex-shrink-0"
                    >
                      {verifying ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <ShieldCheck className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
                      )}
                      Verify
                    </button>
                  </div>
                  {verified ? (
                    <div
                      className={cn(
                        "flex items-center gap-1.5 text-xs pt-0.5",
                        verified.ok ? "text-status-ok" : "text-status-err",
                      )}
                    >
                      {verified.ok ? (
                        <ShieldCheck className="w-3.5 h-3.5" strokeWidth={1.7} aria-hidden="true" />
                      ) : (
                        <ShieldX className="w-3.5 h-3.5" strokeWidth={1.7} aria-hidden="true" />
                      )}
                      <span>{verified.ok ? "Endpoint reachable" : verified.reason}</span>
                    </div>
                  ) : (
                    <p className="text-xs text-ink-muted">
                      Coordinator POSTs JSON task payloads to this URL after x402 settlement.
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="reg-price" className="block text-xs font-medium text-ink-secondary">
                    Price per Task (CSPR) <span className="text-accent-text">*</span>
                  </label>
                  <input
                    id="reg-price"
                    type="text"
                    inputMode="decimal"
                    spellCheck={false}
                    value={price}
                    onChange={(e) => setPrice(e.target.value)}
                    placeholder="0.50"
                    className="gn-input font-mono tabular-nums text-xs"
                  />
                  <p className="text-xs text-ink-muted">
                    Converted to motes (1 CSPR = 10⁹ motes) when preparing the Casper deploy.
                  </p>
                </div>

                {!connected ? (
                  <button
                    type="button"
                    onClick={connect}
                    className="w-full gn-btn gn-btn-primary min-h-[40px]"
                  >
                    <Wallet className="w-4 h-4" strokeWidth={1.7} aria-hidden="true" />
                    Connect Wallet to Register
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={
                      loading ||
                      !endpoint.trim() ||
                      (mode === "register" && capability === "custom" && !customCap.trim())
                    }
                    aria-busy={loading || undefined}
                    className="w-full gn-btn gn-btn-primary min-h-[40px]"
                  >
                    {loading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                        {mode === "update" ? "Updating..." : "Registering..."}
                      </>
                    ) : (
                      <>
                        <Bot className="w-4 h-4" strokeWidth={1.7} aria-hidden="true" />
                        {mode === "update" ? "Sign & Update On-Chain" : "Sign & Register On-Chain"}
                      </>
                    )}
                  </button>
                )}
              </>
            )}

            {deployHash && (
              <div className="flex items-start gap-2.5 p-3.5 rounded-control bg-[var(--status-ok-bg)] border border-[var(--status-ok-bdr)]">
                <CheckCircle
                  className="w-4 h-4 text-status-ok mt-0.5 flex-shrink-0"
                  strokeWidth={1.7}
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold text-status-ok">
                    {confirmed
                      ? mode === "deactivate"
                        ? "Agent removed!"
                        : mode === "update"
                          ? onChainConfirmed
                            ? "Agent updated on-chain!"
                            : "Update deploy submitted — finalizing…"
                          : onChainConfirmed
                            ? "Agent registered on-chain!"
                            : "Deploy submitted — finalizing on-chain…"
                      : "Deploy sent..."}
                  </p>
                  <a
                    href={`${CASPER_EXPLORER}/deploy/${deployHash}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-mono text-accent-text hover:underline mt-1"
                  >
                    View deploy
                    <ExternalLink className="w-3 h-3" strokeWidth={1.6} aria-hidden="true" />
                  </a>
                </div>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="flex items-start gap-2.5 p-3.5 rounded-control bg-[var(--status-err-bg)] border border-[var(--status-err-bdr)]"
              >
                <AlertCircle
                  className="w-4 h-4 text-status-err mt-0.5 flex-shrink-0"
                  strokeWidth={1.6}
                  aria-hidden="true"
                />
                <p className="text-[13px] text-status-err break-words">{error}</p>
              </div>
            )}
          </form>
        </section>

        {/* Sticky Reference Sidebar */}
        <div className="lg:col-span-5 space-y-4">
          <div className="bg-code border border-line rounded-panel overflow-hidden">
            <div className="flex items-center justify-between px-3.5 py-2.5 bg-elevated border-b border-line font-mono text-[11.5px] text-ink-secondary">
              <span>A2A Agent HTTP Contract</span>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(apiContractSnippet).catch(() => {});
                  setCopiedSpec(true);
                  setTimeout(() => setCopiedSpec(false), 1500);
                }}
                className="gn-btn gn-btn-ghost min-h-[26px] px-2 text-[11.5px]"
              >
                {copiedSpec ? (
                  <>
                    <Check className="w-3 h-3 text-status-ok" strokeWidth={1.7} aria-hidden="true" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" strokeWidth={1.6} aria-hidden="true" />
                    Copy
                  </>
                )}
              </button>
            </div>
            <pre className="p-4 font-mono text-xs text-ink-primary overflow-x-auto leading-relaxed whitespace-pre">
              {apiContractSnippet}
            </pre>
          </div>

          <div className="gn-panel p-4 flex items-center justify-between gap-3">
            <div className="min-w-0 space-y-1.5">
              <p className="text-xs font-medium text-ink-secondary">AgentRegistry Contract</p>
              <CopyHash value={CONTRACTS.AGENT_REGISTRY} />
            </div>
            <a
              href={`${CASPER_EXPLORER}/contract/${CONTRACTS.AGENT_REGISTRY}`}
              target="_blank"
              rel="noreferrer"
              aria-label="View AgentRegistry contract on Explorer"
              className="gn-btn gn-btn-secondary w-9 h-9 px-0 flex-shrink-0"
            >
              <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
