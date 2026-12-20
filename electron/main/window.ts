import fs from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, screen } from 'electron';
import { hardenWindow } from './security';

interface WindowState {
  x?: number;
  y?: number;
  width: number;
  height: number;
  isMaximized: boolean;
}

function getStateFilePath(): string {
  return path.join(app.getPath('userData'), 'window-state.json');
}

function loadWindowState(): WindowState {
  const workArea = screen.getPrimaryDisplay().workArea;
  const fallbackWidth = Math.min(1440, Math.max(1080, workArea.width - 60));
  const fallbackHeight = Math.min(920, Math.max(720, workArea.height - 60));

  try {
    const raw = fs.readFileSync(getStateFilePath(), 'utf8');
    const parsed = JSON.parse(raw) as Partial<WindowState>;
    const width =
      typeof parsed.width === 'number' && Number.isFinite(parsed.width)
        ? Math.max(960, Math.min(parsed.width, workArea.width))
        : fallbackWidth;
    const height =
      typeof parsed.height === 'number' && Number.isFinite(parsed.height)
        ? Math.max(640, Math.min(parsed.height, workArea.height))
        : fallbackHeight;
    const isMaximized = Boolean(parsed.isMaximized);

    if (
      typeof parsed.x === 'number' &&
      Number.isFinite(parsed.x) &&
      typeof parsed.y === 'number' &&
      Number.isFinite(parsed.y)
    ) {
      const targetDisplay = screen.getDisplayMatching({
        x: Math.round(parsed.x),
        y: Math.round(parsed.y),
        width: Math.round(width),
        height: Math.round(height),
      });
      const wa = targetDisplay.workArea;
      const overlapX = Math.max(0, Math.min(parsed.x + width, wa.x + wa.width) - Math.max(parsed.x, wa.x));
      const overlapY = Math.max(0, Math.min(parsed.y + height, wa.y + wa.height) - Math.max(parsed.y, wa.y));
      if (overlapX >= 100 && overlapY >= 60) {
        return {
          x: Math.round(parsed.x),
          y: Math.round(parsed.y),
          width: Math.min(Math.round(width), wa.width),
          height: Math.min(Math.round(height), wa.height),
          isMaximized,
        };
      }
    }

    return { width: Math.round(width), height: Math.round(height), isMaximized };
  } catch {
    return { width: fallbackWidth, height: fallbackHeight, isMaximized: false };
  }
}

function saveWindowStateSync(state: WindowState): void {
  try {
    const filePath = getStateFilePath();
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(state, null, 2), 'utf8');
  } catch {
    // ignore persistence errors
  }
}

export function createMainWindow(): BrowserWindow {
  const initialState = loadWindowState();
  const isMac = process.platform === 'darwin';
  const isWin = process.platform === 'win32';

  const win = new BrowserWindow({
    ...(initialState.x !== undefined && initialState.y !== undefined
      ? { x: initialState.x, y: initialState.y }
      : {}),
    width: initialState.width,
    height: initialState.height,
    minWidth: 960,
    minHeight: 640,
    show: false,
    backgroundColor: '#FFFFFF',
    title: 'Folio',
    titleBarStyle: isMac ? 'hiddenInset' : isWin ? 'hidden' : 'default',
    ...(isMac ? { trafficLightPosition: { x: 16, y: 14 } } : {}),
    ...(isWin
      ? {
          titleBarOverlay: {
            color: '#F8F9FA',
            symbolColor: '#111827',
            height: 44,
          },
        }
      : {}),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
    },
  });

  hardenWindow(win);

  let lastNormalBounds = {
    x: initialState.x,
    y: initialState.y,
    width: initialState.width,
    height: initialState.height,
  };
  let saveTimer: NodeJS.Timeout | null = null;

  const captureState = (): WindowState => {
    const maximized = win.isMaximized();
    if (!maximized && !win.isMinimized()) {
      const b = win.getBounds();
      lastNormalBounds = { x: b.x, y: b.y, width: b.width, height: b.height };
    }
    return {
      x: lastNormalBounds.x,
      y: lastNormalBounds.y,
      width: lastNormalBounds.width,
      height: lastNormalBounds.height,
      isMaximized: maximized,
    };
  };

  const scheduleSave = () => {
    if (win.isDestroyed()) return;
    captureState();
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      if (!win.isDestroyed()) {
        saveWindowStateSync(captureState());
      }
    }, 300);
  };

  win.on('resize', scheduleSave);
  win.on('move', scheduleSave);
  win.on('maximize', scheduleSave);
  win.on('unmaximize', scheduleSave);
  win.on('close', () => {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    saveWindowStateSync(captureState());
  });

  win.once('ready-to-show', () => {
    if (initialState.isMaximized) {
      win.maximize();
    }
    win.show();
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void win.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  return win;
}
