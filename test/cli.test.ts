import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { run } from "../src/cli.ts";
import { fixtureHub, root, tempDir } from "./helpers.ts";

async function cli(argv: string[], cwd = tempDir()) {
  let stdout = "";
  let stderr = "";
  const code = await run(argv, {
    stdout: (t) => {
      stdout += t;
    },
    stderr: (t) => {
      stderr += t;
    },
    cwd,
  });
  return { code, stdout, stderr, cwd };
}

describe("cli", () => {
  it("creates an agent directory from a task", async () => {
    const hub = fixtureHub();
    const r = await cli(["create", "review", "a", "database", "migration", "--hub-home", hub.home]);
    assert.equal(r.code, 0, r.stderr);
    assert.match(
      r.stdout,
      /Created agent 'review-database-migration-agent' with 1 skill \(sql-review\)/,
    );
    assert.ok(existsSync(join(r.cwd, "agents", "review-database-migration-agent", "AGENT.md")));
    const again = await cli(
      ["create", "review a database migration", "--hub-home", hub.home],
      r.cwd,
    );
    assert.equal(again.code, 1);
    assert.match(again.stderr, /already contains an agent/);
  });

  it("supports dry runs, JSON output and explicit output directories", async () => {
    const hub = fixtureHub();
    const dry = await cli(["create", "pdf report", "--dry-run", "--hub-home", hub.home]);
    assert.match(dry.stdout, /^---\nname: pdf-report-agent/);
    const json = JSON.parse(
      (await cli(["create", "pdf report", "--json", "--hub-home", hub.home])).stdout,
    );
    assert.equal(json.valid, true);
    const out = join(tempDir(), "custom");
    const written = await cli([
      "create",
      "pdf report",
      "--out",
      out,
      "--max-skills",
      "1",
      "--hub-home",
      hub.home,
    ]);
    assert.equal(written.code, 0, written.stderr);
    assert.ok(existsSync(join(out, "agent.tools.json")));
  });

  it("fails validation with exit code 1 and writes nothing", async () => {
    const hub = fixtureHub();
    const r = await cli(["create", "pdf report", "--name", "Bad Name", "--hub-home", hub.home]);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /failed validation; nothing was written/);
    assert.equal(existsSync(join(r.cwd, "agents")), false);
  });

  it("lints agent files", async () => {
    const dir = tempDir();
    const file = join(dir, "AGENT.md");
    writeFileSync(
      file,
      "---\nname: x\ndescription: Agent used for invoice triage tasks.\n---\n## Role\nTriage.\n",
    );
    const r = await cli(["lint", file]);
    assert.equal(r.code, 1);
    assert.match(r.stdout, /Missing required section 'Guardrails'/);
  });

  it("rejects bad usage", async () => {
    assert.equal((await cli([])).code, 2);
    assert.equal((await cli(["create"])).code, 2);
    assert.equal((await cli(["create", "x", "--max-skills", "-2"])).code, 2);
    assert.equal((await cli(["lint"])).code, 2);
    assert.equal((await cli(["nope"])).code, 2);
    assert.equal((await cli(["--version"])).stdout, "0.1.0\n");
  });
});

describe("MCP server", () => {
  it("forges and lints agents through the official SDK client", async () => {
    const hub = fixtureHub();
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [join(root, "src", "bin.ts"), "serve", "--hub-home", hub.home],
      stderr: "pipe",
    });
    const client = new Client({ name: "owl-test", version: "1.0.0" });
    await client.connect(transport);
    try {
      const { tools } = await client.listTools();
      assert.deepEqual(
        tools.map((t) => t.name),
        ["forge_agent", "lint_agent"],
      );
      const out = join(tempDir(), "agent");
      const forged = await client.callTool({
        name: "forge_agent",
        arguments: { task: "summarize commits between two tags", out_dir: out },
      });
      assert.equal(forged.isError, false);
      const structured = forged.structuredContent as { valid: boolean; name: string };
      assert.equal(structured.valid, true);
      assert.ok(existsSync(join(out, "AGENT.md")));
      const linted = await client.callTool({
        name: "lint_agent",
        arguments: { content: "# nothing\n" },
      });
      const text = (linted.content as Array<{ text: string }>)[0]?.text ?? "";
      assert.match(text, /Missing YAML frontmatter/);
    } finally {
      await client.close();
    }
  });
});
