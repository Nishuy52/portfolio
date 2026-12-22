/**
 * Content gaps are written as "TODO(jason): ..." in content/ (MDX bodies or
 * frontmatter strings) instead of guessing a fact. They render as a small,
 * muted "To be written" note so they stay visible until Jason fills them in.
 */
export const TODO_PREFIX = /^\s*TODO\(jason\):\s*/;

export function isTodo(text: string): boolean {
  return TODO_PREFIX.test(text);
}
