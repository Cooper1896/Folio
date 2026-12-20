export interface RetryOptions {
  retries: number;
  delaysMs: number[];
  isRetryable: (err: unknown) => boolean;
}

export async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function retryAsync<T>(fn: () => Promise<T>, options: RetryOptions): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= options.retries || !options.isRetryable(err)) {
        throw err;
      }
      const baseDelay = options.delaysMs[Math.min(attempt, options.delaysMs.length - 1)] ?? 50;
      const jitter = Math.floor(Math.random() * Math.max(5, Math.floor(baseDelay * 0.25)));
      attempt++;
      await sleep(baseDelay + jitter);
    }
  }
}
