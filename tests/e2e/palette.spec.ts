import { test, expect } from '@playwright/test';
import { startFakeOpenAIServer } from './helpers/fakeOpenAIServer';
import { configureAiProvider, launchApp } from './helpers/vault';

test.describe('View 5 — Command Palette', () => {
  test('searches notes with CJK queries and streams an instant Ask AI answer', async () => {
    const fakeServer = await startFakeOpenAIServer();
    const { win, consoleErrors, dispose } = await launchApp({
      prefix: 'folio-e2e-palette',
      addFixtures: true,
    });
    try {
      await win.waitForSelector(
        'main:not([hidden]) .folio-prose >> text=Tombstone garbage collection',
        { timeout: 15_000 },
      );
      await configureAiProvider(win, fakeServer.baseUrl);

      await win.keyboard.press('Control+k');
      const paletteDialog = win.getByRole('dialog', { name: 'Unified Search and Ask Vault AI' });
      const paletteInput = paletteDialog.locator('input[placeholder*="Search notes"]');
      await paletteInput.waitFor({ timeout: 5_000 });
      await paletteInput.fill('本地优先');
      await expect(paletteDialog.locator('button', { hasText: '知识图谱架构' })).toBeVisible({
        timeout: 5_000,
      });

      await paletteInput.fill('How does CRDT tombstone compaction work?');
      await paletteInput.press('Enter');
      await expect(paletteDialog.locator('text=Instant AI Answer')).toBeVisible();
      await expect(paletteDialog.locator('text=local SQLite FTS5 and vector clocks')).toBeVisible({
        timeout: 8_000,
      });
      await win.keyboard.press('Escape');
      await win.waitForTimeout(250);

      expect(fakeServer.requests.some((r) => r.url.endsWith('/chat/completions'))).toBe(true);
      expect(consoleErrors).toEqual([]);
    } finally {
      await dispose();
      await fakeServer.close();
    }
  });
});
