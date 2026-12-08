/** Escapes %, _ and backslash so user input is matched literally in LIKE/ILIKE ... ESCAPE '\'. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}
