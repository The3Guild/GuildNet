/**
 * agents/builder.ts — Multi-stage project builder (agent-dispatch edition)
 *
 * Each build stage dispatches to a registered agent via the A2A contract.
 * The coordinator injects a `dispatch` function so this module has no
 * inference capability of its own.
 *
 * Stage → Capability mapping:
 *   Architect → "report"   (structured planning output)
 *   Coder     → "coding"
 *   Designer  → "design"
 *   Reviewer  → "audit"
 */

import type { AgentDispatcher } from "../a2a";

export interface ProjectFile { path: string; content: string; }

export interface BuildPlan {
  stack:       string;
  framework:   string;
  files:       string[];
  installCmd:  string;
  buildCmd:    string;
  devCmd:      string;
  description: string;
}

// ── JSON helpers ───────────────────────────────────────────────────────────────

function parseJSON<T>(raw: string): T {
  const cleaned = raw.replace(/^```[a-z]*\n?/gm, "").replace(/^```\n?/gm, "").trim();
  try { return JSON.parse(cleaned) as T; } catch {}
  const objMatch = cleaned.match(/(\{[\s\S]*\}|\[[\s\S]*\])/);
  if (objMatch) { try { return JSON.parse(objMatch[1]) as T; } catch {} }
  const repaired = cleaned.replace(/,\s*$/, "") + (cleaned.startsWith("[") ? "]" : "}");
  try { return JSON.parse(repaired) as T; } catch {}
  throw new Error(`JSON parse failed: ${cleaned.slice(0, 200)}`);
}

// ── Architect ─────────────────────────────────────────────────────────────────

export async function runArchitect(
  prompt:   string,
  dispatch: AgentDispatcher,
): Promise<BuildPlan> {
  const description = `You are a senior software architect. Given the following product description, output ONLY a JSON object — no explanation, no markdown, no fences.

Format:
{
  "stack": "Next.js 14 + Tailwind + TypeScript",
  "framework": "nextjs",
  "files": ["package.json","tsconfig.json","tailwind.config.js","src/app/layout.tsx","src/app/page.tsx","src/app/globals.css","preview.html"],
  "installCmd": "npm install",
  "buildCmd": "npm run build",
  "devCmd": "npm run dev",
  "description": "one sentence"
}

Rules:
- framework must be: "nextjs" | "vite-react" | "vite-vanilla"
- Always include package.json with ALL dependencies
- Always include a self-contained "preview.html" (single-file HTML + inline CSS/JS)
- For dApp: use Next.js + Casper (CSPR.click) + Tailwind + TypeScript
- Use relative file paths only (no leading "/" or "..")
- Max 12 files

Product: ${prompt}`;

  const result = await dispatch("report", description, "build-architect");
  if (!result.ok) throw new Error(`Architect agent failed: ${result.reason}`);
  return parseJSON<BuildPlan>(result.output);
}

// ── File generator ────────────────────────────────────────────────────────────

async function generateFile(
  filePath:      string,
  prompt:        string,
  plan:          BuildPlan,
  existingFiles: ProjectFile[],
  dispatch:      AgentDispatcher,
): Promise<ProjectFile> {
  const ext      = filePath.split(".").pop() ?? "";
  const isHtml   = ext === "html";
  const isConfig = ["json", "toml", "js", "ts"].includes(ext) && !filePath.includes("app/");
  const isStyle  = ext === "css";
  const isApi    = filePath.includes("/api/");
  const isUI     = ["tsx", "jsx"].includes(ext);

  const contextSnippet = existingFiles.length > 0
    ? `\nExisting files for reference:\n${existingFiles.slice(0, 3).map(f => `// ${f.path}\n${f.content.slice(0, 300)}`).join("\n\n")}`
    : "";

  const instruction = isHtml
    ? `Output ONLY a complete, self-contained HTML5 document (<!DOCTYPE html>...) with inline CSS and interactive vanilla JS for ${filePath}. Dark theme, visually polished. No explanation, no markdown fences.`
    : isConfig
    ? `Output ONLY the complete file content for ${filePath}. No explanation.`
    : isStyle
    ? `Output ONLY complete CSS for ${filePath}. Use Tailwind @layer directives. No explanation.`
    : isApi
    ? `Output ONLY complete TypeScript for the API route ${filePath}. Use Next.js App Router conventions. Include realistic mock data. No explanation.`
    : isUI
    ? `Output ONLY complete TypeScript/TSX for ${filePath}. Use Tailwind CSS. Dark theme, real interactive state, no TODOs. No explanation.`
    : `Output ONLY complete TypeScript for ${filePath}. No explanation.`;

  const description = `${instruction}\n\nProduct: ${prompt}\nStack: ${plan.stack}\nFile: ${filePath}${contextSnippet}`;
  const result = await dispatch("coding", description, `build-file-${filePath}`);
  if (!result.ok) throw new Error(`Coder agent failed for ${filePath}: ${result.reason}`);

  const clean = result.output.replace(/^```[a-z]*\n?/gm, "").replace(/^```\n?/gm, "").trim();
  return { path: filePath, content: clean };
}

