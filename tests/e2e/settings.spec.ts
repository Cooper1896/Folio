import { test, expect } from '@playwright/test';
import { launchApp } from './helpers/vault';

test.describe('View 7 — Settings', () => {
  test('configures the OpenAI-compatible providers, a private folder and persists them', async () => {
    const { win, consoleErrors, dispose } = await launchApp({ prefix: 'folio-e2e-settings' });
    try {
      await win.waitForSelector('text=Local-First PKM Architecture', { timeout: 15_000 });

      await win.getByRole('button', { name: 'Preferences' }).click();
      await win.waitForSelector('text=AI Engine & Privacy', { timeout: 5_000 });

      const settingsDialog = win.getByRole('dialog', { name: 'Preferences' });
      await settingsDialog.locator('button', { hasText: 'OpenAI-Compatible' }).click();
      await settingsDialog.getByLabel('Base URL').fill('http://127.0.0.1:11434/v1');
      await settingsDialog.getByLabel('Chat Model').fill('gpt-4o-mini');
      await settingsDialog.getByLabel('Embed Model').fill('text-embedding-3-small');
      await settingsDialog.getByPlaceholder('Paste API key…').fill('sk-e2e-test-key');
      await settingsDialog.getByRole('button', { name: 'Save', exact: true }).click();
      await settingsDialog.getByRole('button', { name: 'Set as Active' }).click();
      await settingsDialog.getByLabel('Active Embedding Provider').selectOption('openai-compatible');

      await settingsDialog.getByLabel('Add private folder').fill('Private');
      await settingsDialog.getByRole('button', { name: 'Add', exact: true }).click();
      await expect(settingsDialog.getByLabel('Remove private folder Private')).toBeVisible();

      await win.keyboard.press('Escape');
      await expect(settingsDialog).toBeHidden();

      // Re-open Settings to verify persistence
      await win.getByRole('button', { name: 'Preferences', exact: true }).click();
      await expect(settingsDialog.getByLabel('Active Chat Provider')).toHaveValue('openai-compatible');
      await expect(settingsDialog.getByLabel('Active Embedding Provider')).toHaveValue('openai-compatible');
      await expect(settingsDialog.getByLabel('Remove private folder Private')).toBeVisible();
      await win.keyboard.press('Escape');
      await expect(settingsDialog).toBeHidden();

      expect(consoleErrors).toEqual([]);
    } finally {
      await dispose();
    }
  });
});
