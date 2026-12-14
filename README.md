<p align="center"><img src="docs/banner.svg" alt="owl-agent-forge" width="100%"></p>

# owl-agent-forge

[![CI](https://github.com/fsinama/owl-agent-forge/actions/workflows/ci.yml/badge.svg)](https://github.com/fsinama/owl-agent-forge/actions/workflows/ci.yml)

Meta-agent that turns a task description into a complete `AGENT.md` and a tool allow-list, built from the best matching skills in owl-skill-hub and validated with owl-skill-lint.

## Problem

Hand-writing agent definitions means hunting for the right skills, copying them in, guessing which tools to grant and hoping the file is well formed. owl-agent-forge does this deterministically, with least-privilege tools and a lint gate before anything is written.

## Quick start

```bash
npm install -g github:fsinama/owl-skill-hub github:fsinama/owl-agent-forge
owl-skill-hub source add https://github.com/anthropics/skills.git
owl-agent-forge create "Fill in a PDF form from a JSON payload"
```

## Example

Input:

```bash
owl-agent-forge create "Generate release notes from the git commits since the last tag"
```

Output:

```text
Created agent 'generate-release-notes-git-agent' with 1 skill (git-changelog)
  ./agents/generate-release-notes-git-agent/AGENT.md
  ./agents/generate-release-notes-git-agent/agent.tools.json
Allowed tools: Bash, Read
```

`AGENT.md` (abridged):

```markdown
---
name: generate-release-notes-git-agent
description: "Agent for this task: Generate release notes from the git commits since the last tag. Use when this task must be carried out end to end."
skills: ["team/git-changelog/SKILL.md"]
tools: ["Bash", "Read"]
generated-by: owl-agent-forge@0.1.0
---

# Generate release notes git agent

## Role
## Instructions
## Skills
### git-changelog
#### Instructions
## Tools
## Guardrails
## Output
```

`agent.tools.json`:

```json
{
  "agent": "generate-release-notes-git-agent",
  "allowedTools": ["Bash", "Read"],
  "deniedTools": [],
  "grantedBy": { "Bash": ["git-changelog"], "Read": ["git-changelog"] },
  "skills": [{ "id": "team/git-changelog/SKILL.md", "name": "git-changelog", "score": 10.6589 }],
  "generatedBy": "owl-agent-forge@0.1.0"
}
```

## Architecture and configuration

```text
task --> owl-skill-hub (BM25 search) --> skill selection --> tool policy --> AGENT.md
                                                                       \--> owl-skill-lint (agent profile) --> write or reject
```

```text
src/
  forge.ts    skill selection, tool policy, AGENT.md rendering, validation, writing
  server.ts   MCP tools: forge_agent, lint_agent
  mcp.ts      dependency-free MCP stdio server
  cli.ts      command line interface
```

- **Skill selection**: up to `--max-skills` (default 3) results whose score is at least 35 percent of the best one, optionally restricted with `--tag`.
- **Tool policy**: the union of `allowed-tools` declared by the selected skills, plus `--allow`, minus `--deny`. When no skill declares tools the agent gets `Read` only.
- **Validation**: the owl-skill-lint `agent` profile (frontmatter, Role, Instructions, Tools and Guardrails sections, ambiguity, placeholders, token budget) plus tool policy checks. Invalid agents are never written and the command exits with code 1.
- **Skill embedding**: skill bodies are embedded with headings shifted under the skill heading; `--reference` links to the skill files instead.

### Commands

| Command | Description |
| --- | --- |
| `create <task> [--name] [--out] [--hub-home] [--max-skills] [--tag] [--allow] [--deny] [--reference] [--dry-run] [--force] [--json]` | Generate an agent |
| `lint <AGENT.md>` | Validate an existing agent file |
| `serve [--hub-home]` | MCP server on stdio with `forge_agent` and `lint_agent` |

### MCP server

```json
{
  "mcpServers": {
    "agent-forge": { "command": "owl-agent-forge", "args": ["serve"] }
  }
}
```

### Library

```ts
import { SkillHub } from "owl-skill-hub";
import { forgeAgent, writeAgent } from "owl-agent-forge";

const result = forgeAgent("Audit our docker-compose files", { hub: new SkillHub(), denyTools: ["Bash"] });
if (result.valid) writeAgent(result, "./agents/compose-auditor");
```

### Development

```bash
npm install
npm run lint
npm test
```

## License

MIT, see [LICENSE](LICENSE).
