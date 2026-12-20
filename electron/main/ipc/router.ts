import { ipcMain } from 'electron';
import type { z } from 'zod';
import type { InvokeChannel } from '@shared/ipc/channels';
import type { InvokeMap } from '@shared/ipc/contract';
import { err, ok, type FolioErrorCode, type Result } from '@shared/types/result';
import { getNodeErrorCode, toErrorMessage } from '../util/result';
import { createLogger } from '../util/logger';

import { AIProviderError } from '../ai/providers/types';
import { SecretsEncryptionUnavailableError } from '../settings/secrets';

const log = createLogger('ipc');

function mapErrorCode(e: unknown): FolioErrorCode {
  if (e instanceof AIProviderError) return e.code;
  if (e instanceof SecretsEncryptionUnavailableError) return 'AI_AUTH_ERROR';
  const msg = toErrorMessage(e);
  if (msg === 'AI_NOT_CONFIGURED') return 'AI_NOT_CONFIGURED';
  if (msg === 'AI_PRIVACY_BLOCKED') return 'AI_PRIVACY_BLOCKED';
  if (msg === 'AI_AUTH_ERROR') return 'AI_AUTH_ERROR';
  if (msg === 'AI_RATE_LIMITED') return 'AI_RATE_LIMITED';
  if (msg === 'AI_OFFLINE') return 'AI_OFFLINE';
  if (msg === 'AI_PROVIDER_ERROR') return 'AI_PROVIDER_ERROR';
  if (msg.includes('Vault not open')) return 'VAULT_NOT_OPEN';
  if (msg.includes('escapes vault root') || msg.includes('Invalid relative vault path')) return 'OUTSIDE_VAULT';
  const code = getNodeErrorCode(e);
  if (code === 'ENOENT') return 'NOT_FOUND';
  if (code === 'EEXIST') return 'ALREADY_EXISTS';
  if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') return 'FS_LOCKED';
  return 'FS_IO_ERROR';
}

export function registerIpcHandler<C extends InvokeChannel>(
  channel: C,
  schema: z.ZodTypeAny,
  handler: (req: InvokeMap[C]['req']) => Promise<InvokeMap[C]['res']> | InvokeMap[C]['res'],
): void {
  ipcMain.handle(channel, async (_event, rawPayload): Promise<Result<InvokeMap[C]['res']>> => {
    const start = performance.now();
    const parsed = schema.safeParse(rawPayload);
    if (!parsed.success) {
      return err('VALIDATION_ERROR', `Invalid IPC payload for ${channel}: ${parsed.error.message}`, false);
    }
    try {
      const data = await handler(parsed.data as InvokeMap[C]['req']);
      const elapsed = performance.now() - start;
      if (elapsed > 250) {
        log.debug(`Slow IPC ${channel}: ${elapsed.toFixed(1)}ms`);
      }
      return ok(data);
    } catch (e) {
      const code = mapErrorCode(e);
      const message = toErrorMessage(e);
      log.warn(`IPC error [${channel}] (${code}): ${message}`);
      return err(code, message, code === 'FS_LOCKED');
    }
  });
}
