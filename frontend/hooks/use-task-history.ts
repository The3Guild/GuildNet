"use client";

import { useState, useEffect, useCallback } from "react";
import { BACKEND_URL } from "@/lib/constants";
import type { TaskRecord } from "./use-tasks";

const STORAGE_KEY = "guildnet:task-history";

function readLocalHistory(): TaskRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function useTaskHistory() {
  // Always start empty on SSR & first client render to avoid hydration mismatch
  const [history, setHistory] = useState<TaskRecord[]>([]);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      const local = readLocalHistory();
      let remote: TaskRecord[] = [];
      try {
        const r = await fetch(`${BACKEND_URL}/tasks`);
        if (r.ok) {
          const data = (await r.json()) as { tasks?: TaskRecord[] };
          remote = data.tasks ?? [];
        }
      } catch {
        /* offline fallback: keep local cache */
      }

      if (cancelled) return;
      const map = new Map<string, TaskRecord>();
      for (const t of remote) map.set(`${t.taskId}-${t.createdAt}`, t);
      for (const t of local) {
        const k = `${t.taskId}-${t.createdAt}`;
        if (!map.has(k)) map.set(k, t);
      }
      const merged = Array.from(map.values())
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, 50);
      setHistory(merged);
    })();

    return () => { cancelled = true; };
  }, []);

  const addTask = useCallback((task: TaskRecord) => {
    setHistory(prev => {
      const next = [task, ...prev].slice(0, 50);
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch { /* ignore quota errors */ }
      return next;
    });
  }, []);

  const clearHistory = useCallback(() => {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch { /* ignore */ }
    setHistory([]);
  }, []);

  return { history, addTask, clearHistory };
}
