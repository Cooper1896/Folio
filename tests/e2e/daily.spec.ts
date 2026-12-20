import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { toIsoDate } from '../../src/shared/dates';
import { launchApp, shotDir } from './helpers/vault';

test.describe('View 6 — Daily Notes', () => {
  test('persists the morning intention and toggles a daily task on disk', async () => {
    const { win, consoleErrors, tmpVault, dispose } = await launchApp({ prefix: 'folio-e2e-daily' });
    try {
      await win.waitForSelector('text=Local-First PKM Architecture', { timeout: 15_000 });
      const todayIso = toIsoDate(new Date());
      const dailyPath = path.join(tmpVault, 'Daily', `${todayIso}.md`);

      await win.getByRole('button', { name: 'Daily Notes' }).click({ timeout: 5_000 });
      await win.waitForSelector('text=AI Daily Briefing', { timeout: 8_000 });
      await win.getByRole('button', { name: 'Edit morning intention' }).click({ timeout: 5_000 });
      const intentionBox = win.locator('textarea[placeholder*="morning intention"]');
      await intentionBox.fill('Verify end-to-end daily persistence cleanly.', { timeout: 5_000 });
      await win.getByRole('button', { name: 'Save', exact: true }).click({ timeout: 5_000 });
      await expect(win.locator('text=Verify end-to-end daily persistence cleanly.')).toBeVisible();

      const targetTaskCheckbox = win.locator(
        'main:not([hidden]) button[role="checkbox"][aria-label*="Review tombstone compaction"]',
      );
      await expect(targetTaskCheckbox).toHaveAttribute('aria-checked', 'false');
      await targetTaskCheckbox.click({ timeout: 5_000 });
      await expect(targetTaskCheckbox).toHaveAttribute('aria-checked', 'true', { timeout: 5_000 });
      await win.screenshot({ path: path.join(shotDir(), '06-daily.png') });

      const diskDaily = fs.readFileSync(dailyPath, 'utf8');
      expect(diskDaily).toContain('Verify end-to-end daily persistence cleanly.');
      expect(diskDaily).toMatch(/-\s*\[x\]\s*Review tombstone compaction/i);

      expect(consoleErrors).toEqual([]);
    } finally {
      await dispose();
    }
  });
});
