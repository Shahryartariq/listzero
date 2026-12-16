/** 0 = none, 1 = highest. */
export type Priority = 0 | 1 | 2 | 3;

/** How a priority is named wherever it is shown. 0 is no priority. */
export const PRIORITY_LABEL: Record<Priority, string> = { 0: "None", 1: "High", 2: "Medium", 3: "Low" };

export type Repeat = "daily" | "weekdays" | "weekly" | "monthly" | "yearly";

export type ThemeChoice = "system" | "light" | "dark";

export const LIST_COLORS = ["slate", "brick", "ochre", "moss", "teal", "blue", "plum"] as const;
export type ListColor = (typeof LIST_COLORS)[number];

export const COLOR_NAME: Record<ListColor, string> = {
  slate: "Slate",
  brick: "Brick",
  ochre: "Ochre",
  moss: "Moss",
  teal: "Teal",
  blue: "Blue",
  plum: "Plum",
};

export interface Step {
  id: string;
  title: string;
  done: boolean;
}

export interface Task {
  id: string;
  title: string;
  notes: string;
  /** null: no list. A task with no list and no day is in the Inbox. */
  listId: string | null;
  /** Local calendar day, YYYY-MM-DD. */
  due: string | null;
  /** Local time, HH:MM (24h). Only meaningful with a due day. */
  time: string | null;
  priority: Priority;
  /** Estimated minutes. */
  estimate: number | null;
  steps: Step[];
  repeat: Repeat | null;
  /**
   * Monthly and yearly repeats: the day of the month the task repeats on (1–31), kept from the day it
   * was first due. Without it a task on the 31st would come back on the 28th after February and stay
   * there. Set when a repeating task is first finished; cleared when its day or repeat changes.
   */
  repeatDay?: number;
  /**
   * No longer set or shown: a task's own colour clashed with list colours and priority (Nov 2026).
   * Kept so older backups and synced copies load and save unchanged.
   */
  color: ListColor | null;
  /** In progress: sits in the "Doing" column of the board. */
  doing: boolean;
  createdAt: number;
  completedAt: number | null;
  /**
   * Where the task sits in "My order", set by dragging it. Lower comes first. Tasks never moved
   * have none and sit by when they were added (display.ts `rank`).
   */
  order?: number;
  /** Shared lists only: who pressed Start ("Abdullah is on it"). Set by the server, never by a device. */
  doingBy?: string;
  /** Shared lists only: who ticked it off. Set by the server. */
  doneBy?: string;
}

export interface TaskList {
  id: string;
  name: string;
  color: ListColor;
  createdAt: number;
}

export const PALETTES = ["chalk", "sage", "sky", "sand", "lilac", "rose"] as const;
export type Palette = (typeof PALETTES)[number];

export type TextSize = "normal" | "large";

export interface Settings {
  theme: ThemeChoice;
  /** The colour family. Each has a light and a dark side. */
  palette: Palette;
  textSize: TextSize;
  /** Show only task names in lists, hiding dates, lengths and list names. */
  quiet: boolean;
  /** Layout, sort and filters chosen per view. Views not listed use the defaults. */
  display: Record<string, import("./display").Display>;
  /** Above this many open tasks, Today suggests moving some to tomorrow. */
  dailyLimit: number;
  /** Turn off the small completion animations. */
  calm: boolean;
  /** Let the public site count page visits. Never includes task content. */
  analytics: boolean;
  /** On wide screens, show the sidebar as a narrow strip of icons. */
  sidebarCollapsed: boolean;
  /** Minutes before a task's time to remind (0: at the time); null for no reminders. This device only. */
  remindBefore: number | null;
}

export interface AppData {
  version: 1;
  tasks: Task[];
  lists: TaskList[];
  settings: Settings;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: "system",
  palette: "chalk",
  textSize: "normal",
  quiet: false,
  display: {},
  dailyLimit: 5,
  calm: false,
  analytics: true,
  sidebarCollapsed: false,
  remindBefore: null,
};

/** The most tasks (finished ones included) and lists one person keeps, here and in an account. */
export const MAX_TASKS = 5000;
export const MAX_LISTS = 100;

export function emptyData(): AppData {
  return { version: 1, tasks: [], lists: [], settings: { ...DEFAULT_SETTINGS, display: {} } };
}
