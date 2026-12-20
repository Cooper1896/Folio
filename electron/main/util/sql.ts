export function escapeSqlLike(input: string): string {
  return input.replace(/[\\%_]/g, '\\$&');
}
