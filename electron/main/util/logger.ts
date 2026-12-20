import { isMainThread } from 'node:worker_threads';
import { createRequire } from 'node:module';

export interface ScopedLogger {
  info(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
  debug(...args: unknown[]): void;
}

let electronLogMain: {
  transports: { file: { maxSize: number; level: string }; console: { level: string } };
  scope(name: string): ScopedLogger;
} | null = null;

if (isMainThread && process.type === 'browser') {
  try {
    const localRequire = createRequire(import.meta.url);
    const loaded = localRequire('electron-log/main');
    loaded.transports.file.maxSize = 5 * 1024 * 1024;
    loaded.transports.file.level = 'info';
    loaded.transports.console.level = process.env.NODE_ENV === 'production' ? 'warn' : 'debug';
    electronLogMain = loaded;
  } catch {
    electronLogMain = null;
  }
}

export function createLogger(scope: string): ScopedLogger {
  if (electronLogMain) {
    return electronLogMain.scope(scope);
  }
  const prefix = `[${scope}]`;
  return {
    info: (...args: unknown[]) => console.info(prefix, ...args),
    warn: (...args: unknown[]) => console.warn(prefix, ...args),
    error: (...args: unknown[]) => console.error(prefix, ...args),
    debug: (...args: unknown[]) => {
      if (process.env.NODE_ENV !== 'production') console.debug(prefix, ...args);
    },
  };
}
