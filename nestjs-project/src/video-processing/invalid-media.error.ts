/**
 * The uploaded object is not a usable video (no video stream / duration).
 * Retrying cannot fix it — the processor turns it into an unrecoverable job
 * failure. Worker-only: never reaches an HTTP response.
 */
export class InvalidMediaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidMediaError';
  }
}
