import path from 'node:path';
import { test, expect } from '@playwright/test';
import { launchApp, shotDir } from './helpers/vault';

test.describe('View 4 — Database Hub', () => {
  test('renders Kanban, edits a cell in the virtualized table and shows the calendar month grid', async () => {
    const { win, consoleErrors, dispose } = await launchApp({ prefix: 'folio-e2e-database' });
    try {
      await win.waitForSelector('text=Local-First PKM Architecture', { timeout: 15_000 });

      await win.getByRole('button', { name: 'Database Hub' }).click({ timeout: 5_000 });
      await win.waitForSelector('text=Kanban Board', { timeout: 8_000 });
      await win.screenshot({ path: path.join(shotDir(), '04-database-kanban.png') });

      await win.getByRole('tab', { name: 'Table' }).click({ timeout: 5_000 });
      const table = win.locator('div[role="table"]');
      await expect(table).toBeVisible();
      const rowCount = await table.locator('div[role="row"]').count();
      expect(rowCount).toBeGreaterThan(2);

      // Edit first row's progress cell inline
      const firstBodyRow = table.locator('div[role="rowgroup"]').nth(1).locator('div[role="row"]').first();
      await firstBodyRow.locator('div[role="cell"]').nth(4).click({ timeout: 5_000 });
      const numInput = firstBodyRow.locator('input[type="number"]');
      await numInput.fill('92', { timeout: 5_000 });
      await numInput.press('Enter');
      await expect(firstBodyRow).toContainText('92%');

      await win.getByRole('tab', { name: 'Calendar' }).click({ timeout: 5_000 });
      await expect(win.getByText('Sun', { exact: true })).toBeVisible();
      await expect(win.getByText('Sat', { exact: true })).toBeVisible();

      expect(consoleErrors).toEqual([]);
    } finally {
      await dispose();
    }
  });
});
