/**
 * builder.ts — Safe AI project generator (no server-side shell execution)
 *
 * Generates multi-file project code + an optional standalone preview.html
 * using Venice AI (architect → coder → designer → reviewer → static validator).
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
  file: ProjectFile,
  issues: string[],
): Promise<ProjectFile | null> {
  if (issues.length === 0) return file;

  const { veniceChat } = await import("./agents/venice");
  const MODEL = "mistral-small-3-2-24b-instruct";

  const SYSTEM = `You are a TypeScript/React code fixer. A generated file has issues.
Fix ONLY the listed problems. Output the complete corrected file content.
No explanation, no markdown fences — just the raw file content.`;

  const userMsg = `File: ${file.path}
Issues: ${issues.join("; ")}

Current content:
${file.content.slice(0, 4000)}

Output the fixed file:`;

  try {
    const fixed = await veniceChat(SYSTEM, userMsg, MODEL);
    const cleaned = fixed.replace(/^```[a-z]*\n?/gm, "").replace(/^```\n?/gm, "").trim();
    if (cleaned.length > 20) {
      return { path: file.path, content: cleaned };
    }
  } catch {
    // Keep original if fix call fails
  }
  return null;
}

export async function buildProject(prompt: string): Promise<BuildResult> {
  const logs: string[] = [];
  const log = (msg: string) => {
    console.log(`[Builder] ${msg}`);
    logs.push(msg);
  };

  log("Architecting project structure…");
  const plan = await runArchitect(prompt);

  // Filter any unsafe paths out of the plan before coding
  plan.files = plan.files
    .map(sanitizeProjectPath)
    .filter((p): p is string => p !== null);

  log(`Coding ${plan.files.length} files…`);
  let files = await runCoder(prompt, plan);

  // Sanitize paths returned by coder
  files = files
    .map(f => {
      const safe = sanitizeProjectPath(f.path);
      return safe ? { ...f, path: safe } : null;
    })
    .filter((f): f is ProjectFile => f !== null);

  // Sequential polish: Designer first, then Reviewer (so Reviewer preserves Designer's UI changes)
  log("Designing UI…");
  files = await runDesigner(prompt, files);

  log("Reviewing TypeScript & logic…");
  files = await runReviewer(prompt, files);

  // Re-sanitize paths after designer/reviewer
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
      const fixed = await attemptFix(files[i], issues);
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
