/** Who works here. One file for each agent in .claude/agents, read from the runner's own copy of this repository. */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEPARTMENTS } from "../config/departments";
import { MODELS, type ModelName } from "../config/models";

/** The main folder of the runner's own copy. Agents work in other copies, so they can't rewrite themselves. */
export const HOME = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const TRY_SCRIPT = join(HOME, "agency/skills/browser-proof/try.mjs");

export interface Agent {
  id: string;
  name: string;
  role: string;
  departmentId: string | null;
  tools: string[];
  model: string;
  skills: string[];
  /** Everything it is told before its task. The same every time, so most of it is read from the cache. */
  prompt: string;
}

const list = (value = "") => value.replace(/^\[|\]$/g, "").split(",").map((v) => v.trim()).filter(Boolean);

export function readFrontMatter(file: string): { fields: Record<string, string>; body: string } {
  const [, head, body] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(file.replace(/\r\n/g, "\n")) ?? [];
  if (head === undefined || body === undefined) throw new Error("An agent or skill file starts with --- fields ---");
  const fields: Record<string, string> = {};
  for (const line of head.split("\n")) {
    const at = line.indexOf(":");
    if (at > 0) fields[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  return { fields, body: body.trim() };
}

function readSkill(home: string, name: string): string {
  if (!/^[\w-]+$/.test(name)) throw new Error(`${name} is not a skill name`);
  for (const folder of ["agency/skills", ".claude/skills"]) {
    try {
      return readFrontMatter(readFileSync(join(home, folder, name, "SKILL.md"), "utf8")).body.replaceAll("node TRY ", `node ${TRY_SCRIPT} `);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  throw new Error(`There is no skill called ${name}`);
}

export function readRoster(home = HOME): Agent[] {
  const folder = join(home, ".claude/agents");
  const rules = readFileSync(join(home, "CLAUDE.md"), "utf8").trim();
  return readdirSync(folder)
    .filter((f) => f.endsWith(".md"))
    .sort()
    .map((file) => {
      const { fields, body } = readFrontMatter(readFileSync(join(folder, file), "utf8"));
      const { name, title, description, department, model } = fields;
      if (!name || !title || !description) throw new Error(`${file} needs a name, a title and a description`);
      if (!model || !(model in MODELS)) throw new Error(`${file} needs a model: ${Object.keys(MODELS).join(", ")}`);
      if (department && !DEPARTMENTS.some((d) => d.id === department)) throw new Error(`${file} names a department that doesn't exist`);
      const tools = list(fields.tools);
      const skills = list(fields.skills);
      return {
        id: name,
        name: title,
        role: description,
        departmentId: department ?? null,
        tools,
        model: MODELS[model as ModelName],
        skills,
        prompt: [
          body,
          // The Coordinator only judges, so it doesn't need to know how to run things.
          ...(tools.length ? [`# About this repository\n\n${rules}`] : []),
          ...skills.map((s) => `# Skill: ${s}\n\n${readSkill(home, s)}`),
        ].join("\n\n"),
      };
    });
}
