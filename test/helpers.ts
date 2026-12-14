import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SkillHub } from "owl-skill-hub";

export const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export const skillsFixture = join(root, "test", "fixtures", "skills");

export function tempDir(prefix = "owl-forge-"): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

/** A skill hub indexed from the fixture skills. */
export function fixtureHub(): SkillHub {
  const hub = new SkillHub(tempDir("owl-forge-hub-"));
  hub.addSource(skillsFixture, { name: "fx" });
  hub.reindex();
  return hub;
}
