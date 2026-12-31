/** The only file that knows the Claude Agent SDK. Starts one agent, watches it, and returns its answer. */
import { spawn } from "node:child_process";
import { query, type Options, type SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { ANSWERS } from "./answers";
import { guard } from "./guard";
import type { Job, Outcome, StartSession } from "./session";
import { kill, plainEnv, type Account } from "./shell";
import { describe } from "./words";

export interface ClaudeOptions {
  account: Account;
  apiKey: string;
  /** Commands run in a sandbox that can write only in the task's folder and reach no network. */
  sandbox: boolean;
  /** Inside a container the sandbox may need its weaker form (docs/agency/RUNNING.md). */
  weakerSandbox?: boolean;
  /** For tests: a stand-in for Anthropic's address. */
  baseUrl?: string;
}

export function claudeSessions(options: ClaudeOptions): StartSession {
  return async (job: Job): Promise<Outcome> => {
    const { agent, rules } = job;
    const abort = new AbortController();
    const stop = () => abort.abort();
    if (job.signal.aborted) stop();
    job.signal.addEventListener("abort", stop, { once: true });
    const folder = agent.tools.length ? rules.folder : options.account.home;

    const settings: Options = {
      cwd: folder,
      model: agent.model,
      systemPrompt: agent.prompt,
      // Nothing is picked up from the folder or the machine: no settings, skills, servers or memory files.
      settingSources: [],
      settingsDelivery: "initialize",
      strictMcpConfig: true,
      mcpServers: {},
      persistSession: false,
      tools: agent.tools,
      // Write rules name the folder: a bare "Edit" would also let every sandboxed command write anywhere.
      allowedTools: agent.tools.flatMap((t) => (t === "Edit" || t === "Write" ? (t === "Edit" ? [`Edit(/${folder}/**)`] : []) : [t])),
      permissionMode: "dontAsk",
      maxTurns: job.turns,
      maxBudgetUsd: job.maxUsd,
      outputFormat: { type: "json_schema", schema: z.toJSONSchema(ANSWERS[job.kind], { target: "draft-7" }) as Record<string, unknown> },
      abortController: abort,
      env: {
        ...plainEnv(options.account),
        ANTHROPIC_API_KEY: options.apiKey,
        ...(options.baseUrl ? { ANTHROPIC_BASE_URL: options.baseUrl } : {}),
        // The key is for the agent's own process, not for the commands it runs. With a sandbox its own rule below does
        // this, and this setting must stay off: it swaps the sandbox for one that can write outside the folder.
        ...(options.sandbox ? {} : { CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: "1" }),
        CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
        ENABLE_TOOL_SEARCH: "false",
        BASH_MAX_OUTPUT_LENGTH: "12000",
      },
      ...(options.sandbox && agent.tools.includes("Bash")
        ? {
            sandbox: {
              enabled: true,
              failIfUnavailable: true,
              allowUnsandboxedCommands: false,
              autoAllowBashIfSandboxed: false,
              enableWeakerNestedSandbox: options.weakerSandbox,
              network: { allowedDomains: [] },
              credentials: { envVars: [{ name: "ANTHROPIC_API_KEY", mode: "deny" }] },
            },
          }
        : {}),
      hooks: {
        PreToolUse: [
          {
            // If this check itself breaks, the action doesn't happen.
            onFailure: "block",
            hooks: [
              async (event) => {
                if (event.hook_event_name !== "PreToolUse") return {};
                const input = (event.tool_input ?? {}) as Record<string, unknown>;
                const verdict = guard(event.tool_name, input, rules);
                job.onAction({ tool: event.tool_name, ...describe(event.tool_name, input, rules.folder), refused: verdict.allow ? undefined : verdict.why });
                if (verdict.allow) return {};
                return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: verdict.why } };
              },
            ],
          },
        ],
      },
      spawnClaudeCodeProcess({ command, args, cwd, env, signal }) {
        const child = spawn(command, args, {
          cwd,
          env: env as NodeJS.ProcessEnv,
          uid: options.account.uid,
          gid: options.account.gid,
          detached: true,
          stdio: ["pipe", "pipe", "inherit"],
        });
        signal.addEventListener("abort", () => kill(child), { once: true });
        // Pause and stop don't wait for a polite goodbye.
        job.signal.addEventListener("abort", () => kill(child), { once: true });
        return child;
      },
    };

    const counted = new Set<string>();
    let costUsd: number | undefined;
    try {
      for await (const message of query({ prompt: job.prompt, options: settings })) {
        count(message, counted, job);
        if (message.type !== "result") continue;
        costUsd = message.total_cost_usd;
        if (message.subtype === "success" && !message.is_error && message.structured_output !== undefined)
          return { ok: true, answer: message.structured_output, costUsd };
        return { ok: false, why: reasonFor(message), costUsd };
      }
      return { ok: false, why: "The agent ended without an answer.", costUsd };
    } catch (error) {
      return { ok: false, why: error instanceof Error ? error.message : String(error), costUsd };
    } finally {
      job.signal.removeEventListener("abort", stop);
      stop();
    }
  };
}

/** One answer from the model can arrive in several messages. It is counted once. */
function count(message: SDKMessage, counted: Set<string>, job: Job) {
  if (message.type !== "assistant" || counted.has(message.message.id)) return;
  counted.add(message.message.id);
  const u = message.message.usage;
  const hour = u.cache_creation?.ephemeral_1h_input_tokens ?? 0;
  job.onUsage(message.message.model, {
    input: u.input_tokens,
    cacheRead: u.cache_read_input_tokens ?? 0,
    cacheWrite: (u.cache_creation_input_tokens ?? 0) - hour,
    cacheWriteHour: hour,
    output: u.output_tokens,
  });
}

function reasonFor(message: Extract<SDKMessage, { type: "result" }>): string {
  switch (message.subtype) {
    case "error_max_turns":
      return "It took too many turns and was stopped.";
    case "error_max_budget_usd":
      return "It used up the money for one run and was stopped.";
    case "error_max_structured_output_retries":
      return "It didn't hand in a complete answer.";
    case "success":
      return message.result ? `Anthropic's service answered: ${message.result}` : "It didn't hand in an answer.";
    default:
      return "The session broke off.";
  }
}
