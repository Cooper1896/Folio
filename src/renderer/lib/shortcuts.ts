export interface ShortcutDef {
  id: string;
  mac: string;
  win: string;
  label: string;
}

export const SHORTCUT_DEFS: ShortcutDef[] = [
  { id: 'palette.toggle', mac: '⌘K', win: 'Ctrl+K', label: 'Unified Search & Ask Vault' },
  { id: 'sidebar.toggle', mac: '⌘\\', win: 'Ctrl+\\', label: 'Toggle Sidebar' },
  { id: 'inspector.toggle', mac: '⌘⇧\\', win: 'Ctrl+Shift+\\', label: 'Toggle Inspector' },
  { id: 'ai.contextual', mac: '⌘J', win: 'Ctrl+J', label: 'Inline AI / Sentence Spotlight' },
  { id: 'focus.toggle', mac: '⌘⇧F', win: 'Ctrl+Shift+F', label: 'Focus Reading Mode' },
  { id: 'escape.dismiss', mac: 'Esc', win: 'Esc', label: 'Dismiss Layer / Exit Focus' },
  { id: 'note.new', mac: '⌘N', win: 'Ctrl+N', label: 'New Note' },
  { id: 'tab.close', mac: '⌘W', win: 'Ctrl+W', label: 'Close Active Tab' },
  { id: 'tab.index', mac: '⌘1..9', win: 'Ctrl+1..9', label: 'Switch to Nth Tab' },
  { id: 'nav.back', mac: '⌘[', win: 'Alt+←', label: 'Navigate Back' },
  { id: 'nav.fwd', mac: '⌘]', win: 'Alt+→', label: 'Navigate Forward' },
  { id: 'view.daily', mac: '⌘D', win: 'Ctrl+D', label: 'Daily Notes & Briefing' },
  { id: 'view.graph', mac: '⌘G', win: 'Ctrl+G', label: 'Global Knowledge Graph' },
  { id: 'settings.open', mac: '⌘,', win: 'Ctrl+,', label: 'Preferences & AI Engine' },
  { id: 'link.openNewTab', mac: '⌘+Click', win: 'Ctrl+Click', label: 'Open Link in New Tab' },
  { id: 'link.openSplit', mac: '⌘⌥+Click', win: 'Ctrl+Alt+Click', label: 'Open Link in Split Mode' },
];

export function isImeKeyEvent(
  e: KeyboardEvent | React.KeyboardEvent,
  lastCompositionEndAt = 0,
): boolean {
  const native = 'nativeEvent' in e ? e.nativeEvent : e;
  if (native.isComposing) return true;
  if (native.keyCode === 229) return true;
  if (lastCompositionEndAt > 0 && performance.now() - lastCompositionEndAt < 30) return true;
  return false;
}

export function isModPressed(e: KeyboardEvent | React.KeyboardEvent, mac: boolean): boolean {
  return mac ? e.metaKey : e.ctrlKey;
}
