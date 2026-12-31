/** What the loop needs from a session with an agent. claude.ts is the real one; tests bring their own. */
import type { Usage } from "../config/models";
import type { Kind } from "./answers";
import type { Rules } from "./guard";
import type { Agent } from "./roster";

export interface Job {
  kind: Kind;
  agent: Agent;
  prompt: string;
  rules: Rules;
  maxUsd: number;
  turns: number;
  signal: AbortSignal;
  /** Something was done or refused. Also a sign of life. */
  onAction(action: { tool: string; text: string; detail: string; refused?: string }): void;
  /** One answer from the model, as it arrives. */
  onUsage(model: string, usage: Usage): void;
}

export type Outcome =
  | { ok: true; answer: unknown; costUsd?: number }
  | { ok: false; why: string; costUsd?: number };

export type StartSession = (job: Job) => Promise<Outcome>;
