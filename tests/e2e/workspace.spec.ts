import path from 'node:path';
import { test, expect } from '@playwright/test';
import { launchApp, shotDir } from './helpers/vault';

test.describe('View 1 — Workspace', () => {
  test('renders the workspace, sidebar tree and tag filtering', async () => {
    const { win, consoleErrors, dispose } = await launchApp({
      prefix: 'folio-e2e-workspace',
      addFixtures: true,
    });
    try {
      await win.waitForSelector('text=Local-First PKM Architecture', { timeout: 15_000 });
      const activeEditor = win.locator('main:not([hidden]) .folio-prose');
      await expect(activeEditor).toContainText('A calm knowledge studio', { timeout: 8_000 });
      await win.screenshot({ path: path.join(shotDir(), '01-workspace.png') });

      const sidebar = win.locator('aside[aria-label="Vault navigation"]');
      await expect(sidebar.locator('button', { hasText: 'Evergreen Notes' })).toBeVisible();

      // R-08: Sidebar tag chip filtering & clear (#architecture excludes Evergreen Notes)
      await sidebar.locator('button', { hasText: '#architecture' }).click();
      await expect(sidebar.locator('button', { hasText: 'Local-First PKM Architecture' })).toBeVisible();
      await expect(sidebar.locator('button', { hasText: 'Evergreen Notes' })).toHaveCount(0);
      await sidebar.locator('button[title="Clear tag filter"]').click();
      await expect(sidebar.locator('button', { hasText: 'Evergreen Notes' })).toBeVisible();

      expect(consoleErrors).toEqual([]);
    } finally {
      await dispose();
    }
  });
});
