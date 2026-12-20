import fs from 'node:fs/promises';
import path from 'node:path';
import type { WorkspaceSnapshot } from '@shared/types/vault';
import { workspaceSnapshotSchema } from '@shared/ipc/schemas';
import { WORKSPACE_SAVE_DEBOUNCE_MS } from '@shared/constants';
import { atomicWriteFile } from './atomicWrite';

export function defaultWorkspace(): WorkspaceSnapshot {
  return {
    openTabs: [],
    activeTabId: null,
    leftSidebarOpen: true,
    rightInspectorOpen: true,
    activeInspectorTab: 'ai',
  };
}

export class WorkspaceStateStore {
  private timer: NodeJS.Timeout | null = null;
  private pending: WorkspaceSnapshot | null = null;

  constructor(private readonly vaultRoot: string) {}

  async load(): Promise<WorkspaceSnapshot> {
    const filePath = path.join(this.vaultRoot, '.folio', 'workspace.json');
    try {
      const raw = await fs.readFile(filePath, 'utf8');
      const parsed = workspaceSnapshotSchema.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data : defaultWorkspace();
    } catch {
      return defaultWorkspace();
    }
  }

  saveDebounced(snapshot: WorkspaceSnapshot): void {
    this.pending = snapshot;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      void this.flush();
    }, WORKSPACE_SAVE_DEBOUNCE_MS);
  }

  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (!this.pending) return;
    const snap = this.pending;
    this.pending = null;
    const filePath = path.join(this.vaultRoot, '.folio', 'workspace.json');
    await atomicWriteFile(
      this.vaultRoot,
      filePath,
      Buffer.from(JSON.stringify(snap, null, 2), 'utf8'),
      'vault:workspace',
    );
  }
}
