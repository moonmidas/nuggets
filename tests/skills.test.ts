import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";
import {
  formatInlineSkillsForPrompt,
  formatSkillsCatalogForPrompt,
  loadGatewaySkills,
} from "../src/gateway/skills.js";

let tmpRoot = "";

afterEach(() => {
  if (tmpRoot) {
    rmSync(tmpRoot, { recursive: true, force: true });
    tmpRoot = "";
  }
});

describe("gateway skill loading", () => {
  it("loads project-local Pi skills from .pi/skills", () => {
    tmpRoot = mkdtempSync(join(tmpdir(), "nuggets-skills-"));
    const skillDir = join(tmpRoot, ".pi", "skills", "reviewer");
    mkdirSync(skillDir, { recursive: true });
    writeFileSync(
      join(skillDir, "SKILL.md"),
      [
        "---",
        "name: reviewer",
        "description: Review code for bugs and regressions.",
        "---",
        "",
        "# Reviewer",
        "",
        "Look for behavioral regressions first.",
      ].join("\n"),
      "utf-8",
    );

    const result = loadGatewaySkills({ cwd: tmpRoot });

    expect(result.warnings).toEqual([]);
    expect(result.skills).toEqual([
      expect.objectContaining({
        name: "reviewer",
        description: "Review code for bugs and regressions.",
      }),
    ]);
    expect(result.skills[0].instructions).toContain("behavioral regressions");
  });

  it("loads explicit skill paths and keeps hidden skills out of prompt catalogs", () => {
    tmpRoot = mkdtempSync(join(tmpdir(), "nuggets-skills-"));
    const externalSkill = join(tmpRoot, "debugger.md");
    writeFileSync(
      externalSkill,
      [
        "---",
        "name: debugger",
        "description: Debug flaky failures step by step.",
        "disable-model-invocation: true",
        "---",
        "",
        "# Debugger",
        "",
        "Reproduce before changing code.",
      ].join("\n"),
      "utf-8",
    );

    const result = loadGatewaySkills({
      cwd: tmpRoot,
      skillPaths: [externalSkill],
    });

    expect(result.warnings).toEqual([]);
    expect(result.skills).toHaveLength(1);
    expect(result.skills[0].disableModelInvocation).toBe(true);
    expect(
      formatSkillsCatalogForPrompt(
        result.skills,
        "Use your file tools to inspect the skill when relevant.",
      ),
    ).toBe("");
    expect(formatInlineSkillsForPrompt(result.skills)).toBe("");
  });

  it("warns on malformed skill files", () => {
    tmpRoot = mkdtempSync(join(tmpdir(), "nuggets-skills-"));
    const skillDir = join(tmpRoot, ".pi", "skills", "bad skill");
    mkdirSync(skillDir, { recursive: true });
    writeFileSync(
      join(skillDir, "SKILL.md"),
      [
        "---",
        "description: Missing a valid kebab-case name.",
        "---",
        "",
        "# Broken",
      ].join("\n"),
      "utf-8",
    );

    const result = loadGatewaySkills({ cwd: tmpRoot });

    expect(result.skills).toEqual([]);
    expect(result.warnings[0]).toContain("invalid name");
  });
});
