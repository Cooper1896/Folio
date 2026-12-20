import type { FolioError, Result } from '@shared/types/result';

export class FolioClientError extends Error {
  constructor(public readonly error: FolioError) {
    super(error.message);
    this.name = 'FolioClientError';
  }
}

export function unwrap<T>(res: Result<T>): T {
  if (!res.ok) {
    throw new FolioClientError(res.error);
  }
  return res.data;
}

export function getApi() {
  return window.folioAPI;
}
