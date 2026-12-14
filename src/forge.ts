import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { type SearchOptions, type SearchResult, SkillHub } from "owl-skill-hub";
import { type LintConfig, type LintResult, lintText } from "owl-skill-lint";

export const VERSION = "0.1.0";

export interface ForgeOptions {
  /** Agent name (kebab-case). Derived from the task when omitted. */
  name?: string;
  /** Skill hub to query. Defaults to the hub in $OWL_SKILL_HUB_HOME or ~/.owl-skill-hub. */
  hub?: SkillHub;
  /** Maximum number of skills to include (default 3). */
  maxSkills?: number;
  /** Keep skills scoring at least this fraction of the best score (default 0.35). */
  minRelativeScore?: number;
  /** Only consider skills carrying all of these tags. */
  tags?: string[];
  /** Tools to allow in addition to those declared by the selected skills. */
  allowTools?: string[];
  /** Tools that must never be allowed, even if a skill declares them. */
  denyTools?: string[];
  /** Tools allowed when no selected skill declares any (default ["Read"]). */
  defaultTools?: string[];
  /** "inline" embeds skill bodies (default); "reference" links to skill files. */
  skillMode?: "inline" | "reference";
}

export interface SelectedSkill {
  id: string;
  name: string;
  description: string;
  score: number;
  path: string;
  tools: string[];
}

export interface ToolPolicy {
  agent: string;
  allowedTools: string[];
  deniedTools: string[];
  /** For each allowed tool, the skills (or "user") that requested it. */
  grantedBy: Record<string, string[]>;
  skills: Array<{ id: string; name: string; score: number }>;
  generatedBy: string;
}

export interface ForgeResult {
  name: string;
  agentMarkdown: string;
  toolPolicy: ToolPolicy;
  skills: SelectedSkill[];
  lint: LintResult;
  /** Problems found in the tool policy. */
  policyErrors: string[];
  valid: boolean;
}

/** Lint configuration applied to generated agents: the agent profile of owl-skill-lint. */
export const AGENT_LINT_CONFIG: LintConfig = {
  profile: "agent",
  rules: {
    // Embedded skills legitimately repeat section names such as "Instructions".
    "duplicate-heading": "off",
    // Relative links inside embedded skills point next to the original skill file.
    "broken-reference": "off",
  },
};

const NAME_STOPWORDS = new Set(
  "a an and the of for to from in on with by into that this my our your me please create build make need want an agent which can will".split(
    " ",
  ),
);

/** Derives a kebab-case agent name from a task description. */
export function deriveName(task: string): string {
  const words = task
    .normalize("NFKD")
    .replace(/[\u0300-\u036F]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && !NAME_STOPWORDS.has(w));
  const name = words.slice(0, 4).join("-");
  return name ? `${name}-agent` : "task-agent";
}

function titleOf(name: string): string {
  const words = name.replace(/-agent$/, "").split("-");
  const text = words.join(" ");
  return `${text.charAt(0).toUpperCase()}${text.slice(1)} agent`;
}

function stripFrontmatter(text: string): string {
  return text.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)\s*(?:\r?\n|$)/, "").trim();
}

/** Shifts Markdown headings so the shallowest one becomes `targetLevel`, outside code fences. */
export function demoteHeadings(body: string, targetLevel: number): string {
  const lines = body.split(/\r?\n/);
  let inFence = false;
  let min = 7;
  for (const line of lines) {
    if (/^\s{0,3}(```|~~~)/.test(line)) inFence = !inFence;
    const m = inFence ? null : /^(#{1,6})\s/.exec(line);
    if (m?.[1]) min = Math.min(min, m[1].length);
  }
  if (min === 7) return body;
  const shift = targetLevel - min;
  inFence = false;
  return lines
    .map((line) => {
      if (/^\s{0,3}(```|~~~)/.test(line)) inFence = !inFence;
      const m = inFence ? null : /^(#{1,6})(\s.*)$/.exec(line);
      if (!m?.[1]) return line;
      const level = Math.min(6, Math.max(1, m[1].length + shift));
      return `${"#".repeat(level)}${m[2]}`;
    })
    .join("\n");
}

