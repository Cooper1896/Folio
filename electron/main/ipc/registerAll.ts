import { dialog, shell, app, type BrowserWindow } from 'electron';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { ipcSchemas } from '@shared/ipc/schemas';
import { registerIpcHandler } from './router';
import type { VaultManager } from '../vault/VaultManager';
import type { IndexClient } from '../index/IndexClient';
import type { DatabaseService } from '../db/DatabaseService';
import type { AIService } from '../ai/AIService';
import type { SettingsStore } from '../settings/SettingsStore';
import type { EventBroadcaster } from '../events';
import { assertInsideVaultReal, getStem } from '../vault/paths';

export interface AppContext {
  vault: VaultManager;
  index: IndexClient;
  databases: DatabaseService;
  ai: AIService;
  settings: SettingsStore;
  events: EventBroadcaster;
  getWindow: () => BrowserWindow | null;
}

export function registerAllIpcHandlers(ctx: AppContext): void {
  const { vault, index, databases, ai, settings, events, getWindow } = ctx;

  // --- vault:* ---
  registerIpcHandler('vault:open', ipcSchemas['vault:open'], async ({ rootPath }) => {
    const res = await vault.openVault(rootPath);
    await settings.recordRecentVault(res.vault.rootPath, res.vault.name);
    ai.loadActiveVectors();
    ai.scheduleBackgroundEmbedding(false);
    events.send('settings:changed', settings.get());
    events.send('ai:status-changed', await ai.getStatus());
    return res;
  });

  registerIpcHandler('vault:pickAndOpen', ipcSchemas['vault:pickAndOpen'], async ({ createSample }) => {
    const win = getWindow();
    const res = await dialog.showOpenDialog(win ?? undefined!, {
      title: createSample ? 'Choose Folder for Sample Folio Vault' : 'Open Folio Vault Folder',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    let targetDir = res.filePaths[0];
    if (createSample) {
      targetDir = path.join(targetDir, 'Folio-Vault');
      await vault.createSampleVaultAt(targetDir);
    }
    const opened = await vault.openVault(targetDir);
    await settings.recordRecentVault(opened.vault.rootPath, opened.vault.name);
    ai.loadActiveVectors();
    ai.scheduleBackgroundEmbedding(false);
    events.send('settings:changed', settings.get());
    events.send('ai:status-changed', await ai.getStatus());
    return opened;
  });

  registerIpcHandler('vault:getCurrent', ipcSchemas['vault:getCurrent'], async () => {
    const info = vault.getInfo();
    if (!info) return null;
    const workspace = await vault.getWorkspace();
    return {
      vault: info,
      workspace,
    };
  });

  registerIpcHandler('vault:saveWorkspace', ipcSchemas['vault:saveWorkspace'], async (snap) => {
    await vault.saveWorkspace(snap);
  });

  registerIpcHandler('vault:getTree', ipcSchemas['vault:getTree'], () => vault.getTree());
  registerIpcHandler('vault:readNote', ipcSchemas['vault:readNote'], ({ relPath }) => vault.readNote(relPath));
  registerIpcHandler('vault:writeNote', ipcSchemas['vault:writeNote'], ({ relPath, bodyMarkdown, expectedBaseHash }) =>
    vault.writeNote(relPath, bodyMarkdown, expectedBaseHash),
  );
  registerIpcHandler('vault:patchFrontmatter', ipcSchemas['vault:patchFrontmatter'], ({ relPath, patch, deletions }) =>
    vault.patchFrontmatter(relPath, patch, deletions),
  );
  registerIpcHandler('vault:toggleTask', ipcSchemas['vault:toggleTask'], ({ relPath, blockId, itemOrdinal, checked }) =>
    vault.toggleTask(relPath, blockId, itemOrdinal, checked),
  );
  registerIpcHandler('vault:createNote', ipcSchemas['vault:createNote'], (req) => vault.createNote(req));
  registerIpcHandler('vault:createFolder', ipcSchemas['vault:createFolder'], ({ relPath }) =>
    vault.createFolder(relPath),
  );
  registerIpcHandler('vault:renameEntry', ipcSchemas['vault:renameEntry'], ({ oldRelPath, newRelPath, rewriteLinks }) =>
    vault.renameEntry(oldRelPath, newRelPath, rewriteLinks),
  );
  registerIpcHandler('vault:trashEntry', ipcSchemas['vault:trashEntry'], ({ relPath }) => vault.trashEntry(relPath));
  registerIpcHandler('vault:saveAsset', ipcSchemas['vault:saveAsset'], ({ filename, bytes, forNoteRelPath }) =>
    vault.saveAsset(filename, bytes, forNoteRelPath),
  );
  registerIpcHandler('vault:resolveConflict', ipcSchemas['vault:resolveConflict'], ({ relPath, resolution, editorBody }) =>
    vault.resolveConflict(relPath, resolution, editorBody),
  );

  // --- index:* ---
  registerIpcHandler('index:listNotes', ipcSchemas['index:listNotes'], (filter) => index.listNotes(filter));
  registerIpcHandler('index:listTags', ipcSchemas['index:listTags'], () => index.listTags());
  registerIpcHandler('index:getNoteContext', ipcSchemas['index:getNoteContext'], ({ relPath }) =>
    index.getNoteContext(relPath, settings.get().features.graphSemanticLinks),
  );
  registerIpcHandler('index:resolveWikiLink', ipcSchemas['index:resolveWikiLink'], ({ fromRelPath, rawTarget }) =>
    index.resolveWikiLink(fromRelPath, rawTarget),
  );
  registerIpcHandler('index:suggestWikiTargets', ipcSchemas['index:suggestWikiTargets'], ({ query, fromRelPath, limit }) =>
    index.suggestWikiTargets(query, fromRelPath, limit ?? 12),
  );
  registerIpcHandler('index:search', ipcSchemas['index:search'], ({ query, scope, tag, limit }) =>
    index.search(query, scope, tag, limit ?? 40),
  );
  registerIpcHandler('index:getGlobalGraph', ipcSchemas['index:getGlobalGraph'], (opts) =>
    index.getGlobalGraph(opts),
  );
  registerIpcHandler('index:getDailyBundle', ipcSchemas['index:getDailyBundle'], ({ date }) =>
    vault.getDailyBundle(date),
  );
  registerIpcHandler('index:rebuild', ipcSchemas['index:rebuild'], async ({ reEmbed }) => {
    await index.reconcileAll(true);
    if (reEmbed) ai.scheduleBackgroundEmbedding(true);
    const counts = index.getCounts();
    events.send('index:updated', {
      affectedPathKeys: [],
      noteCount: counts.noteCount,
      tagsChanged: true,
      graphChanged: true,
    });
    return { started: true as const };
  });

  // --- db:* ---
  registerIpcHandler('db:list', ipcSchemas['db:list'], () => databases.listDatabases());
  registerIpcHandler('db:load', ipcSchemas['db:load'], ({ relPath, viewId, runtimeFilter, runtimeSort }) => {
    const loaded = databases.loadDatabase(relPath, viewId, runtimeFilter, runtimeSort);
    if (!loaded) throw new Error(`Database not found: ${relPath}`);
    return loaded;
  });
  registerIpcHandler('db:create', ipcSchemas['db:create'], async ({ folder, name, sourceFolders, includeTag }) => {
    const dbId = `db_${randomUUID().slice(0, 8)}`;
    const spec = {
      id: dbId,
      name,
      source: { folders: sourceFolders, includeTag },
      columns: [
        { id: 'title', name: 'Title', type: 'title' as const, width: 260 },
        {
          id: 'status',
          name: 'Status',
          type: 'select' as const,
          property: 'status',
          width: 140,
          options: [
            { value: 'Backlog', tone: 'neutral' as const },
            { value: 'In Progress', tone: 'warning' as const },
            { value: 'Review', tone: 'primary' as const },
            { value: 'Done', tone: 'success' as const },
          ],
        },
        {
          id: 'ai_summary',
          name: 'AI Summary',
          type: 'ai_autofill' as const,
          property: 'ai_summary',
          width: 300,
          aiPrompt: 'Summarize this note in one crisp sentence (max 14 words, no emojis).',
          autoRefreshOnSave: false,
        },
      ],
      views: [
        { id: 'view_table', name: 'Table', type: 'table' as const, sort: [], filter: [] },
        { id: 'view_kanban', name: 'Kanban Board', type: 'kanban' as const, groupBy: 'status', sort: [], filter: [] },
        { id: 'view_calendar', name: 'Calendar', type: 'calendar' as const, sort: [], filter: [] },
        { id: 'view_gallery', name: 'Gallery', type: 'gallery' as const, sort: [], filter: [] },
      ],
    };
    const relPath = folder ? `${folder}/${name}.folio.yaml` : `${name}.folio.yaml`;
    await vault.writeDatabaseFile(relPath, databases.serializeDatabaseYaml(spec));
    const loaded = databases.loadDatabase(relPath);
    if (!loaded) throw new Error('Failed to load newly created database');
    return loaded;
  });
  registerIpcHandler('db:updateCell', ipcSchemas['db:updateCell'], async ({ dbId, noteRelPath, columnId, value }) => {
    const entry = databases.getSpecById(dbId);
    if (!entry) throw new Error('Database not found');
    const col = entry.spec.columns.find((c) => c.id === columnId);
    if (!col) throw new Error('Column not found');
    if (col.type === 'title') {
      const nextTitle = String(value ?? '').trim() || getStem(noteRelPath);
      await vault.patchFrontmatter(noteRelPath, { title: nextTitle });
    } else if (col.property) {
      await vault.patchFrontmatter(noteRelPath, { [col.property]: value });
    }
    const loaded = databases.loadDatabase(entry.relPath);
    const updatedRow = loaded?.rows.find((r) => r.noteRelPath === noteRelPath);
    if (!updatedRow) throw new Error('Row not found after update');
    return { updatedRow };
  });
  registerIpcHandler('db:createEntry', ipcSchemas['db:createEntry'], async ({ dbId, title, initialCells }) => {
    const entry = databases.getSpecById(dbId);
    if (!entry) throw new Error('Database not found');
    const folder = entry.spec.source.folders?.[0] ?? '';
    const fm: Record<string, unknown> = { status: 'Backlog', progress: 0 };
    if (initialCells) {
      for (const [colId, val] of Object.entries(initialCells)) {
        const col = entry.spec.columns.find((c) => c.id === colId);
        if (col?.property) fm[col.property] = val;
      }
    }
    if (entry.spec.source.includeTag) {
      const inc = entry.spec.source.includeTag.replace(/^#/, '').trim();
      const existingTags: string[] = Array.isArray(fm.tags)
        ? fm.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
        : typeof fm.tags === 'string'
          ? fm.tags
              .split(/[,\s]+/)
              .map((t) => t.trim())
              .filter(Boolean)
          : [];
      const hasTag = existingTags.some((t) => t.replace(/^#/, '').toLowerCase() === inc.toLowerCase());
      fm.tags = hasTag ? existingTags : [...existingTags, inc];
    }
    const note = await vault.createNote({ folder, title, frontmatter: fm });
    const loaded = databases.loadDatabase(entry.relPath);
    const row = loaded?.rows.find((r) => r.noteRelPath === note.relPath);
    if (!row) throw new Error('Created entry did not match database filter');
    return { note, row };
  });
  registerIpcHandler('db:saveViewSpec', ipcSchemas['db:saveViewSpec'], async ({ dbId, view }) => {
    const entry = databases.getSpecById(dbId);
    if (!entry) throw new Error('Database not found');
    const idx = entry.spec.views.findIndex((v) => v.id === view.id);
    if (idx >= 0) entry.spec.views[idx] = view;
    else entry.spec.views.push(view);
    await vault.writeDatabaseFile(entry.relPath, databases.serializeDatabaseYaml(entry.spec));
  });
  registerIpcHandler('db:saveColumnSchema', ipcSchemas['db:saveColumnSchema'], async ({ dbId, columns }) => {
    const entry = databases.getSpecById(dbId);
    if (!entry) throw new Error('Database not found');
    entry.spec.columns = columns;
    await vault.writeDatabaseFile(entry.relPath, databases.serializeDatabaseYaml(entry.spec));
  });
  registerIpcHandler('db:runAutofill', ipcSchemas['db:runAutofill'], ({ dbId, columnId, noteRelPaths, onlyStale }) =>
    ai.runDatabaseAutofill(dbId, columnId, onlyStale, noteRelPaths),
  );
  registerIpcHandler('db:proposeAutoOrganize', ipcSchemas['db:proposeAutoOrganize'], ({ dbId }) =>
    ai.proposeAutoOrganize(dbId),
  );
  registerIpcHandler('db:applyAutoOrganize', ipcSchemas['db:applyAutoOrganize'], async ({ dbId, accepted }) => {
    const entry = databases.getSpecById(dbId);
    if (!entry) throw new Error('Database not found');
    let count = 0;
    for (const item of accepted) {
      const fmPatch: Record<string, unknown> = {};
      for (const [colId, val] of Object.entries(item.patch)) {
        const col = entry.spec.columns.find((c) => c.id === colId);
        fmPatch[col?.property ?? colId] = val;
      }
      await vault.patchFrontmatter(item.noteRelPath, fmPatch);
      count++;
    }
    return { updatedCount: count };
  });

  // --- ai:* ---
  registerIpcHandler('ai:getStatus', ipcSchemas['ai:getStatus'], () => ai.getStatus());
  registerIpcHandler('ai:getOrCreateThread', ipcSchemas['ai:getOrCreateThread'], (req) => ai.getOrCreateThread(req));
  registerIpcHandler('ai:sendMessage', ipcSchemas['ai:sendMessage'], (req) => ai.sendMessage(req));
  registerIpcHandler('ai:startInlineEdit', ipcSchemas['ai:startInlineEdit'], (req) => ai.startInlineEdit(req));
  registerIpcHandler('ai:askVaultInstant', ipcSchemas['ai:askVaultInstant'], ({ query }) => ai.askVaultInstant(query));
  registerIpcHandler('ai:generateDailyBriefing', ipcSchemas['ai:generateDailyBriefing'], ({ date, force }) =>
    ai.generateDailyBriefing(date, force),
  );
  registerIpcHandler('ai:setBriefingCollapsed', ipcSchemas['ai:setBriefingCollapsed'], async ({ date, collapsed }) => {
    await index.setBriefingCollapsed(date, collapsed);
  });
  registerIpcHandler('ai:cancelStream', ipcSchemas['ai:cancelStream'], ({ streamId }) => {
    ai.cancelStream(streamId);
  });
  registerIpcHandler('ai:updateAnchorState', ipcSchemas['ai:updateAnchorState'], ({ anchorId, state }) => {
    ai.updateAnchorState(anchorId, state);
  });

  // --- settings:* ---
  registerIpcHandler('settings:get', ipcSchemas['settings:get'], () => settings.get());
  registerIpcHandler('settings:update', ipcSchemas['settings:update'], async (patch) => {
    const updated = await settings.update(patch);
    if (patch.privacy?.privateFolders) {
      await vault.updatePrivateFolders(patch.privacy.privateFolders);
    }
    ai.scheduleBackgroundEmbedding(false);
    events.send('settings:changed', updated);
    events.send('ai:status-changed', await ai.getStatus());
    return updated;
  });
  registerIpcHandler('settings:updateProvider', ipcSchemas['settings:updateProvider'], async ({ id, config, apiKey }) => {
    const updated = await settings.updateProvider(id, config, apiKey);
    events.send('settings:changed', updated);
    events.send('ai:status-changed', await ai.getStatus());
    ai.scheduleBackgroundEmbedding(false);
    return updated;
  });
  registerIpcHandler('settings:testProvider', ipcSchemas['settings:testProvider'], ({ id }) => ai.testProvider(id));

  // --- app:* ---
  registerIpcHandler('app:getInfo', ipcSchemas['app:getInfo'], () => ({
    version: app.getVersion(),
    platform: process.platform as 'win32' | 'darwin' | 'linux',
    arch: process.arch,
  }));
  registerIpcHandler('app:revealInFileManager', ipcSchemas['app:revealInFileManager'], async ({ relPath }) => {
    const root = vault.getRoot();
    if (!root) throw new Error('Vault not open');
    const abs = await assertInsideVaultReal(root, relPath);
    shell.showItemInFolder(abs);
  });
  registerIpcHandler('app:openExternal', ipcSchemas['app:openExternal'], async ({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      await shell.openExternal(url);
    }
  });
}
