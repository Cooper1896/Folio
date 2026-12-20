import type { BrowserWindow } from 'electron';
import { STREAM_BATCH_MS } from '@shared/constants';
import type { EventMap } from '@shared/ipc/contract';

export class EventBroadcaster {
  private window: BrowserWindow | null = null;
  private deltaBuffers = new Map<string, string>();
  private deltaTimer: NodeJS.Timeout | null = null;

  setWindow(win: BrowserWindow | null): void {
    this.window = win;
  }

  send<K extends keyof EventMap>(channel: K, payload: EventMap[K]): void {
    if (!this.window || this.window.isDestroyed()) return;
    this.window.webContents.send(channel, payload);
  }

  sendStreamDelta(streamId: string, textDelta: string): void {
    const prev = this.deltaBuffers.get(streamId) ?? '';
    this.deltaBuffers.set(streamId, prev + textDelta);
    if (!this.deltaTimer) {
      this.deltaTimer = setTimeout(() => {
        this.flushDeltas();
      }, STREAM_BATCH_MS);
    }
  }

  flushDeltas(onlyStreamId?: string): void {
    if (this.deltaTimer && !onlyStreamId) {
      clearTimeout(this.deltaTimer);
      this.deltaTimer = null;
    }
    if (onlyStreamId) {
      const pending = this.deltaBuffers.get(onlyStreamId);
      if (pending) {
        this.deltaBuffers.delete(onlyStreamId);
        this.send('ai:stream', { streamId: onlyStreamId, type: 'delta', textDelta: pending });
      }
      return;
    }
    for (const [id, text] of this.deltaBuffers.entries()) {
      this.send('ai:stream', { streamId: id, type: 'delta', textDelta: text });
    }
    this.deltaBuffers.clear();
  }
}
