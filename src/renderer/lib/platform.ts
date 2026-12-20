export const isMac =
  typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || navigator.userAgent);

export const isWin =
  typeof navigator !== 'undefined' && /win/i.test(navigator.platform || navigator.userAgent);

export function formatShortcut(mac: string, win: string): string {
  return isMac ? mac : win;
}

export function modLabel(): string {
  return isMac ? '⌘' : 'Ctrl';
}
