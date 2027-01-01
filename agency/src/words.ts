/** Says in plain words what an agent is doing, from the tool it used. No AI, so no tokens. */
import { relative, isAbsolute } from "node:path";

const last = (value: unknown, folder: string) => {
  const path = String(value ?? "");
  return isAbsolute(path) ? relative(folder, path) || "the folder" : path;
};

export function describe(tool: string, input: Record<string, unknown>, folder: string): { text: string; detail: string } {
  const file = last(input.file_path ?? input.path, folder);
  switch (tool) {
    case "Read":
      return { text: /^\.proof\/.+\.png$/.test(file) ? "Looking at a picture it took" : `Reading ${file}`, detail: file };
    case "Grep":
    case "Glob":
      return { text: "Searching the code", detail: `${String(input.pattern ?? "")}${file ? ` in ${file}` : ""}` };
    case "Write":
    case "Edit":
      return { text: file.startsWith(".proof/") ? "Writing a browser check" : `Changing ${file}`, detail: file };
    case "Bash": {
      const command = String(input.command ?? "");
      const text = /try\.mjs|playwright/.test(command)
        ? "Trying it in a real browser"
        : /vitest|npm (run )?test/.test(command)
          ? "Running tests"
          : /\b(tsc|eslint|typecheck|lint)\b/.test(command)
            ? "Checking the code"
            : "Looking through the code";
      return { text, detail: command };
    }
    case "StructuredOutput":
      return { text: "Handing in its answer", detail: "" };
    default:
      return { text: `Using ${tool}`, detail: "" };
  }
}
