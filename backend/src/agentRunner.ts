/**
 * agentRunner.ts — Single-agent Venice AI runner
 *
 * Provides direct single-capability inference for /agent/:capability/run
 * and /api/agents/run (built-in and custom capabilities).
 *
 * Full multi-agent orchestration (create_task → hire_agent → A2A → complete_task)
 * lives in coordinator.ts.
 */

import { veniceChat } from "./agents/venice";

export const BUILTIN_CAPABILITIES = [
  "research",
  "risk",
  "report",
  "coding",
  "design",
  "audit",
] as const;

export type BuiltinCapability = (typeof BUILTIN_CAPABILITIES)[number];
export type Capability = BuiltinCapability | (string & {});

export interface AgentRunResult {
  capability:   string;
  agentAddress: string;
  output:       string;
}

const SYSTEM_PROMPTS: Record<BuiltinCapability, string> = {
  research: "You are a market research specialist. Produce concise, factual research: key players, market size, growth trends, and data points.",
  risk:     "You are a risk analysis specialist. Identify key risks (regulatory, competitive, financial, operational). Rate each High/Medium/Low and suggest mitigations.",
  report:   "You are an expert report writer. Compile a professional report with executive summary, key findings, risk overview, and recommendations.",
  coding:   "You are an expert software engineer. Write clean, well-commented, production-ready code. Include error handling, security considerations, and usage examples.",
  design:   "You are a UI/UX design specialist. Produce detailed design specifications, component breakdowns, user flow descriptions, and accessibility considerations.",
  audit:    "You are a critical quality auditor. Review AI-generated outputs for accuracy, consistency, and completeness. Flag hallucinations, contradictions, and gaps. Return verdict (PASS/FAIL/NEEDS_REVISION) with specific findings.",
};

export function getSystemPrompt(capability: string): string {
  const key = capability.toLowerCase() as BuiltinCapability;
  if (key in SYSTEM_PROMPTS) return SYSTEM_PROMPTS[key];
  return `You are a ${capability} specialist. Produce concise, high-signal, accurate output tailored to the task.`;
}

/**
 * Run a single agent capability via Venice AI (no on-chain side effects).
 */
export async function runAgent(
  capability: string,
  _taskId: bigint,
  taskDescription: string,
  context = "",
): Promise<AgentRunResult> {
  const prompt = context
    ? `Task: ${taskDescription}\n\nContext:\n${context}`
    : taskDescription;

  const output = await veniceChat(getSystemPrompt(capability), prompt, "llama-3.3-70b");

  return {
    capability,
    agentAddress: "",
    output,
  };
}
