import type { IpcRenderer } from 'electron';
import { EVENT_CHANNELS } from '@shared/ipc/channels';
import type { EventMap, FolioAPI } from '@shared/ipc/contract';

const ALLOWED_EVENTS = new Set<string>(EVENT_CHANNELS);

export function createFolioAPI(ipcRenderer: IpcRenderer): FolioAPI {
  const invoke = <T>(channel: string, req?: unknown): Promise<T> =>
    ipcRenderer.invoke(channel, req) as Promise<T>;

  return {
    vault: {
      open: (req) => invoke('vault:open', req),
      pickAndOpen: (req) => invoke('vault:pickAndOpen', req),
      getCurrent: () => invoke('vault:getCurrent'),
      saveWorkspace: (req) => invoke('vault:saveWorkspace', req),
      getTree: () => invoke('vault:getTree'),
      readNote: (req) => invoke('vault:readNote', req),
      writeNote: (req) => invoke('vault:writeNote', req),
      patchFrontmatter: (req) => invoke('vault:patchFrontmatter', req),
      toggleTask: (req) => invoke('vault:toggleTask', req),
      createNote: (req) => invoke('vault:createNote', req),
      createFolder: (req) => invoke('vault:createFolder', req),
      renameEntry: (req) => invoke('vault:renameEntry', req),
      trashEntry: (req) => invoke('vault:trashEntry', req),
      saveAsset: (req) => invoke('vault:saveAsset', req),
      resolveConflict: (req) => invoke('vault:resolveConflict', req),
    },
    index: {
      listNotes: (req) => invoke('index:listNotes', req),
      listTags: () => invoke('index:listTags'),
      getNoteContext: (req) => invoke('index:getNoteContext', req),
      resolveWikiLink: (req) => invoke('index:resolveWikiLink', req),
      suggestWikiTargets: (req) => invoke('index:suggestWikiTargets', req),
      search: (req) => invoke('index:search', req),
      getGlobalGraph: (req) => invoke('index:getGlobalGraph', req),
      getDailyBundle: (req) => invoke('index:getDailyBundle', req),
      rebuild: (req) => invoke('index:rebuild', req),
    },
    db: {
      list: () => invoke('db:list'),
      load: (req) => invoke('db:load', req),
      create: (req) => invoke('db:create', req),
      updateCell: (req) => invoke('db:updateCell', req),
      createEntry: (req) => invoke('db:createEntry', req),
      saveViewSpec: (req) => invoke('db:saveViewSpec', req),
      saveColumnSchema: (req) => invoke('db:saveColumnSchema', req),
      runAutofill: (req) => invoke('db:runAutofill', req),
      proposeAutoOrganize: (req) => invoke('db:proposeAutoOrganize', req),
      applyAutoOrganize: (req) => invoke('db:applyAutoOrganize', req),
    },
    ai: {
      getStatus: () => invoke('ai:getStatus'),
      getOrCreateThread: (req) => invoke('ai:getOrCreateThread', req),
      sendMessage: (req) => invoke('ai:sendMessage', req),
      startInlineEdit: (req) => invoke('ai:startInlineEdit', req),
      askVaultInstant: (req) => invoke('ai:askVaultInstant', req),
      generateDailyBriefing: (req) => invoke('ai:generateDailyBriefing', req),
      setBriefingCollapsed: (req) => invoke('ai:setBriefingCollapsed', req),
      cancelStream: (req) => invoke('ai:cancelStream', req),
      updateAnchorState: (req) => invoke('ai:updateAnchorState', req),
    },
    settings: {
      get: () => invoke('settings:get'),
      update: (req) => invoke('settings:update', req),
      updateProvider: (req) => invoke('settings:updateProvider', req),
      testProvider: (req) => invoke('settings:testProvider', req),
    },
    app: {
      getInfo: () => invoke('app:getInfo'),
      revealInFileManager: (req) => invoke('app:revealInFileManager', req),
      openExternal: (req) => invoke('app:openExternal', req),
    },
    events: {
      on<K extends keyof EventMap>(channel: K, handler: (payload: EventMap[K]) => void) {
        if (!ALLOWED_EVENTS.has(channel)) {
          throw new Error(`Disallowed IPC event channel: ${channel}`);
        }
        const listener = (_event: Electron.IpcRendererEvent, payload: EventMap[K]) => {
          handler(payload);
        };
        ipcRenderer.on(channel, listener);
        return () => {
          ipcRenderer.removeListener(channel, listener);
        };
      },
    },
  };
}
