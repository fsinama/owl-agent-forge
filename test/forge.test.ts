import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  buildToolPolicy,
  demoteHeadings,
  deriveName,
  forgeAgent,
  lintAgent,
  validateToolPolicy,
  writeAgent,
} from "../src/forge.ts";
import { fixtureHub, tempDir } from "./helpers.ts";

describe("forgeAgent", () => {
  it("selects matching skills, merges their tools and passes validation", () => {
    const result = forgeAgent("Generate release notes from the git commits since the last tag", {
      hub: fixtureHub(),
    });
    assert.equal(result.valid, true, JSON.stringify(result.lint.diagnostics));
    assert.equal(result.name, "generate-release-notes-git-agent");
    assert.equal(result.skills[0]?.name, "git-changelog");
    assert.deepEqual(result.toolPolicy.allowedTools, ["Bash", "Read"]);
    assert.deepEqual(result.toolPolicy.grantedBy.Bash, ["git-changelog"]);
    assert.equal(result.lint.errorCount, 0);
    assert.match(result.agentMarkdown, /^---\nname: generate-release-notes-git-agent\n/);
    assert.match(result.agentMarkdown, /\n## Role\n[\s\S]*\n## Instructions\n[\s\S]*\n## Skills\n/);
    assert.match(result.agentMarkdown, /\n#### Instructions\n\nRun git log between/);
    assert.match(result.agentMarkdown, /\n## Tools\n[\s\S]*\n## Guardrails\n[\s\S]*\n## Output\n/);
  });

  it("applies deny and allow lists, tags and reference mode", () => {
    const result = forgeAgent("audit security of a database migration and docker compose", {
      hub: fixtureHub(),
      tags: ["security"],
      denyTools: ["Bash"],
      allowTools: ["Grep"],
      skillMode: "reference",
      name: "security-auditor",
    });
    assert.equal(result.valid, true);
    assert.deepEqual(result.skills.map((s) => s.name).sort(), [
      "docker-compose-audit",
      "sql-review",
    ]);
    assert.deepEqual(result.toolPolicy.allowedTools, ["Grep", "Read"]);
    assert.deepEqual(result.toolPolicy.grantedBy.Read, ["default"]);
    assert.deepEqual(result.toolPolicy.deniedTools, ["Bash"]);
    assert.match(result.agentMarkdown, /Load the full skill from `/);
    assert.match(result.agentMarkdown, /Denied tools: `Bash`\./);
  });

  it("still produces a valid agent when no skill matches", () => {
    const result = forgeAgent("translate poetry into klingon", { hub: fixtureHub() });
    assert.equal(result.skills.length, 0);
    assert.equal(result.valid, true);
    assert.deepEqual(result.toolPolicy.allowedTools, ["Read"]);
    assert.match(result.agentMarkdown, /No indexed skill matched/);
  });

  it("reports invalid names and empty tool lists", () => {
    const result = forgeAgent("make a pdf report", {
      hub: fixtureHub(),
      name: "Bad Name",
      denyTools: ["Read", "Write", "Bash"],
    });
    assert.equal(result.valid, false);
    assert.ok(result.policyErrors.some((e) => /kebab-case/.test(e)));
    assert.ok(result.policyErrors.some((e) => /no allowed tools/.test(e)));
    assert.ok(result.lint.errorCount > 0);
    assert.throws(() => forgeAgent("   ", { hub: fixtureHub() }), /empty/);
  });

  it("writes files and refuses to overwrite without force", () => {
    const result = forgeAgent("csv to pdf report", { hub: fixtureHub() });
    const dir = tempDir();
    const files = writeAgent(result, dir);
    assert.ok(existsSync(files.agentFile));
    const policy = JSON.parse(readFileSync(join(dir, "agent.tools.json"), "utf8"));
    assert.deepEqual(policy.allowedTools, ["Bash", "Read", "Write"]);
    assert.throws(() => writeAgent(result, dir), /already contains an agent/);
    assert.doesNotThrow(() => writeAgent(result, dir, true));
  });
});

describe("helpers", () => {
  it("derives names from tasks", () => {
    assert.equal(
      deriveName("Build an agent that audits Docker Compose files"),
      "audits-docker-compose-files-agent",
    );
    assert.equal(deriveName("!!!"), "task-agent");
  });

  it("demotes headings outside code fences", () => {
    const body = "## A\ntext\n### B\n```\n## code\n```\n";
    assert.equal(demoteHeadings(body, 4), "#### A\ntext\n##### B\n```\n## code\n```\n");
    assert.equal(demoteHeadings("no headings", 4), "no headings");
  });

  it("validates tool policies", () => {
    const policy = buildToolPolicy("ok-agent", [], { allowTools: ["Bad;Tool"] });
    assert.ok(validateToolPolicy(policy).some((e) => /invalid characters/.test(e)));
    assert.ok(
      validateToolPolicy({ ...policy, allowedTools: ["X"], deniedTools: ["X"] }).some((e) =>
        /both allowed and denied/.test(e),
      ),
    );
  });

  it("lints existing agent files with the agent profile", () => {
    const result = lintAgent(
      "---\nname: x\ndescription: Agent used for triage of invoices.\n---\n## Role\nTriage.\n",
    );
    assert.ok(result.diagnostics.some((d) => /Missing required section 'Tools'/.test(d.message)));
  });
});
