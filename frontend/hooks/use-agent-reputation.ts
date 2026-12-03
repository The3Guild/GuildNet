"use client";

import { useState, useEffect, useCallback } from "react";
import { BACKEND_URL } from "@/lib/constants";

export interface ReputationData {
  tasksCompleted:  number;
  tasksFailed:     number;
  score:           number;
  lastUpdated:     string;
  userRating:      number | null;
  userRatingCount: number;
}

export interface ReputationEvent {
  agent:       string;
  taskId:      string;
  score?:      number;
  success:     boolean;
  timestamp:   string;
  deployHash?: string;
}

export function useAgentReputation(accountHash: string | undefined) {
  const [reputation, setReputation] = useState<ReputationData | null>(null);
  const [events, setEvents]         = useState<ReputationEvent[]>([]);
  const [loading, setLoading]       = useState(!!accountHash);
  const [error, setError]           = useState<string | null>(null);

  const fetchReputation = useCallback(async () => {
    if (!accountHash) return;
    try {
      const res = await window.fetch(`${BACKEND_URL}/agents/${accountHash}/reputation`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setReputation(data.reputation ?? null);
      setEvents(data.events ?? []);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [accountHash]);

  useEffect(() => {
    if (!accountHash) return;
    let cancelled = false;

    (async () => {
      try {
        const res = await window.fetch(`${BACKEND_URL}/agents/${accountHash}/reputation`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (cancelled) return;
        setReputation(data.reputation ?? null);
        setEvents(data.events ?? []);
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [accountHash]);

  return { reputation, setReputation, events, loading, error, refresh: fetchReputation };
}
