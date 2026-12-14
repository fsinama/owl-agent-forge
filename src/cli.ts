import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { SkillHub } from "owl-skill-hub";
import { formatText } from "owl-skill-lint";
import { type ForgeOptions, forgeAgent, lintAgent, VERSION, writeAgent } from "./forge.ts";
import { createForgeServer } from "./server.ts";

const HELP = `Usage: owl-agent-forge <command> [options]

Commands:
  create <task>     Generate AGENT.md and agent.tools.json for a task
  lint <file>       Validate an existing AGENT.md
  serve             Run the MCP server on stdio

Options for create:
  --name <name>         Agent name (default: derived from the task)
  --out <dir>           Output directory (default: ./agents/<name>)
  --hub-home <dir>      owl-skill-hub data directory (default: $OWL_SKILL_HUB_HOME or ~/.owl-skill-hub)
  --max-skills <n>      Maximum skills to include (default 3)
  --tag <tag>           Only use skills with this tag (repeatable)
  --allow <tool>        Allow an extra tool (repeatable)
  --deny <tool>         Deny a tool even if a skill requests it (repeatable)
  --reference           Reference skill files instead of embedding them
  --dry-run             Print the agent instead of writing files
  --force               Overwrite an existing agent directory
  --json                Print the full result as JSON

Exit codes: 0 valid, 1 validation errors, 2 usage error.
`;

export interface CliIO {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  cwd: string;
}

const defaultIO: CliIO = {
  stdout: (t) => process.stdout.write(t),
  stderr: (t) => process.stderr.write(t),
  cwd: process.cwd(),
};

export async function run(argv: string[], io: CliIO = defaultIO): Promise<number> {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        name: { type: "string" },
        out: { type: "string" },
        "hub-home": { type: "string" },
        "max-skills": { type: "string" },
        tag: { type: "string", multiple: true },
        allow: { type: "string", multiple: true },
        deny: { type: "string", multiple: true },
        reference: { type: "boolean", default: false },
        "dry-run": { type: "boolean", default: false },
        force: { type: "boolean", default: false },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
        version: { type: "boolean", short: "v", default: false },
      },
    });
  } catch (error) {
    io.stderr(`${(error as Error).message}\n`);
    return 2;
  }
  const { values, positionals } = parsed;
  const [command, ...rest] = positionals;
  if (values.version) {
    io.stdout(`${VERSION}\n`);
    return 0;
  }
  if (values.help || !command) {
    io.stdout(HELP);
    return values.help ? 0 : 2;
  }
  const hubHome = values["hub-home"] as string | undefined;

  try {
    if (command === "create") {
      const task = rest.join(" ").trim();
      if (!task) {
        io.stderr("create needs a task description\n");
        return 2;
      }
      const options: ForgeOptions = { hub: new SkillHub(hubHome) };
      if (values.name) options.name = String(values.name);
      if (values["max-skills"] !== undefined) {
        const n = Number(values["max-skills"]);
        if (!Number.isInteger(n) || n < 0) {
          io.stderr("--max-skills must be a non-negative integer\n");
          return 2;
        }
        options.maxSkills = n;
      }
      if (values.tag) options.tags = values.tag as string[];
      if (values.allow) options.allowTools = values.allow as string[];
      if (values.deny) options.denyTools = values.deny as string[];
      if (values.reference) options.skillMode = "reference";

      const result = forgeAgent(task, options);
      if (values.json) {
        io.stdout(`${JSON.stringify(result, null, 2)}\n`);
      } else if (values["dry-run"]) {
        io.stdout(result.agentMarkdown);
      }
      for (const e of result.policyErrors) io.stderr(`policy error: ${e}\n`);
      if (result.lint.diagnostics.length) io.stderr(formatText([result.lint]));
      if (!result.valid) {
        io.stderr(`Agent '${result.name}' failed validation; nothing was written.\n`);
        return 1;
      }
      if (!values["dry-run"] && !values.json) {
        const dir = values.out ? String(values.out) : join(io.cwd, "agents", result.name);
        const files = writeAgent(result, dir, values.force === true);
        io.stdout(
          `Created agent '${result.name}' with ${result.skills.length} skill${result.skills.length === 1 ? "" : "s"}` +
            ` (${result.skills.map((s) => s.name).join(", ") || "none"})\n` +
            `  ${files.agentFile}\n  ${files.toolsFile}\n` +
            `Allowed tools: ${result.toolPolicy.allowedTools.join(", ")}\n`,
        );
      }
      return 0;
    }
    if (command === "lint") {
      if (!rest[0]) {
        io.stderr("lint needs a file\n");
        return 2;
      }
      const result = lintAgent(readFileSync(rest[0], "utf8"), rest[0]);
      io.stdout(formatText([result]));
      return result.errorCount ? 1 : 0;
    }
    if (command === "serve") {
      await createForgeServer(hubHome).connectStdio();
      return 0;
    }
    io.stderr(`Unknown command '${command}'\n\n${HELP}`);
    return 2;
  } catch (error) {
    io.stderr(`${(error as Error).message}\n`);
    return 1;
  }
}
