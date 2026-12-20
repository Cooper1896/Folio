import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { materializeDateTemplates } from '../../../src/shared/dates';

export function copySampleVault(target: string): void {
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

export function sha256(filePath: string): string {
  return createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

export function addExtraFixtureNotes(vaultRoot: string): void {
  fs.writeFileSync(
    path.join(vaultRoot, '01 Architecture', '知识图谱架构.md'),
    `---\ntitle: 知识图谱架构\ntags:\n  - architecture\nstatus: In Progress\n---\n\n# 知识图谱架构\n\n本地优先同步引擎支持毫秒级语义检索。\n`,
    'utf8',
  );
}

export function shotDir(): string {
  const dir = path.resolve('test-results/shots');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export interface LaunchedApp {
  app: ElectronApplication;
  win: Page;
  consoleErrors: string[];
  tmpVault: string;
  tmpUserData: string;
  dispose: () => Promise<void>;
}

export async function launchApp(options?: {
  prefix?: string;
  addFixtures?: boolean;
}): Promise<LaunchedApp> {
  const prefix = options?.prefix ?? 'folio-e2e';
  const tmpVault = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-vault-`));
  const tmpUserData = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-ud-`));
  copySampleVault(tmpVault);
  if (options?.addFixtures) addExtraFixtureNotes(tmpVault);

  const app = await electron.launch({
    args: ['.', `--vault=${tmpVault}`, `--user-data-dir=${tmpUserData}`],
    cwd: path.resolve('.'),
  });

  const consoleErrors: string[] = [];
  const win = await app.firstWindow();
  win.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`));
  win.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(`console.error: ${msg.text()}`);
  });
  await win.setViewportSize({ width: 1440, height: 900 });

  const dispose = async (): Promise<void> => {
    await app.close();
    fs.rmSync(tmpVault, { recursive: true, force: true });
    fs.rmSync(tmpUserData, { recursive: true, force: true });
  };

  return { app, win, consoleErrors, tmpVault, tmpUserData, dispose };
}

/** Point the app at a local OpenAI-compatible server (used by palette/spotlight gates). */
export async function configureAiProvider(win: Page, baseUrl: string): Promise<void> {
  await win.getByRole('button', { name: 'Preferences' }).click();
  await win.waitForSelector('text=AI Engine & Privacy', { timeout: 5_000 });

  const settingsDialog = win.getByRole('dialog', { name: 'Preferences' });
  await settingsDialog.locator('button', { hasText: 'OpenAI-Compatible' }).click();
  await settingsDialog.getByLabel('Base URL').fill(baseUrl);
  await settingsDialog.getByLabel('Chat Model').fill('gpt-4o-mini');
  await settingsDialog.getByLabel('Embed Model').fill('text-embedding-3-small');
  await settingsDialog.getByPlaceholder('Paste API key…').fill('sk-e2e-test-key');
  await settingsDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await settingsDialog.getByRole('button', { name: 'Set as Active' }).click();
  await settingsDialog.getByLabel('Active Embedding Provider').selectOption('openai-compatible');

  await win.keyboard.press('Escape');
  await win.waitForTimeout(200);
}
