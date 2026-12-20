import { app, BrowserWindow } from 'electron';
import { createMainWindow } from './window';
import { installAppMenu } from './menu';
import { registerAssetProtocolHandler, registerAssetScheme } from './protocol';
import { EventBroadcaster } from './events';
import { IndexClient } from './index/IndexClient';
import { DatabaseService } from './db/DatabaseService';
import { VaultManager } from './vault/VaultManager';
import { SecretStore } from './settings/secrets';
import { SettingsStore } from './settings/SettingsStore';
import { AIService } from './ai/AIService';
import { registerAllIpcHandlers } from './ipc/registerAll';
import { createLogger } from './util/logger';

const log = createLogger('main');

registerAssetScheme();

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  let mainWindow: BrowserWindow | null = null;
  const events = new EventBroadcaster();
  const secrets = new SecretStore();
  const settings = new SettingsStore(secrets);
  const index = new IndexClient();
  const databases = new DatabaseService(index);
  const vault = new VaultManager(index, databases);
  const ai = new AIService(settings, secrets, index, databases, vault);

  index.setProgressListener((info) => {
    events.send('index:progress', info);
  });

  vault.setOnBeforeClose(() => {
    ai.resetVaultJobs();
  });

  vault.setEvents({
    onVaultChanged: (changes) => {
      events.send('vault:changed', { changes });
    },
    onIndexUpdated: (affectedPathKeys) => {
      const counts = index.getCounts();
      events.send('index:updated', {
        affectedPathKeys,
        noteCount: counts.noteCount,
        tagsChanged: true,
        graphChanged: true,
      });
    },
  });

  ai.setEmitter({
    delta: (streamId, textDelta) => events.sendStreamDelta(streamId, textDelta),
    citations: (streamId, citations) => {
      events.flushDeltas(streamId);
      events.send('ai:stream', { streamId, type: 'citations', citations });
    },
    spotlight: (streamId, anchorId, spotlight) => {
      events.flushDeltas(streamId);
      events.send('ai:stream', { streamId, type: 'spotlight', anchorId, spotlight });
    },
    done: (streamId, fullText, messageId) => {
      events.flushDeltas(streamId);
      events.send('ai:stream', { streamId, type: 'done', fullText, messageId });
    },
    error: (streamId, error) => {
      events.flushDeltas(streamId);
      events.send('ai:stream', { streamId, type: 'error', error });
    },
    statusChanged: (status) => events.send('ai:status-changed', status),
    autofillProgress: (payload) => events.send('db:autofill-progress', payload),
  });

  app.whenReady().then(async () => {
    registerAssetProtocolHandler(() => vault.getRoot());
    await settings.load();
    registerAllIpcHandlers({
      vault,
      index,
      databases,
      ai,
      settings,
      events,
      getWindow: () => mainWindow,
    });
    installAppMenu(() => mainWindow);
    // Optional auto-open vault via CLI arg (must run BEFORE createMainWindow so vault:getCurrent sees it immediately)
    const vaultArg = process.argv.find((a) => a.startsWith('--vault='));
    if (vaultArg) {
      const target = vaultArg.slice('--vault='.length);
      try {
        const opened = await vault.openVault(target);
        await settings.recordRecentVault(opened.vault.rootPath, opened.vault.name);
        ai.loadActiveVectors();
        ai.scheduleBackgroundEmbedding(false);
      } catch (e) {
        log.error('Failed opening --vault argument:', e);
      }
    }

    mainWindow = createMainWindow();
    events.setWindow(mainWindow);

    mainWindow.on('closed', () => {
      mainWindow = null;
      events.setWindow(null);
    });

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        mainWindow = createMainWindow();
        events.setWindow(mainWindow);
      }
    });
  });

  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  let isQuitting = false;
  app.on('before-quit', (e) => {
    if (isQuitting) return;
    e.preventDefault();
    void (async () => {
      try {
        if (mainWindow && !mainWindow.isDestroyed()) {
          events.send('app:menu-command', { commandId: 'app.flushBeforeQuit' });
          await new Promise<void>((r) => setTimeout(r, 200));
        }
        await vault.close();
      } catch (err) {
        log.error('Error during before-quit cleanup:', err);
      } finally {
        isQuitting = true;
        app.quit();
      }
    })();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
