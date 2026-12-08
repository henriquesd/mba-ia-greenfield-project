import { RangeNotSatisfiableException } from '../common/exceptions/domain.exception';
import { resolveByteRange } from './range.util';

const SIZE = 1000;
const MAX_CHUNK = 100;

describe('resolveByteRange', () => {
  it('should resolve a closed range', () => {
    expect(resolveByteRange('bytes=0-99', SIZE, MAX_CHUNK)).toEqual({
      start: 0,
      end: 99,
    });
  });

  it('should clamp a closed range that goes past the end of the object', () => {
    expect(resolveByteRange('bytes=900-5000', SIZE, MAX_CHUNK)).toEqual({
      start: 900,
      end: 999,
    });
  });

  it('should cap an open-ended range at maxChunk', () => {
    expect(resolveByteRange('bytes=10-', SIZE, MAX_CHUNK)).toEqual({
      start: 10,
      end: 109,
    });
  });

  it('should stop an open-ended range at the last byte', () => {
    expect(resolveByteRange('bytes=950-', SIZE, MAX_CHUNK)).toEqual({
      start: 950,
      end: 999,
    });
  });

  it('should resolve a suffix range', () => {
    expect(resolveByteRange('bytes=-200', SIZE, MAX_CHUNK)).toEqual({
      start: 800,
      end: 999,
    });
  });

  it('should clamp a suffix range larger than the object', () => {
    expect(resolveByteRange('bytes=-5000', SIZE, MAX_CHUNK)).toEqual({
      start: 0,
      end: 999,
    });
  });

  it.each([
    'bytes=1000-',
    'bytes=50-10',
    'bytes=-0',
    'bytes=-',
    'bytes=0-1,5-6',
    'items=0-10',
    'garbage',
  ])('should reject %s', (header) => {
    expect(() => resolveByteRange(header, SIZE, MAX_CHUNK)).toThrow(
      RangeNotSatisfiableException,
    );
  });

  it('should reject any range on an empty object', () => {
    expect(() => resolveByteRange('bytes=0-', 0, MAX_CHUNK)).toThrow(
      RangeNotSatisfiableException,
    );
  });
});
