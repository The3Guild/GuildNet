/**
 * builder.ts — Safe AI project generator (agent-dispatch edition)
 *
 * Generates multi-file project code + an optional standalone preview.html
 * using registered agents (architect → coder → designer → reviewer → auto-fix).
 * The coordinator injects a dispatch function; this module has no inference
 * capability of its own.
 *
 * Security:
 * - Never runs `execSync` or `spawn` on LLM-generated commands (eliminates RCE).
 * - Never writes generated files to the server filesystem (eliminates path traversal).
 * - Validates relative file paths and imports in memory and returns files for
 *   client-side viewing, download, and sandboxed iframe preview.
 */

import path from "path";
import {
  runArchitect,
  runCoder,
  runDesigner,
  runReviewer,
  type ProjectFile,
  type BuildPlan,
} from "./agents/builder";
import { type AgentDispatcher } from "./a2a";

export interface BuildResult {
  prompt:   string;
  plan:     BuildPlan;
  files:    ProjectFile[];
  html?:    string;
  buildLog: string;
  success:  boolean;
  attempts: number;
}

/**
 * Reject unsafe relative paths (path traversal, absolute paths, null bytes).
 */
export function sanitizeProjectPath(filePath: string): string | null {
  if (!filePath || filePath.includes("\0") || filePath.includes("\\")) {
    return null;
  }
  const normalized = path.posix.normalize(filePath.trim());
  if (
    !normalized ||
    normalized === "." ||
    normalized.startsWith("/") ||
    normalized.startsWith("..") ||
    normalized.includes("/../")
  ) {
    return null;
  }
  return normalized;
}

/**
 * Static validation of a generated file against the full generated file set.
 */
export function validateFile(file: ProjectFile, allPaths: Set<string>): string[] {
  const issues: string[] = [];
  const { path: filePath, content } = file;

  if (filePath.endsWith(".json")) {
    try {
      JSON.parse(content);
    } catch (e) {
      issues.push(`Invalid JSON: ${(e as Error).message}`);
    }
    return issues;
  }

  if (filePath.endsWith(".config.js") || filePath.endsWith(".config.ts")) {
    return issues;
  }

  if (content.startsWith("```") || content.includes("```\n")) {
    issues.push("Contains unstripped markdown code fences");
  }

  if (/\bTODO\b/.test(content) && content.length < 100) {
    issues.push("File is just a TODO placeholder");
  }

  if (content.trim().length === 0) {
    issues.push("File is empty");
  }

  // Check relative imports resolve to a generated file
  if (/\.(ts|tsx|js|jsx)$/.test(filePath)) {
    const dir = path.posix.dirname(filePath);
    const importMatches = content.matchAll(/from\s+["']([^"']+)["']/g);
    for (const match of importMatches) {
      const importPath = match[1];
      if (!importPath.startsWith("./") && !importPath.startsWith("../")) continue;

      const resolved = path.posix.normalize(path.posix.join(dir, importPath));
      const candidates = [
        resolved,
        `${resolved}.ts`,
        `${resolved}.tsx`,
        `${resolved}.js`,
        `${resolved}.jsx`,
        `${resolved}.css`,
        `${resolved}/index.ts`,
        `${resolved}/index.tsx`,
        `${resolved}/index.js`,
      ];
      if (!candidates.some(c => allPaths.has(c))) {
        issues.push(`Unresolved relative import "${importPath}"`);
      }
    }
  }

  if (/\.(tsx|jsx)$/.test(filePath)) {
    const openBraces = (content.match(/{/g) ?? []).length;
    const closeBraces = (content.match(/}/g) ?? []).length;
    if (Math.abs(openBraces - closeBraces) > 5) {
      issues.push(`Unbalanced braces: ${openBraces} open, ${closeBraces} close`);
    }
  }

  return issues;
}

async function attemptFix(
  file:     ProjectFile,
  issues:   string[],
  dispatch: AgentDispatcher,
): Promise<ProjectFile | null> {
  if (issues.length === 0) return file;

  const description = `You are a TypeScript/React code fixer. A generated file has issues.
Fix ONLY the listed problems. Output the complete corrected file content.
No explanation, no markdown fences — just the raw file content.

File: ${file.path}
Issues: ${issues.join("; ")}

Current content:
${file.content.slice(0, 4000)}

Output the fixed file:`;

  try {
    const result = await dispatch("audit", description, `fix-${file.path}`);
    if (!result.ok) return null;
    const cleaned = result.output.replace(/^```[a-z]*\n?/gm, "").replace(/^```\n?/gm, "").trim();
    return cleaned.length > 20 ? { path: file.path, content: cleaned } : null;
  } catch {
    return null;
  }
}

export async function buildProject(prompt: string, dispatch: AgentDispatcher): Promise<BuildResult> {
  const logs: string[] = [];
  const log = (msg: string) => {
    console.log(`[Builder] ${msg}`);
    logs.push(msg);
  };

  log("Architecting project structure…");
  const plan = await runArchitect(prompt, dispatch);

  plan.files = plan.files
    .map(sanitizeProjectPath)
    .filter((p): p is string => p !== null);

  log(`Coding ${plan.files.length} files…`);
  let files = await runCoder(prompt, plan, dispatch);

  files = files
    .map(f => {
      const safe = sanitizeProjectPath(f.path);
      return safe ? { ...f, path: safe } : null;
    })
    .filter((f): f is ProjectFile => f !== null);

  log("Designing UI…");
  files = await runDesigner(prompt, files, dispatch);

  log("Reviewing TypeScript & logic…");
  files = await runReviewer(prompt, files, dispatch);

  files = files
    .map(f => {
      const safe = sanitizeProjectPath(f.path);
      return safe ? { ...f, path: safe } : null;
    })
    .filter((f): f is ProjectFile => f !== null);

  // Static validation + auto-fix pass
  log("Validating generated files…");
  const allPaths = new Set(files.map(f => f.path));
  let remainingIssues = 0;
  let fixedCount = 0;

  for (let i = 0; i < files.length; i++) {
    const issues = validateFile(files[i], allPaths);
    if (issues.length > 0) {
      log(`${files[i].path}: ${issues.join("; ")}`);
      const fixed = await attemptFix(files[i], issues, dispatch);
      if (fixed) {
        files[i] = fixed;
        fixedCount++;
        const after = validateFile(files[i], allPaths);
        remainingIssues += after.length;
      } else {
        remainingIssues += issues.length;
      }
    }
  }

  if (fixedCount > 0) log(`Auto-fixed ${fixedCount} file(s).`);

  const htmlFile = files.find(
    f =>
      f.path.endsWith(".html") &&
      (f.content.includes("<!DOCTYPE") || f.content.includes("<html")),
  );

  const success = files.length > 0 && remainingIssues === 0;
  log(`Done — ${files.length} files generated (issues remaining: ${remainingIssues}).`);

  return {
    prompt,
    plan,
    files,
    html:     htmlFile?.content,
    buildLog: logs.join("\n"),
    success,
    attempts: 1,
  };
}
