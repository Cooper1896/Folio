import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error renderer alias lives in tsconfig.web.json; resolved by vitest.config.ts at runtime
import { isImeKeyEvent, isModPressed, SHORTCUT_DEFS } from '@renderer/lib/shortcuts';

interface MockKeyEvent {
  isComposing?: boolean;
  keyCode?: number;
  metaKey?: boolean;
  ctrlKey?: boolean;
}

describe('keyboard shortcuts and IME composition safety', () => {
  it('blocks events when isComposing is true or keyCode is 229', () => {
    expect(isImeKeyEvent({ isComposing: true, keyCode: 13 } as MockKeyEvent, 0)).toBe(true);
    expect(isImeKeyEvent({ isComposing: false, keyCode: 229 } as MockKeyEvent, 0)).toBe(true);
    expect(isImeKeyEvent({ isComposing: false, keyCode: 13 } as MockKeyEvent, 0)).toBe(false);
  });

  it('enforces the 30ms post-composition guard window (R-06 / §6.3)', () => {
    const nowSpy = vi.spyOn(performance, 'now');
    try {
      nowSpy.mockReturnValue(1015);
      expect(isImeKeyEvent({ isComposing: false, keyCode: 13 } as MockKeyEvent, 1000)).toBe(true);

      nowSpy.mockReturnValue(1029.9);
      expect(isImeKeyEvent({ isComposing: false, keyCode: 13 } as MockKeyEvent, 1000)).toBe(true);

      nowSpy.mockReturnValue(1030);
      expect(isImeKeyEvent({ isComposing: false, keyCode: 13 } as MockKeyEvent, 1000)).toBe(false);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('detects platform modifier key and includes required shortcut definitions', () => {
    expect(isModPressed({ metaKey: true, ctrlKey: false } as MockKeyEvent, true)).toBe(true);
    expect(isModPressed({ metaKey: false, ctrlKey: true } as MockKeyEvent, true)).toBe(false);
    expect(isModPressed({ metaKey: false, ctrlKey: true } as MockKeyEvent, false)).toBe(true);

    const ids = new Set((SHORTCUT_DEFS as Array<{ id: string }>).map((d) => d.id));
    for (const required of [
      'palette.toggle',
      'ai.contextual',
      'tab.index',
      'nav.back',
      'nav.fwd',
      'link.openNewTab',
      'link.openSplit',
      'escape.dismiss',
    ]) {
      expect(ids.has(required)).toBe(true);
    }
  });
});
