/** What the agents may use. The owner approved these on 31 December 2026 (docs/agency/PLAN.md). */
export interface Limits {
  dailyUsd: number;
  monthlyUsd: number;
  taskUsd: number;
  runUsd: number;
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
}

export const LIMITS: Limits = {
  dailyUsd: 5,
  monthlyUsd: 100,
  taskUsd: 4,
  runUsd: 1.5,
  agents: 2,
  turns: 60,
  attempts: 3,
  silentMinutes: 30,
  waitingForOwner: 5,
  quietHours: 6,
};