function oneLine(text: string, max: number): string {
  const clean = text.replace(/[<>]/g, "").replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 3).trimEnd()}...` : clean;
}

function uniq(values: string[]): string[] {
  return [...new Set(values.map((v) => v.trim()).filter(Boolean))];
}

/** Selects the skills that best match a task from the hub. */
export function selectSkills(
  task: string,
  hub: SkillHub,
  options: ForgeOptions = {},
): SelectedSkill[] {
  const search: SearchOptions = {
    limit: options.maxSkills ?? 3,
    minRelativeScore: options.minRelativeScore ?? 0.35,
  };
  if (options.tags?.length) search.tags = options.tags;
  return hub.search(task, search).map((r: SearchResult) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    score: r.score,
    path: r.path,
    tools: r.tools,
  }));
}

/** Builds the tool allow-list from selected skills and user overrides. */
export function buildToolPolicy(
  name: string,
  skills: SelectedSkill[],
  options: ForgeOptions = {},
): ToolPolicy {
  const denied = uniq(options.denyTools ?? []);
  const grantedBy: Record<string, string[]> = {};
  const grant = (tool: string, by: string) => {
    if (denied.includes(tool)) return;
    grantedBy[tool] = uniq([...(grantedBy[tool] ?? []), by]);
  };
  for (const skill of skills) for (const tool of skill.tools) grant(tool.trim(), skill.name);
  if (Object.keys(grantedBy).length === 0) {
    for (const tool of options.defaultTools ?? ["Read"]) grant(tool, "default");
  }
  for (const tool of options.allowTools ?? []) grant(tool, "user");
  const allowedTools = Object.keys(grantedBy).sort();
  return {
    agent: name,
    allowedTools,
    deniedTools: denied.sort(),
    grantedBy: Object.fromEntries(allowedTools.map((t) => [t, grantedBy[t] ?? []])),
    skills: skills.map((s) => ({ id: s.id, name: s.name, score: s.score })),
    generatedBy: `owl-agent-forge@${VERSION}`,
  };
}

/** Checks a tool policy for structural problems. */
export function validateToolPolicy(policy: ToolPolicy): string[] {
  const errors: string[] = [];
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(policy.agent))
    errors.push(`Agent name '${policy.agent}' is not kebab-case`);
  for (const tool of policy.allowedTools) {
    if (!/^[A-Za-z0-9_.:*()/ -]+$/.test(tool))
      errors.push(`Tool name '${tool}' contains invalid characters`);
    if (policy.deniedTools.includes(tool)) errors.push(`Tool '${tool}' is both allowed and denied`);
  }
  if (policy.allowedTools.length === 0) errors.push("The agent has no allowed tools");
  return errors;
}

/** Renders the AGENT.md document. */
export function renderAgent(
  task: string,
  name: string,
  skills: SelectedSkill[],
  policy: ToolPolicy,
  mode: "inline" | "reference" = "inline",
): string {
  const objective = oneLine(task, 600).replace(/([^.!?])$/, "$1.");
  const frontmatter = [
    "---",
    `name: ${name}`,
    `description: ${JSON.stringify(`Agent for this task: ${oneLine(task, 300).replace(/[.!?]+$/, "")}. Use when this task must be carried out end to end.`)}`,
    `skills: [${skills.map((s) => JSON.stringify(s.id)).join(", ")}]`,
    `tools: [${policy.allowedTools.map((t) => JSON.stringify(t)).join(", ")}]`,
    `generated-by: owl-agent-forge@${VERSION}`,
    "---",
  ];
  const skillNames = skills.map((s) => `\`${s.name}\``).join(", ");
  const out: string[] = [
    ...frontmatter,
    "",
    `# ${titleOf(name)}`,
    "",
    "## Role",
    "",
    `You are a specialized agent. Your single objective is: ${objective}`,
    "",
    "## Instructions",
    "",
    "1. Restate the objective and list the inputs you received before taking any action.",
    skills.length
      ? `2. Follow the skills in the Skills section, in the order listed: ${skillNames}.`
      : "2. No indexed skill matched this objective: plan the steps explicitly and state each one before running it.",
    "3. Use only the tools listed in the Tools section.",
    "4. When a required input is missing, stop and ask for it instead of assuming a value.",
    "5. Finish by producing the result described in the Output section.",
    "",
    "## Skills",
    "",
  ];
  if (!skills.length) {
    out.push("No indexed skill matched this objective.", "");
  }
  for (const skill of skills) {
    out.push(
      `### ${skill.name}`,
      "",
      `Source: \`${skill.id}\` (relevance ${skill.score.toFixed(2)})`,
      "",
    );
    out.push(skill.description, "");
    if (mode === "inline") {
      const body = stripFrontmatter(readFileSync(skill.path, "utf8"));
      if (body) out.push(demoteHeadings(body, 4), "");
    } else {
      out.push(`Load the full skill from \`${skill.path}\` before applying it.`, "");
    }
  }
  out.push("## Tools", "", "Allowed tools (also listed in `agent.tools.json`):", "");
  for (const tool of policy.allowedTools) {
    out.push(`- \`${tool}\`: requested by ${(policy.grantedBy[tool] ?? []).join(", ")}`);
  }
  if (policy.deniedTools.length) {
    out.push("", `Denied tools: ${policy.deniedTools.map((t) => `\`${t}\``).join(", ")}.`);
  }
  out.push(
    "",
    "## Guardrails",
    "",
    "- Never call a tool that is not in the allowed list, even when a skill mentions it.",
    "- Never invent data that is absent from the inputs; report the gap instead.",
    "- Never run destructive or irreversible operations without explicit confirmation from the user.",
    "- Keep secrets, tokens and personal data out of outputs and logs.",
    "",
    "## Output",
    "",
    "Return the deliverable requested by the objective, followed by a short list of the actions taken and any open questions.",
    "",
  );
  return out.join("\n");
}

/** Forges an agent definition for a task and validates it. Nothing is written to disk. */
export function forgeAgent(task: string, options: ForgeOptions = {}): ForgeResult {
  if (!task.trim()) throw new Error("The task description is empty");
  const name = options.name ?? deriveName(task);
  const hub = options.hub ?? new SkillHub();
  const skills = selectSkills(task, hub, options);
  const toolPolicy = buildToolPolicy(name, skills, options);
  const agentMarkdown = renderAgent(task, name, skills, toolPolicy, options.skillMode ?? "inline");
  const lint = lintText(agentMarkdown, { file: "AGENT.md", config: AGENT_LINT_CONFIG });
  const policyErrors = validateToolPolicy(toolPolicy);
  return {
    name,
    agentMarkdown,
    toolPolicy,
    skills,
    lint,
    policyErrors,
    valid: lint.errorCount === 0 && policyErrors.length === 0,
  };
}

/** Lints an existing agent file with the agent profile. */
export function lintAgent(markdown: string, file = "AGENT.md"): LintResult {
  return lintText(markdown, { file, config: AGENT_LINT_CONFIG });
}

/** Writes AGENT.md and agent.tools.json to a directory. Refuses to overwrite unless forced. */
export function writeAgent(
  result: ForgeResult,
  dir: string,
  force = false,
): { agentFile: string; toolsFile: string } {
  const target = resolve(dir);
  const agentFile = join(target, "AGENT.md");
  const toolsFile = join(target, "agent.tools.json");
  if (!force && (existsSync(agentFile) || existsSync(toolsFile))) {
    throw new Error(`${target} already contains an agent; pass force to overwrite`);
  }
  mkdirSync(target, { recursive: true });
  writeFileSync(agentFile, result.agentMarkdown);
  writeFileSync(toolsFile, `${JSON.stringify(result.toolPolicy, null, 2)}\n`);
  return { agentFile, toolsFile };
}
