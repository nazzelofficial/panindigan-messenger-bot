/**
 * Bounds an await so a slow or wedged dependency cannot stall the reply path.
 *
 * Auxiliary work (archiving, de-duplication, prefix lookups, cooldown reads)
 * must never hold a user-visible reply hostage: Redis is configured with its
 * offline queue enabled and MongoDB allows 10s of server selection, so an
 * unreachable dependency would otherwise delay or swallow the response.
 *
 * The timeout rejects with `message`; the underlying promise keeps running and
 * its eventual settlement is already observed here, so it cannot become an
 * unhandled rejection.
 */
export async function withTimeout<T>(
  operation: Promise<T>,
  timeoutMs: number,
  message: string,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await new Promise<T>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error(message)), timeoutMs);
      timer.unref?.();
      operation.then(resolve, reject);
    });
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
