import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { launchApp } from './helpers/vault';

test.describe('Filesystem sync — rename', () => {
  test('renames a note on disk and rewrites inbound wiki-links (M-09 / R-11)', async () => {
    const { win, consoleErrors, tmpVault, dispose } = await launchApp({
      prefix: 'folio-e2e-sync',
      addFixtures: true,
    });
    try {
      await win.waitForSelector('text=Local-First PKM Architecture', { timeout: 15_000 });
      const archPath = path.join(tmpVault, '01 Architecture', 'Local-First PKM Architecture.md');
      const sidebar = win.locator('aside[aria-label="Vault navigation"]');

      // R-08 + M-09 + R-11: Context menu Rename updates the open tab & rewrites wiki-links
      await sidebar.locator('button', { hasText: 'Evergreen Notes' }).click({ button: 'right' });
      await win.locator('[data-folio-escape-layer="popup"] button', { hasText: 'Rename' }).click();
      const renameInput = win.locator('[data-folio-escape-layer="popup"] input[type="text"]');
      await renameInput.fill('Evergreen Concepts');
      await win.locator('[data-folio-escape-layer="popup"] button', { hasText: 'Confirm' }).click();
      await expect
        .poll(() => fs.existsSync(path.join(tmpVault, '02 Literature', 'Evergreen Concepts.md')), {
          timeout: 5_000,
        })
        .toBe(true);
      await expect
        .poll(() => fs.readFileSync(archPath, 'utf8'), { timeout: 5_000 })
        .toContain('[[Evergreen Concepts]]');

      expect(consoleErrors).toEqual([]);
    } finally {
      await dispose();
    }
  });

  // D-1 (Option A — the filename is the source of truth): a rename syncs
  // `frontmatter.title` to the new stem, so the tab, the sidebar and the
  // properties panel all follow the new filename.
  test('renamed tab title follows the new file name (D-1)', async () => {
    const { win, tmpVault, dispose } = await launchApp({
      prefix: 'folio-e2e-sync-title',
      addFixtures: true,
    });
    try {
      await win.waitForSelector('text=Local-First PKM Architecture', { timeout: 15_000 });
      const sidebar = win.locator('aside[aria-label="Vault navigation"]');

      // Open the note first so the rename is reflected in an existing tab.
      await sidebar.locator('button', { hasText: 'Evergreen Notes' }).click();
      await expect(win.locator('[role="tab"]', { hasText: 'Evergreen Notes' })).toBeVisible({
        timeout: 8_000,
      });

      await sidebar.locator('button', { hasText: 'Evergreen Notes' }).click({ button: 'right' });
      await win.locator('[data-folio-escape-layer="popup"] button', { hasText: 'Rename' }).click();
      await win.locator('[data-folio-escape-layer="popup"] input[type="text"]').fill('Evergreen Concepts');
      await win.locator('[data-folio-escape-layer="popup"] button', { hasText: 'Confirm' }).click();
      const renamedPath = path.join(tmpVault, '02 Literature', 'Evergreen Concepts.md');
      await expect.poll(() => fs.existsSync(renamedPath), { timeout: 5_000 }).toBe(true);
      await expect
        .poll(() => fs.readFileSync(renamedPath, 'utf8'), { timeout: 5_000 })
        .toMatch(/^title: Evergreen Concepts$/m);
      await expect(win.locator('[role="tab"]', { hasText: 'Evergreen Concepts' })).toBeVisible({
        timeout: 8_000,
      });
      await expect(sidebar.locator('button', { hasText: 'Evergreen Concepts' })).toBeVisible({
        timeout: 8_000,
      });
    } finally {
      await dispose();
    }
  });
});
