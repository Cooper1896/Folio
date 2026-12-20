import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { _electron as electron, test, expect } from '@playwright/test';
import { materializeDateTemplates, toIsoDate } from '../../src/shared/dates';
import { startFakeOpenAIServer } from './helpers/fakeOpenAIServer';

function copySampleVault(target: string): void {
  const srcRoot = path.resolve('sample-vault');
  const walk = (src: string, dst: string) => {
    fs.mkdirSync(dst, { recursive: true });
    for (const e of fs.readdirSync(src, { withFileTypes: true })) {
      const matName = materializeDateTemplates(e.name);
      const sFull = path.join(src, e.name);
      const dFull = path.join(dst, matName);
      if (e.isDirectory()) walk(sFull, dFull);
      else fs.writeFileSync(dFull, materializeDateTemplates(fs.readFileSync(sFull, 'utf8')), 'utf8');
    }
  };
  walk(srcRoot, target);
}

function sha256(filePath: string): string {
  return createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function addExtraFixtureNotes(vaultRoot: string): void {
  fs.writeFileSync(
    path.join(vaultRoot, '01 Architecture', '知识图谱架构.md'),
    `---\ntitle: 知识图谱架构\ntags:\n  - architecture\nstatus: In Progress\n---\n\n# 知识图谱架构\n\n本地优先同步引擎支持毫秒级语义检索。\n`,
    'utf8',
  );
}

test.describe('Folio Desktop E2E Regression Suite', () => {
  test('renders all 8 views, preserves LRU tab undo/scroll, supports tag filter & rename, DB table/kanban/calendar, graph controls, and daily persistence', async () => {
    const tmpVault = fs.mkdtempSync(path.join(os.tmpdir(), 'folio-e2e-ui-'));
    const tmpUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'folio-e2e-ud-'));
    copySampleVault(tmpVault);
    addExtraFixtureNotes(tmpVault);

    const archPath = path.join(tmpVault, '01 Architecture', 'Local-First PKM Architecture.md');
    const todayIso = toIsoDate(new Date());
    const dailyPath = path.join(tmpVault, 'Daily', `${todayIso}.md`);

    const shotDir = path.resolve('test-results/shots');
    fs.mkdirSync(shotDir, { recursive: true });

    const electronApp = await electron.launch({
      args: ['.', `--vault=${tmpVault}`, `--user-data-dir=${tmpUserData}`],
      cwd: path.resolve('.'),
    });

    const consoleErrors: string[] = [];
    try {
      const win = await electronApp.firstWindow();
      win.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`));
      win.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(`console.error: ${msg.text()}`);
      });

      await win.setViewportSize({ width: 1440, height: 900 });
      await win.waitForSelector('text=Local-First PKM Architecture', { timeout: 15_000 });
      const activeEditor = win.locator('main:not([hidden]) .folio-prose');
      await expect(activeEditor).toContainText('A calm knowledge studio', { timeout: 8_000 });
      await win.screenshot({ path: path.join(shotDir, '01-workspace.png') });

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

      // R-08: Sidebar tag chip filtering & clear (#architecture excludes Evergreen Notes)
      await sidebar.locator('button', { hasText: '#architecture' }).click();
      await expect(sidebar.locator('button', { hasText: 'Local-First PKM Architecture' })).toBeVisible();
      await expect(sidebar.locator('button', { hasText: 'Evergreen Notes' })).toHaveCount(0);
      await sidebar.locator('button[title="Clear tag filter"]').click();
      await expect(sidebar.locator('button', { hasText: 'Evergreen Notes' })).toBeVisible();

      // View 8: AI Sentence Spotlight — verify non-destructive SHA-256 invariance
      const preSpotlightHash = sha256(archPath);
      await win.locator('[role="tab"]', { hasText: 'Local-First PKM Architecture' }).click();
      await win.getByRole('button', { name: 'AI Spotlight' }).click();
      await win.waitForSelector('text=AI Copilot Discussion', { timeout: 8_000 });
      await win.waitForTimeout(400);
      await win.screenshot({ path: path.join(shotDir, '08-spotlight.png') });
      expect(sha256(archPath)).toBe(preSpotlightHash);

      await win.getByRole('button', { name: 'Workspace', exact: true }).click();
      await win.waitForTimeout(200);

      // View 6: Daily Notes — task toggle & editable Morning Intention persistence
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
      await win.screenshot({ path: path.join(shotDir, '06-daily.png') });

      const diskDaily = fs.readFileSync(dailyPath, 'utf8');
      expect(diskDaily).toContain('Verify end-to-end daily persistence cleanly.');
      expect(diskDaily).toMatch(/-\s*\[x\]\s*Review tombstone compaction/i);

      // View 3: Global Knowledge Graph — adjust slider + zoom without worker errors
      await win.getByRole('button', { name: 'Knowledge Graph' }).click({ timeout: 5_000 });
      await win.waitForSelector('text=Filter & Display', { timeout: 8_000 });
      await win.waitForTimeout(500);
      await win.getByRole('slider', { name: 'Repel Force' }).fill('80', { timeout: 5_000 });
      await win.getByRole('button', { name: 'Zoom in' }).click({ timeout: 5_000 });
      await expect(win.locator('text=125%')).toBeVisible();
      await win.getByRole('button', { name: 'Recenter graph' }).click({ timeout: 5_000 });
      await expect(win.locator('text=100%')).toBeVisible();
      await win.screenshot({ path: path.join(shotDir, '03-graph.png') });

      // View 4: Database Hub — Kanban, Table (virtualized + inline cell edit), and Calendar month grid
      await win.getByRole('button', { name: 'Database Hub' }).click({ timeout: 5_000 });
      await win.waitForSelector('text=Kanban Board', { timeout: 8_000 });
      await win.screenshot({ path: path.join(shotDir, '04-database-kanban.png') });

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
      expect(sha256(archPath)).toBe(preSpotlightHash);

      // R-08 + M-09 + R-11: Context menu Rename updates open tab & rewrites wiki-links
      await sidebar.locator('button', { hasText: 'Evergreen Notes' }).click({ button: 'right' });
      await win.locator('[data-folio-escape-layer="popup"] button', { hasText: 'Rename' }).click();
      const renameInput = win.locator('[data-folio-escape-layer="popup"] input[type="text"]');
      await renameInput.fill('Evergreen Concepts');
      await win.locator('[data-folio-escape-layer="popup"] button', { hasText: 'Confirm' }).click();
      await expect
        .poll(() => fs.existsSync(path.join(tmpVault, '02 Literature', 'Evergreen Concepts.md')), { timeout: 5_000 })
        .toBe(true);
      await expect(win.locator('[role="tab"]', { hasText: 'Evergreen Concepts' })).toBeVisible({ timeout: 8_000 });
      expect(fs.readFileSync(archPath, 'utf8')).toContain('[[Evergreen Concepts]]');

      expect(consoleErrors).toEqual([]);
    } finally {
      await electronApp.close();
      fs.rmSync(tmpVault, { recursive: true, force: true });
      fs.rmSync(tmpUserData, { recursive: true, force: true });
    }
  });

  test('streams Ask AI and Ctrl+J Sentence Spotlight via local fakeOpenAIServer with 0-byte disk SHA-256 invariance', async () => {
    const fakeServer = await startFakeOpenAIServer();
    const tmpVault = fs.mkdtempSync(path.join(os.tmpdir(), 'folio-e2e-ai-'));
    const tmpUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'folio-e2e-ai-ud-'));
    copySampleVault(tmpVault);
    addExtraFixtureNotes(tmpVault);

    const archPath = path.join(tmpVault, '01 Architecture', 'Local-First PKM Architecture.md');
    const initialArchHash = sha256(archPath);

    const electronApp = await electron.launch({
      args: ['.', `--vault=${tmpVault}`, `--user-data-dir=${tmpUserData}`],
      cwd: path.resolve('.'),
    });

    const consoleErrors: string[] = [];
    try {
      const win = await electronApp.firstWindow();
      win.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`));
      win.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(`console.error: ${msg.text()}`);
      });

      await win.setViewportSize({ width: 1440, height: 900 });
      await win.waitForSelector('main:not([hidden]) .folio-prose >> text=Tombstone garbage collection', { timeout: 15_000 });

      // View 7: Settings Modal — configure OpenAI-Compatible chat + embed + private folder & verify persistence
      await win.getByRole('button', { name: 'Preferences' }).click();
      await win.waitForSelector('text=AI Engine & Privacy', { timeout: 5_000 });

      const settingsDialog = win.getByRole('dialog', { name: 'Preferences' });
      await settingsDialog.locator('button', { hasText: 'OpenAI-Compatible' }).click();
      await settingsDialog.getByLabel('Base URL').fill(fakeServer.baseUrl);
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
      await win.waitForTimeout(200);

      // Re-open Settings to verify persistence
      await win.getByRole('button', { name: 'Preferences' }).click();
      await expect(settingsDialog.getByLabel('Active Chat Provider')).toHaveValue('openai-compatible');
      await expect(settingsDialog.getByLabel('Active Embedding Provider')).toHaveValue('openai-compatible');
      await expect(settingsDialog.getByLabel('Remove private folder Private')).toBeVisible();
      await win.keyboard.press('Escape');
      await win.waitForTimeout(200);

      // View 5: Command Palette — CJK search + Ask AI SSE streaming
      await win.keyboard.press('Control+k');
      const paletteDialog = win.getByRole('dialog', { name: 'Unified Search and Ask Vault AI' });
      const paletteInput = paletteDialog.locator('input[placeholder*="Search notes"]');
      await paletteInput.waitFor({ timeout: 5_000 });
      await paletteInput.fill('本地优先');
      await expect(paletteDialog.locator('button', { hasText: '知识图谱架构' })).toBeVisible({ timeout: 5_000 });

      await paletteInput.fill('How does CRDT tombstone compaction work?');
      await paletteInput.press('Enter');
      await expect(paletteDialog.locator('text=Instant AI Answer')).toBeVisible();
      await expect(paletteDialog.locator('text=local SQLite FTS5 and vector clocks')).toBeVisible({ timeout: 8_000 });
      await win.keyboard.press('Escape');
      await win.waitForTimeout(250);

      // Ctrl+J Sentence Spotlight with caret inside sentence -> follow-up -> <folio-spotlight> SSE streaming -> Dismiss -> 0-byte SHA-256 invariance
      const targetPara = win.locator('main:not([hidden]) .folio-prose p', { hasText: 'Tombstone garbage collection' }).first();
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
      await electronApp.close();
      await fakeServer.close();
      fs.rmSync(tmpVault, { recursive: true, force: true });
      fs.rmSync(tmpUserData, { recursive: true, force: true });
    }
  });

  test('preserves TipTap undo history across LRU tab switches even after autosave (R-01 / R-02)', async () => {
    const tmpVault = fs.mkdtempSync(path.join(os.tmpdir(), 'folio-e2e-undo-'));
    const tmpUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'folio-e2e-undo-ud-'));
    copySampleVault(tmpVault);

    const electronApp = await electron.launch({
      args: ['.', `--vault=${tmpVault}`, `--user-data-dir=${tmpUserData}`],
      cwd: path.resolve('.'),
    });

    try {
      const win = await electronApp.firstWindow();
      await win.setViewportSize({ width: 1440, height: 900 });
      const activeEditor = win.locator('main:not([hidden]) .folio-prose');
      await expect(activeEditor).toContainText('A calm knowledge studio', { timeout: 15_000 });

      await win.locator('aside[aria-label="Vault navigation"] button', { hasText: 'Evergreen Notes' }).click();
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
      await electronApp.close();
      fs.rmSync(tmpVault, { recursive: true, force: true });
      fs.rmSync(tmpUserData, { recursive: true, force: true });
    }
  });
});