// ── Coder ─────────────────────────────────────────────────────────────────────

export async function runCoder(
  prompt:   string,
  plan:     BuildPlan,
  dispatch: AgentDispatcher,
): Promise<ProjectFile[]> {
  const files: ProjectFile[] = [];
  const BATCH_SIZE = 4;

  const configFiles = plan.files.filter(f =>
    f === "package.json" || f === "tsconfig.json" || f.endsWith(".config.js") || f.endsWith(".config.ts"),
  );
  const otherFiles = plan.files.filter(f => !configFiles.includes(f));

  const configResults = await Promise.all(
    configFiles.map(f => generateFile(f, prompt, plan, [], dispatch)),
  );
  files.push(...configResults);

  for (let i = 0; i < otherFiles.length; i += BATCH_SIZE) {
    const batch = otherFiles.slice(i, i + BATCH_SIZE);
    const results = await Promise.all(
      batch.map(f => generateFile(f, prompt, plan, files.slice(0, 2), dispatch)),
    );
    files.push(...results);
  }

  return files;
}

// ── Designer ──────────────────────────────────────────────────────────────────

export async function runDesigner(
  prompt:   string,
  files:    ProjectFile[],
  dispatch: AgentDispatcher,
): Promise<ProjectFile[]> {
  const uiFiles = files.filter(f => /\.(tsx|jsx|css)$/.test(f.path) && !f.path.includes("config"));
  if (uiFiles.length === 0) return files;

  const toPolish = uiFiles.slice(0, 4);
  const polished = await Promise.all(toPolish.map(async f => {
    try {
      const description = `You are a senior UI engineer. Improve the visual design of this file. Dark, modern, professional with Tailwind. Keep ALL logic identical. Output ONLY a JSON array: [{"path":"...","content":"..."}]. No explanation.\n\nProduct: ${prompt}\n\nFile: ${f.path}\n\n${f.content.slice(0, 2000)}`;
      const result = await dispatch("design", description, `build-design-${f.path}`);
      if (!result.ok) return f;
      const arr = parseJSON<ProjectFile[]>(result.output);
      return arr[0] ?? f;
    } catch { return f; }
  }));

  const map = new Map(files.map(f => [f.path, f]));
  for (const f of polished) map.set(f.path, f);
  return Array.from(map.values());
}

// ── Reviewer ──────────────────────────────────────────────────────────────────

export async function runReviewer(
  prompt:   string,
  files:    ProjectFile[],
  dispatch: AgentDispatcher,
): Promise<ProjectFile[]> {
  const srcFiles = files.filter(f => /\.(ts|tsx)$/.test(f.path)).slice(0, 4);
  if (srcFiles.length === 0) return files;

  try {
    const description = `You are a TypeScript expert. Fix any import errors, missing types, or bugs in these files. Output ONLY a JSON array of fixed files: [{"path":"...","content":"..."}]. If nothing is wrong, output [].\n\nProduct: ${prompt}\n\nFiles:\n${JSON.stringify(srcFiles.map(f => ({ path: f.path, content: f.content.slice(0, 1000) })))}`;
    const result = await dispatch("audit", description, "build-review");
    if (!result.ok) return files;
    const fixes = parseJSON<ProjectFile[]>(result.output);
    const map = new Map(files.map(f => [f.path, f]));
    for (const f of fixes) map.set(f.path, f);
    return Array.from(map.values());
  } catch { return files; }
}
