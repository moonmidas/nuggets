import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

export interface GatewaySkill {
  name: string;
  description: string;
  filePath: string;
  baseDir: string;
  instructions: string;
  disableModelInvocation: boolean;
}

export interface LoadGatewaySkillsOptions {
  cwd?: string;
  skillPaths?: string[];
}

export interface LoadGatewaySkillsResult {
  skills: GatewaySkill[];
  warnings: string[];
}

const PROJECT_SKILLS_DIR = ".pi/skills";
const SKILL_FILE_NAME = "SKILL.md";

export function loadGatewaySkills(
  options: LoadGatewaySkillsOptions = {},
): LoadGatewaySkillsResult {
  const cwd = options.cwd ? resolve(options.cwd) : process.cwd();
  const warnings: string[] = [];
  const byName = new Map<string, GatewaySkill>();
  const byRealPath = new Set<string>();
  const projectSkillsDir = resolve(cwd, PROJECT_SKILLS_DIR);

  const addSkill = (skill: GatewaySkill) => {
    let realPath = skill.filePath;
    try {
      realPath = realpathSync(skill.filePath);
    } catch {
      // Fall back to the original path when the real path cannot be resolved.
    }

    if (byRealPath.has(realPath)) {
      return;
    }

    const existing = byName.get(skill.name);
    if (existing) {
      warnings.push(
        `Skill name collision for "${skill.name}" between ${existing.filePath} and ${skill.filePath}; keeping ${existing.filePath}.`,
      );
      return;
    }

    byRealPath.add(realPath);
    byName.set(skill.name, skill);
  };

  for (const rawPath of options.skillPaths ?? []) {
    const resolvedPath = resolveSkillPath(rawPath, cwd);
    if (!existsSync(resolvedPath)) {
      warnings.push(`Skill path does not exist: ${resolvedPath}`);
      continue;
    }

    loadPath(resolvedPath, warnings).forEach(addSkill);
  }

  if (existsSync(projectSkillsDir)) {
    loadSkillsFromDir(projectSkillsDir, warnings).forEach(addSkill);
  }

  return {
    skills: [...byName.values()].sort((a, b) => a.name.localeCompare(b.name)),
    warnings,
  };
}

export function formatSkillsCatalogForPrompt(
  skills: GatewaySkill[],
  loadInstruction: string,
): string {
  const visibleSkills = skills.filter((skill) => !skill.disableModelInvocation);
  if (visibleSkills.length === 0) {
    return "";
  }

  const lines = [
    "",
    "",
    "The following project skills provide specialized instructions for specific tasks.",
    loadInstruction,
    "When a skill file references a relative path, resolve it against the skill directory.",
    "",
    "<available_skills>",
  ];

  for (const skill of visibleSkills) {
    lines.push("  <skill>");
    lines.push(`    <name>${escapeXml(skill.name)}</name>`);
    lines.push(`    <description>${escapeXml(skill.description)}</description>`);
    lines.push(`    <location>${escapeXml(skill.filePath)}</location>`);
    lines.push("  </skill>");
  }

  lines.push("</available_skills>");
  return lines.join("\n");
}

export function formatInlineSkillsForPrompt(skills: GatewaySkill[]): string {
  const visibleSkills = skills.filter((skill) => !skill.disableModelInvocation);
  if (visibleSkills.length === 0) {
    return "";
  }

  const lines = [
    "",
    "",
    "Project skills loaded for this repo:",
  ];

  for (const skill of visibleSkills) {
    lines.push("");
    lines.push(`## Skill: ${skill.name}`);
    lines.push(`Description: ${skill.description}`);
    lines.push(`Path: ${skill.filePath}`);
    lines.push("");
    lines.push(skill.instructions.trim());
  }

  return lines.join("\n");
}

function loadPath(fileOrDirPath: string, warnings: string[]): GatewaySkill[] {
  const stats = statSync(fileOrDirPath);
  if (stats.isDirectory()) {
    return loadSkillsFromDir(fileOrDirPath, warnings);
  }
  if (stats.isFile() && fileOrDirPath.endsWith(".md")) {
    const skill = loadSkillFromFile(fileOrDirPath, warnings);
    return skill ? [skill] : [];
  }

  warnings.push(`Skill path is not a markdown file or directory: ${fileOrDirPath}`);
  return [];
}

function loadSkillsFromDir(dir: string, warnings: string[]): GatewaySkill[] {
  if (!existsSync(dir)) {
    return [];
  }

  const skillFile = join(dir, SKILL_FILE_NAME);
  if (existsSync(skillFile)) {
    const skill = loadSkillFromFile(skillFile, warnings);
    return skill ? [skill] : [];
  }

  const skills: GatewaySkill[] = [];
  const entries = readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.startsWith(".") || entry.name === "node_modules") {
      continue;
    }

    const fullPath = join(dir, entry.name);
    const isDirectory = entry.isDirectory() || (entry.isSymbolicLink() && safeStatIsDirectory(fullPath));
    const isFile = entry.isFile() || (entry.isSymbolicLink() && safeStatIsFile(fullPath));

    if (isDirectory) {
      skills.push(...loadSkillsFromDir(fullPath, warnings));
      continue;
    }

    if (!isFile || !entry.name.endsWith(".md")) {
      continue;
    }

    const skill = loadSkillFromFile(fullPath, warnings);
    if (skill) {
      skills.push(skill);
    }
  }

  return skills;
}

function loadSkillFromFile(filePath: string, warnings: string[]): GatewaySkill | null {
  try {
    const raw = readFileSync(filePath, "utf-8");
    const { frontmatter, body } = parseFrontmatter(raw);
    const baseDir = dirname(filePath);
    const fallbackName = basename(baseDir);
    const name = String(frontmatter.name || fallbackName).trim();
    const description = String(frontmatter.description || "").trim();

    if (!description) {
      warnings.push(`Skipping skill without description frontmatter: ${filePath}`);
      return null;
    }

    if (!/^[a-z0-9-]+$/.test(name)) {
      warnings.push(`Skipping skill with invalid name "${name}": ${filePath}`);
      return null;
    }

    return {
      name,
      description,
      filePath,
      baseDir,
      instructions: body.trim(),
      disableModelInvocation: frontmatter["disable-model-invocation"] === true,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    warnings.push(`Failed to load skill ${filePath}: ${message}`);
    return null;
  }
}

function parseFrontmatter(raw: string): {
  frontmatter: Record<string, string | boolean>;
  body: string;
} {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) {
    return { frontmatter: {}, body: raw };
  }

  const frontmatter: Record<string, string | boolean> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }

    const separator = trimmed.indexOf(":");
    if (separator === -1) {
      continue;
    }

    const key = trimmed.slice(0, separator).trim();
    const rawValue = trimmed.slice(separator + 1).trim();
    frontmatter[key] = parseFrontmatterValue(rawValue);
  }

  return {
    frontmatter,
    body: match[2],
  };
}

function parseFrontmatterValue(value: string): string | boolean {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }

  if (value === "true") return true;
  if (value === "false") return false;
  return value;
}

function resolveSkillPath(input: string, cwd: string): string {
  const trimmed = input.trim();
  if (!trimmed) {
    return cwd;
  }

  if (trimmed === "~") {
    return homedir();
  }
  if (trimmed.startsWith("~/")) {
    return join(homedir(), trimmed.slice(2));
  }

  return isAbsolute(trimmed) ? trimmed : resolve(cwd, trimmed);
}

function safeStatIsDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function safeStatIsFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}
