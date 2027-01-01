/** What the agents may use. The owner approved these on 31 December 2026 (docs/agency/PLAN.md). */
export interface Limits {
  dailyUsd: number;
  monthlyUsd: number;
  taskUsd: number;
  runUsd: number;
  /** What one agent may spend in a day, so one that goes wrong can't use up everyone's. */
  agentUsd: number;
  /** Agents working at the same time. */
  agents: number;
  /** A run ends after this many turns. */
  turns: number;
  attempts: number;
  /** No news from a task for this long means it is stuck. */
  silentMinutes: number;
  /** Finished work waiting for the owner. At this many, nothing new is started. */
  waitingForOwner: number;
  /** After a search that found nothing, the next one waits this long. */
  quietHours: number;
  /** How often the live site and the checks on main are looked at. */
  watchMinutes: number;
  /** A change should be on the live site this long after it was merged. */
  deployMinutes: number;
}

export const LIMITS: Limits = {
  dailyUsd: 5,
  monthlyUsd: 100,
  taskUsd: 4,
  runUsd: 1.5,
  agentUsd: 3,
  agents: 2,
  turns: 60,
  attempts: 3,
  silentMinutes: 30,
  waitingForOwner: 5,
  quietHours: 6,
  watchMinutes: 60,
  deployMinutes: 15,
};
