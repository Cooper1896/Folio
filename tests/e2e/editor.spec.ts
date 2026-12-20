import { test, expect } from '@playwright/test';
import { launchApp } from './helpers/vault';

test.describe('View 2 — Editor', () => {
  test('opens a note from the sidebar and keeps the editor mounted across tab switches (R-01 / R-02)', async () => {
    const { win, consoleErrors, dispose } = await launchApp({ prefix: 'folio-e2e-editor' });
    try {
      await win.waitForSelector('text=Local-First PKM Architecture', { timeout: 15_000 });
      const activeEditor = win.locator('main:not([hidden]) .folio-prose');
      await expect(activeEditor).toContainText('A calm knowledge studio', { timeout: 8_000 });

      // R-01: Open a newly clicked note from Sidebar and assert non-blank content immediately
      const sidebar = win.locator('aside[aria-label="Vault navigation"]');
      await sidebar.locator('button', { hasText: 'Evergreen Notes' }).click();
      await expect(activeEditor).toContainText('atomic', { timeout: 8_000 });

      // R-02: Type in Evergreen Notes, switch tabs, switch back, verify mounted state preserved
      await activeEditor.click();
      await win.keyboard.type(' LRU_KEEPALIVE_TOKEN');
      await expect(activeEditor).toContainText('LRU_KEEPALIVE_TOKEN');

      await win.locator('[role="tab"]', { hasText: 'Local-First PKM Architecture' }).click();
      await expect(activeEditor).toContainText('A calm knowledge studio');
      await win.locator('[role="tab"]', { hasText: 'Evergreen Notes' }).click();
      await expect(activeEditor).toContainText('LRU_KEEPALIVE_TOKEN');
      // Wait for 600ms autosave to settle before renaming so writeNote & renameEntry don't race
      await win.waitForTimeout(750);

      expect(consoleErrors).toEqual([]);
    } finally {
      await dispose();
    }
  });

  test('preserves TipTap undo history across LRU tab switches even after autosave (R-01 / R-02)', async () => {
    const { win, dispose } = await launchApp({ prefix: 'folio-e2e-undo' });
    try {
      const activeEditor = win.locator('main:not([hidden]) .folio-prose');
      await expect(activeEditor).toContainText('A calm knowledge studio', { timeout: 15_000 });

      await win
        .locator('aside[aria-label="Vault navigation"] button', { hasText: 'Evergreen Notes' })
        .click();
      await expect(activeEditor).toContainText('atomic', { timeout: 8_000 });
      await activeEditor.click();
      await win.keyboard.type(' UNDO_AFTER_AUTOSAVE');
      await expect(activeEditor).toContainText('UNDO_AFTER_AUTOSAVE');

      // Switch tab, wait past 600ms autosave, switch back, and undo
      await win.locator('[role="tab"]', { hasText: 'Local-First PKM Architecture' }).click();
      await win.waitForTimeout(750);
      await win.locator('[role="tab"]', { hasText: 'Evergreen Notes' }).click();
      await activeEditor.click();
      await win.keyboard.press('Control+z');
      await expect(activeEditor).not.toContainText('UNDO_AFTER_AUTOSAVE', { timeout: 5_000 });
    } finally {
      await dispose();
    }
  });
});
