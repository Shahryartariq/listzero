/**
 * How much one sync request or reply may carry. Counted in characters of JSON; a character is at most
 * 3 bytes once sent, so these stay well under the server's 2 MB for a request and Vercel's 4.5 MB for
 * a reply, however long the notes and in whatever script.
 */
export const SEND_CHARS = 600_000;
export const REPLY_CHARS = 1_200_000;

/**
 * The longest start of `items` with at most `count` items and `chars` characters of JSON (as
 * `size` measures each one). Always at least one item, so a sync never stops making progress.
 */
export function upTo<T>(items: readonly T[], count: number, chars: number, size: (item: T) => number = (item) => JSON.stringify(item).length): T[] {
  let used = 0;
  let n = 0;
  for (const item of items) {
    if (n >= count) break;
    used += size(item);
    if (n > 0 && used > chars) break;
    n++;
  }
  return items.slice(0, n);
}
