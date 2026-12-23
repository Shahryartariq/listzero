import { MAX_NOTES } from "./backup";
import { clip } from "./text";

/** What another app shared with Listzero (Web Share Target), as a task's name and notes. */
export interface Shared {
  title: string;
  notes: string;
}

const LINK = /https?:\/\/\S+/;
/** A first line longer than this is cut for the name; all of it stays in the notes. */
const LONG = 120;

/**
 * Turns what was shared into a task. The page title (or the first line of the text) is the name;
 * the rest of the text and the link go in the notes. Apps differ in where they put the link: some
 * send it as `url`, some inside `text`.
 */
export function fromShare(title: string | null, text: string | null, url: string | null): Shared | null {
  let body = (text ?? "").trim();
  let link = (url ?? "").trim();
  const found = LINK.exec(body);
  if (!link && found) link = found[0];
  if (link) body = body.replace(link, "").trim();

  const lines = body
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const named = (title ?? "").replace(/\s+/g, " ").trim();
  let name = named || lines[0] || link;
  if (!name) return null;
  const notes = named ? [...lines] : lines.slice(1);
  if (!named && name.length > LONG) {
    notes.unshift(name);
    name = `${name.slice(0, name.lastIndexOf(" ", 100) > 40 ? name.lastIndexOf(" ", 100) : 100).trim()}…`;
  }
  if (link && name !== link) notes.push(link);
  return { title: clip(name, 300), notes: clip(notes.join("\n"), MAX_NOTES) };
}
