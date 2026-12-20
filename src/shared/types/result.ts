export type FolioErrorCode =
  | 'VALIDATION_ERROR'
  | 'VAULT_NOT_OPEN'
  | 'OUTSIDE_VAULT'
  | 'NOT_FOUND'
  | 'ALREADY_EXISTS'
  | 'WRITE_CONFLICT'
  | 'FS_LOCKED'
  | 'FS_IO_ERROR'
  | 'DB_CORRUPT'
  | 'YAML_PARSE_ERROR'
  | 'AI_NOT_CONFIGURED'
  | 'AI_OFFLINE'
  | 'AI_AUTH_ERROR'
  | 'AI_RATE_LIMITED'
  | 'AI_PROVIDER_ERROR'
  | 'AI_PRIVACY_BLOCKED'
  | 'CANCELLED';

export interface FolioError {
  code: FolioErrorCode;
  message: string;
  retryable: boolean;
  details?: Record<string, unknown>;
}

export type Result<T> = { ok: true; data: T } | { ok: false; error: FolioError };
export type Unsubscribe = () => void;

export function ok<T>(data: T): Result<T> {
  return { ok: true, data };
}

export function err<T = never>(
  code: FolioErrorCode,
  message: string,
  retryable = false,
  details?: Record<string, unknown>,
): Result<T> {
  return { ok: false, error: { code, message, retryable, details } };
}
