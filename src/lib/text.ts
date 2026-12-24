/**
 * Text as it can be kept: at most `max` characters, without the two things a database refuses to
 * store, and which would stop a whole sync: a null character, and half of an emoji (what is left when
 * a limit falls in the middle of one, or when another app copies one badly).
 */
export function clip(value: string, max: number): string {
  // With the u flag, \p{Surrogate} finds only halves that have lost their other half.
  return value.slice(0, max).replace(/\0|\p{Surrogate}/gu, "");
}
