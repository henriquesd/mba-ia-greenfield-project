import { randomBytes } from 'crypto';
import { VIDEO_SLUG } from './videos.constants';

/**
 * 8 random bytes (64 bits) encoded as base64url → 11 URL-safe characters,
 * e.g. `dQw4w9WgXcQ`. Uniqueness is enforced by the DB unique index.
 */
export function generateVideoSlug(): string {
  return randomBytes(VIDEO_SLUG.RANDOM_BYTES).toString('base64url');
}
