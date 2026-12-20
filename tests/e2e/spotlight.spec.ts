import path from 'node:path';
import { test, expect } from '@playwright/test';
import { startFakeOpenAIServer } from './helpers/fakeOpenAIServer';
import { configureAiProvider, launchApp, sha256, shotDir } from './helpers/vault';

test.describe('View 8 — AI Sentence Spotlight', () => {
  test('opens the spotlight from the toolbar without mutating the note on disk', async () => {
    const { win, consoleErrors, tmpVault, dispose } = await launchApp({
      prefix: 'folio-e2e-spotlight',
      addFixtures: true,
    });
    try {
      await win.waitForSelector('text=Local-First PKM Architecture', { timeout: 15_000 });
      const archPath = path.join(tmpVault, '01 Architecture', 'Local-First PKM Architecture.md');
      const preSpotlightHash = sha256(archPath);

      await win.locator('[role="tab"]', { hasText: 'Local-First PKM Architecture' }).click();
      await win.getByRole('button', { name: 'AI Spotlight' }).click();
      await win.waitForSelector('text=AI Copilot Discussion', { timeout: 8_000 });
      await win.waitForTimeout(400);
      await win.screenshot({ path: path.join(shotDir(), '08-spotlight.png') });
      expect(sha256(archPath)).toBe(preSpotlightHash);

      await win.getByRole('button', { name: 'Workspace', exact: true }).click();
      await win.waitForTimeout(200);

      expect(consoleErrors).toEqual([]);
    } finally {
      await dispose();
    }
  });

  test('resolves Ctrl+J to a sentence spotlight, streams a follow-up and dismisses it without touching the file', async () => {
    const fakeServer = await startFakeOpenAIServer();
    const { win, consoleErrors, tmpVault, dispose } = await launchApp({
      prefix: 'folio-e2e-spotlight-ai',
      addFixtures: true,
    });
    try {
      await win.waitForSelector(
        'main:not([hidden]) .folio-prose >> text=Tombstone garbage collection',
        { timeout: 15_000 },
      );
      const archPath = path.join(tmpVault, '01 Architecture', 'Local-First PKM Architecture.md');
      const initialArchHash = sha256(archPath);
      await configureAiProvider(win, fakeServer.baseUrl);

      // Ctrl+J Sentence Spotlight with caret inside sentence -> follow-up -> <folio-spotlight> SSE streaming -> Dismiss -> 0-byte SHA-256 invariance
      const targetPara = win
        .locator('main:not([hidden]) .folio-prose p', { hasText: 'Tombstone garbage collection' })
        .first();
      await targetPara.click();
      await win.keyboard.press('Control+j');

      await expect(win.locator('span.pm-spotlight-sentence')).toBeVisible({ timeout: 8_000 });
      await win.getByLabel('Ask follow-up').fill('Clarify this CRDT invariant and suggest an improvement.');
      await win.getByRole('button', { name: 'Send follow-up' }).click();

      await expect(win.locator('text=Synchronized Analysis')).toBeVisible({ timeout: 8_000 });
      await expect(win.getByRole('button', { name: 'Apply Suggestion' })).toBeVisible({ timeout: 8_000 });
      await win.getByRole('button', { name: 'Dismiss' }).click();
      await expect(win.getByRole('button', { name: 'Apply Suggestion' })).toHaveCount(0);

      expect(sha256(archPath)).toBe(initialArchHash);
      expect(fakeServer.requests.some((r) => r.url.endsWith('/chat/completions'))).toBe(true);
      expect(consoleErrors).toEqual([]);
    } finally {
      await dispose();
      await fakeServer.close();
    }
  });
});
