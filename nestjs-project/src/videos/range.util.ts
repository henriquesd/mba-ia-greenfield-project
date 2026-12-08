import { RangeNotSatisfiableException } from '../common/exceptions/domain.exception';

export interface ByteRange {
  start: number;
  end: number;
}

const RANGE_PATTERN = /^bytes=(\d*)-(\d*)$/;

/**
 * Resolves a single-range `Range` header against an object of `size` bytes.
 * Supports `bytes=a-b`, `bytes=a-` and `bytes=-n`; open-ended ranges are
 * capped at `maxChunk` bytes so a player never pulls the whole file at once.
 */
export function resolveByteRange(
  header: string,
  size: number,
  maxChunk: number,
): ByteRange {
  const match = RANGE_PATTERN.exec(header.trim());
  if (!match || size === 0) {
    throw new RangeNotSatisfiableException();
  }

  const [, rawStart, rawEnd] = match;
  if (rawStart === '' && rawEnd === '') {
    throw new RangeNotSatisfiableException();
  }

  if (rawStart === '') {
    const suffixLength = parseInt(rawEnd, 10);
    if (suffixLength === 0) {
      throw new RangeNotSatisfiableException();
    }
    return { start: Math.max(size - suffixLength, 0), end: size - 1 };
  }

  const start = parseInt(rawStart, 10);
  if (start >= size) {
    throw new RangeNotSatisfiableException();
  }

  if (rawEnd === '') {
    return { start, end: Math.min(start + maxChunk, size) - 1 };
  }

  const end = parseInt(rawEnd, 10);
  if (end < start) {
    throw new RangeNotSatisfiableException();
  }
  return { start, end: Math.min(end, size - 1) };
}
