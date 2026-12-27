import { useEffect } from 'react';
import { titleFromPath, useFolioStore } from '@renderer/store';
import { getApi } from '@renderer/lib/api';

function renameTabId(id: string, kind: string, oldRelPath: string, newRelPath: string): string {
  if (kind === 'note' && id === `tab:${oldRelPath}`) return `tab:${newRelPath}`;
  if (kind === 'database' && id === `tab:db:${oldRelPath}`) return `tab:db:${newRelPath}`;
  if (kind === 'spotlight' && id === `tab:spotlight:${oldRelPath}`) return `tab:spotlight:${newRelPath}`;
  return id;
}

export function useVaultEvents(): void {
  useEffect(() => {
    const api = getApi();
    const unsubs = [
      api.events.on('vault:changed', ({ changes }) => {
        const reloadNotes: string[] = [];
        const flushNotes: string[] = [];
        const reloadDbs: string[] = [];
        let shouldPersist = false;

        useFolioStore.setState((s) => {
          s.vaultVersion += 1;

          for (const c of changes) {
            if (c.kind === 'rename') {
              shouldPersist = true;
              const idMap = new Map<string, string>();
              for (const tab of s.tabs) {
                const prevId = tab.id;
                if (tab.targetPath === c.oldRelPath) {
                  tab.targetPath = c.newRelPath;
                  if (tab.kind === 'note' || tab.kind === 'database') {
                    tab.title = titleFromPath(c.newRelPath);
                  }
                  const nextId = renameTabId(tab.id, tab.kind, c.oldRelPath, c.newRelPath);
                  if (nextId !== prevId) {
                    idMap.set(prevId, nextId);
                    tab.id = nextId;
                  }
                }
                if (tab.secondaryPath === c.oldRelPath) {
                  tab.secondaryPath = c.newRelPath;
                }
              }
              if (s.activeTabId && idMap.has(s.activeTabId)) {
                s.activeTabId = idMap.get(s.activeTabId)!;
              }
              s.navBackStack = s.navBackStack.map((id) => idMap.get(id) ?? id);
              s.navForwardStack = s.navForwardStack.map((id) => idMap.get(id) ?? id);

              if (c.entryKind === 'note') {
                const existingDoc = s.docsByPath[c.oldRelPath];
                if (existingDoc) {
                  delete s.docsByPath[c.oldRelPath];
                  existingDoc.doc.relPath = c.newRelPath;
                  existingDoc.doc.pathKey = c.newPathKey;
                  // D-1 (Option A): the filename is the truth, so keep the in-memory
                  // document in step with the frontmatter title the main process synced.
                  existingDoc.doc.title = titleFromPath(c.newRelPath);
                  if (existingDoc.doc.rawFrontmatter.trim()) {
                    existingDoc.doc.frontmatter.title = existingDoc.doc.title;
                  }
                  s.docsByPath[c.newRelPath] = existingDoc;
                  if (!existingDoc.isDirty) {
                    reloadNotes.push(c.newRelPath);
                  }
                }
                s.mountedEditorLru = s.mountedEditorLru.map((p) => (p === c.oldRelPath ? c.newRelPath : p));
                if (s.spotlight.noteRelPath === c.oldRelPath) s.spotlight.noteRelPath = c.newRelPath;
                if (s.inlineEdit.noteRelPath === c.oldRelPath) s.inlineEdit.noteRelPath = c.newRelPath;
                for (const t of Object.values(s.threadsById)) {
                  if (t.noteRelPath === c.oldRelPath) t.noteRelPath = c.newRelPath;
                  if (t.secondaryRelPath === c.oldRelPath) t.secondaryRelPath = c.newRelPath;
                }
              } else if (c.entryKind === 'database') {
                const db = s.databasesByPath[c.oldRelPath];
                if (db) {
                  delete s.databasesByPath[c.oldRelPath];
                  db.relPath = c.newRelPath;
                  s.databasesByPath[c.newRelPath] = db;
                  reloadDbs.push(c.newRelPath);
                }
                if (s.activeViewIdByDb[c.oldRelPath]) {
                  s.activeViewIdByDb[c.newRelPath] = s.activeViewIdByDb[c.oldRelPath];
                  delete s.activeViewIdByDb[c.oldRelPath];
                }
                if (s.runtimeFiltersByDb[c.oldRelPath]) {
                  s.runtimeFiltersByDb[c.newRelPath] = s.runtimeFiltersByDb[c.oldRelPath];
                  delete s.runtimeFiltersByDb[c.oldRelPath];
                }
                if (s.runtimeSortsByDb[c.oldRelPath]) {
                  s.runtimeSortsByDb[c.newRelPath] = s.runtimeSortsByDb[c.oldRelPath];
                  delete s.runtimeSortsByDb[c.oldRelPath];
                }
              }
            } else if (c.kind === 'unlink') {
              if (c.entryKind === 'note') {
                const existingDoc = s.docsByPath[c.relPath];
                if (existingDoc?.isDirty) {
                  existingDoc.saveState = 'error';
                } else {
                  shouldPersist = true;
                  delete s.docsByPath[c.relPath];
                  s.mountedEditorLru = s.mountedEditorLru.filter((p) => p !== c.relPath);
                  const removedIds = new Set(
                    s.tabs.filter((t) => t.targetPath === c.relPath).map((t) => t.id),
                  );
                  if (removedIds.size > 0) {
                    const prevIdx = s.tabs.findIndex((t) => t.id === s.activeTabId);
                    s.tabs = s.tabs.filter((t) => !removedIds.has(t.id));
                    if (s.activeTabId && removedIds.has(s.activeTabId)) {
                      s.activeTabId = s.tabs[prevIdx]?.id ?? s.tabs[prevIdx - 1]?.id ?? null;
                    }
                  }
                  for (const tab of s.tabs) {
                    if (tab.secondaryPath === c.relPath) tab.secondaryPath = undefined;
                  }
                  if (s.spotlight.noteRelPath === c.relPath) {
                    s.spotlight = {
                      noteRelPath: null,
                      threadId: null,
                      anchorId: null,
                      anchor: null,
                      paragraphBadge: null,
                      resolutionStatus: 'idle',
                      previewDiff: false,
                    };
                  }
                }
              } else if (c.entryKind === 'database') {
                shouldPersist = true;
                delete s.databasesByPath[c.relPath];
                const removedIds = new Set(
                  s.tabs.filter((t) => t.kind === 'database' && t.targetPath === c.relPath).map((t) => t.id),
                );
                if (removedIds.size > 0) {
                  const prevIdx = s.tabs.findIndex((t) => t.id === s.activeTabId);
                  s.tabs = s.tabs.filter((t) => !removedIds.has(t.id));
                  if (s.activeTabId && removedIds.has(s.activeTabId)) {
                    s.activeTabId = s.tabs[prevIdx]?.id ?? s.tabs[prevIdx - 1]?.id ?? null;
                  }
                }
              }
            } else if (c.kind === 'change') {
              if (c.entryKind === 'note') {
                const open = s.docsByPath[c.relPath];
                if (open) {
                  if (open.isDirty) flushNotes.push(c.relPath);
                  else reloadNotes.push(c.relPath);
                }
              } else if (c.entryKind === 'database') {
                if (s.databasesByPath[c.relPath]) {
                  reloadDbs.push(c.relPath);
                }
              }
            }
          }
        });

        const st = useFolioStore.getState();
        void st.refreshTreeAndTags();
        if (shouldPersist) st.persistWorkspace();
        for (const rp of reloadNotes) void st.loadDocument(rp);
        for (const rp of flushNotes) void st.flushSave(rp);
        for (const rp of reloadDbs) void st.loadDatabase(rp);
      }),

      api.events.on('index:progress', (info) => {
        useFolioStore.setState((s) => {
          s.indexProgress = info;
        });
      }),

      api.events.on('index:updated', ({ noteCount }) => {
        useFolioStore.setState((s) => {
          s.vaultVersion += 1;
          if (s.vault) s.vault.noteCount = noteCount;
        });
        const st = useFolioStore.getState();
        void st.refreshTreeAndTags();
        const activeTab = st.tabs.find((t) => t.id === st.activeTabId);
        if (activeTab?.kind === 'note' && activeTab.targetPath) {
          void st.refreshNoteContext(activeTab.targetPath);
        } else if (activeTab?.kind === 'database' && activeTab.targetPath) {
          void st.loadDatabase(activeTab.targetPath);
        } else if (activeTab?.kind === 'graph') {
          void st.loadGlobalGraph();
        } else if (activeTab?.kind === 'daily') {
          void st.loadDailyBundle(activeTab.dailyDate);
        }
      }),

      api.events.on('ai:status-changed', (status) => {
        useFolioStore.setState((s) => {
          s.aiStatus = status;
        });
      }),

      api.events.on('settings:changed', (settings) => {
        useFolioStore.setState((s) => {
          s.settings = settings;
        });
      }),

      api.events.on('ai:stream', (ev) => {
        useFolioStore.setState((s) => {
          let stream = s.streamsById[ev.streamId];
          if (!stream) {
            stream = { text: '', citations: [], active: true };
            s.streamsById[ev.streamId] = stream;
          }
          const meta = s.streamMetaById[ev.streamId];
          const owningThread = meta?.threadId ? s.threadsById[meta.threadId] : undefined;
          const findOwningMessage = (explicitMsgId?: string) => {
            if (!owningThread) return undefined;
            const targetId = explicitMsgId ?? meta?.messageId;
            if (targetId) {
              const byId = owningThread.messages.find((m) => m.messageId === targetId);
              if (byId) return byId;
            }
            return owningThread.messages.findLast((m) => m.role === 'assistant' && m.status === 'streaming');
          };

          if (ev.type === 'delta') {
            stream.text += ev.textDelta;
            const msg = findOwningMessage();
            if (msg) msg.content = stream.text;
          } else if (ev.type === 'citations') {
            stream.citations = ev.citations;
            const msg = findOwningMessage();
            if (msg) msg.citations = ev.citations;
          } else if (ev.type === 'spotlight') {
            const targetNote =
              owningThread?.noteRelPath ??
              s.spotlight.noteRelPath ??
              s.tabs.find((t) => t.id === s.activeTabId)?.targetPath ??
              null;
            if (targetNote) {
              s.spotlight.threadId = owningThread?.threadId ?? s.spotlight.threadId;
              s.spotlight.noteRelPath = targetNote;
              s.spotlight.anchorId = ev.anchorId;
              s.spotlight.anchor = ev.spotlight;
              s.spotlight.resolutionStatus = 'resolved';
              s.spotlight.previewDiff = false;
            }
            const msg = findOwningMessage();
            if (msg) msg.spotlight = ev.spotlight;
          } else if (ev.type === 'done') {
            stream.active = false;
            if (ev.fullText) stream.text = ev.fullText;
            const msg = findOwningMessage(ev.messageId);
            if (msg) {
              msg.status = 'done';
              if (ev.fullText) msg.content = ev.fullText;
              msg.citations = stream.citations;
            }
            if (s.daily.briefingStreamId === ev.streamId && s.daily.bundle) {
              s.daily.bundle.cachedBriefing = {
                contentMd: stream.text,
                citations: stream.citations,
                collapsed: false,
                isStale: false,
              };
            }
            delete s.streamMetaById[ev.streamId];
          } else if (ev.type === 'error') {
            stream.active = false;
            stream.error = ev.error;
            const msg = findOwningMessage();
            if (msg) {
              msg.status = 'error';
              msg.content = ev.error.message;
              msg.errorCode = ev.error.code;
            }
            delete s.streamMetaById[ev.streamId];
          }
        });
      }),

      api.events.on('db:autofill-progress', (p) => {
        useFolioStore.setState((s) => {
          const job = s.autofillJobs[p.dbId] ?? { completed: 0, total: p.total, runningCells: {} };
          job.completed = p.completed;
          job.total = p.total;
          const cellKey = `${p.noteRelPath}::${p.columnId}`;
          if (p.status === 'running') job.runningCells[cellKey] = true;
          else delete job.runningCells[cellKey];
          s.autofillJobs[p.dbId] = job;
        });
        if (p.status === 'done') {
          const st = useFolioStore.getState();
          const match = Object.values(st.databasesByPath).find((d) => d.dbId === p.dbId);
          if (match) void st.loadDatabase(match.relPath);
        }
      }),

      api.events.on('app:menu-command', ({ commandId }) => {
        const st = useFolioStore.getState();
        switch (commandId) {
          case 'note.new':
            void st.createAndOpenNote();
            break;
          case 'view.daily':
            void st.openViewTab('daily');
            break;
          case 'view.graph':
            void st.openViewTab('graph');
            break;
          case 'vault.open':
            void st.pickAndOpenVault(false);
            break;
          case 'tab.close':
            if (st.activeTabId) void st.closeTab(st.activeTabId);
            break;
          case 'nav.back':
            st.navigateHistory('back');
            break;
          case 'nav.fwd':
            st.navigateHistory('forward');
            break;
          case 'app.flushBeforeQuit':
            void st.flushAllDirty();
            break;
          case 'palette.toggle':
            if (st.palette.isOpen) st.closePalette();
            else st.openPalette('ask_ai');
            break;
          case 'sidebar.toggle':
            st.toggleLeftSidebar();
            break;
          case 'inspector.toggle':
            st.toggleRightInspector();
            break;
          case 'focus.toggle':
            st.setFocusMode(!st.focusMode);
            break;
          case 'settings.open':
            st.openSettings('ai-engine');
            break;
        }
      }),
    ];

    return () => {
      for (const u of unsubs) u();
    };
  }, []);
}
