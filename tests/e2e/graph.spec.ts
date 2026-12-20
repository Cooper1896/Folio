import path from 'node:path';
import { test, expect } from '@playwright/test';
import { launchApp, shotDir } from './helpers/vault';

test.describe('View 3 — Global Knowledge Graph', () => {
  test('adjusts the repel force slider and the camera without worker errors', async () => {
    const { win, consoleErrors, dispose } = await launchApp({ prefix: 'folio-e2e-graph' });
    try {
      await win.waitForSelector('text=Local-First PKM Architecture', { timeout: 15_000 });

      await win.getByRole('button', { name: 'Knowledge Graph' }).click({ timeout: 5_000 });
      await win.waitForSelector('text=Filter & Display', { timeout: 8_000 });
      await win.waitForTimeout(500);
      await win.getByRole('slider', { name: 'Repel Force' }).fill('80', { timeout: 5_000 });
      await win.getByRole('button', { name: 'Zoom in' }).click({ timeout: 5_000 });
      await expect(win.locator('text=125%')).toBeVisible();
      await win.getByRole('button', { name: 'Recenter graph' }).click({ timeout: 5_000 });
      await expect(win.locator('text=100%')).toBeVisible();
      await win.screenshot({ path: path.join(shotDir(), '03-graph.png') });

      expect(consoleErrors).toEqual([]);
    } finally {
      await dispose();
    }
  });
});
