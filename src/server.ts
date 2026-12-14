import { SkillHub } from "owl-skill-hub";
import { type ForgeOptions, forgeAgent, lintAgent, VERSION, writeAgent } from "./forge.ts";
import { McpServer, textResult } from "./mcp.ts";

function strings(value: unknown): string[] | undefined {
  return Array.isArray(value) ? value.map(String) : undefined;
}

function lintSummary(result: ReturnType<typeof lintAgent>): string {
  if (!result.diagnostics.length) return "Validation: passed with no findings.";
  const lines = result.diagnostics.map(
    (d) => `- ${d.severity} ${d.line}:${d.column} ${d.message} [${d.ruleId}]`,
  );
  return `Validation: ${result.errorCount} errors, ${result.warningCount} warnings\n${lines.join("\n")}`;
}

/** MCP server exposing agent generation and validation. */
export function createForgeServer(hubHome?: string): McpServer {
  const hub = () => new SkillHub(hubHome);
  return new McpServer(
    { name: "owl-agent-forge", version: VERSION },
    [
      {
        name: "forge_agent",
        title: "Forge agent",
        description:
          "Build an AGENT.md and a tool allow-list for a task from the best matching indexed skills, validated with owl-skill-lint. Writes files only when out_dir is given.",
        inputSchema: {
          type: "object",
          properties: {
            task: { type: "string", description: "What the agent must accomplish" },
            name: { type: "string", description: "Kebab-case agent name" },
            max_skills: { type: "integer", description: "Maximum skills to include (default 3)" },
            tags: { type: "array", items: { type: "string" } },
            allow_tools: { type: "array", items: { type: "string" } },
            deny_tools: { type: "array", items: { type: "string" } },
            skill_mode: { type: "string", enum: ["inline", "reference"] },
            out_dir: {
              type: "string",
              description: "Directory to write AGENT.md and agent.tools.json",
            },
            force: { type: "boolean", description: "Overwrite existing files in out_dir" },
          },
          required: ["task"],
        },
        handler(args) {
          const options: ForgeOptions = { hub: hub() };
          if (typeof args.name === "string") options.name = args.name;
          if (typeof args.max_skills === "number") options.maxSkills = args.max_skills;
          const tags = strings(args.tags);
          if (tags) options.tags = tags;
          const allow = strings(args.allow_tools);
          if (allow) options.allowTools = allow;
          const deny = strings(args.deny_tools);
          if (deny) options.denyTools = deny;
          if (args.skill_mode === "inline" || args.skill_mode === "reference")
            options.skillMode = args.skill_mode;
          const result = forgeAgent(String(args.task), options);
          let written = "";
          if (typeof args.out_dir === "string" && result.valid) {
            const files = writeAgent(result, args.out_dir, args.force === true);
            written = `\nWritten: ${files.agentFile}, ${files.toolsFile}`;
          }
          const header = [
            `Agent: ${result.name} (${result.valid ? "valid" : "invalid"})`,
            `Skills: ${result.skills.map((s) => s.id).join(", ") || "none"}`,
            `Allowed tools: ${result.toolPolicy.allowedTools.join(", ")}`,
            ...result.policyErrors.map((e) => `Policy error: ${e}`),
            lintSummary(result.lint),
          ].join("\n");
          return {
            ...textResult(`${header}${written}\n\n${result.agentMarkdown}`, {
              name: result.name,
              valid: result.valid,
              agentMarkdown: result.agentMarkdown,
              toolPolicy: result.toolPolicy,
              lint: result.lint,
              policyErrors: result.policyErrors,
            }),
            isError: !result.valid,
          };
        },
      },
      {
        name: "lint_agent",
        title: "Lint agent",
        description: "Validate an AGENT.md document with the owl-skill-lint agent profile.",
        inputSchema: {
          type: "object",
          properties: { content: { type: "string", description: "AGENT.md content" } },
          required: ["content"],
        },
        handler(args) {
          const result = lintAgent(String(args.content));
          return textResult(lintSummary(result), { ...result });
        },
      },
    ],
    "Call forge_agent with a task description to generate a validated agent definition.",
  );
}
