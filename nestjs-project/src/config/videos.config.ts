import { registerAs } from '@nestjs/config';

export default registerAs('videos', () => ({
  uploadPartSizeBytes: parseInt(
    process.env.VIDEO_UPLOAD_PART_SIZE_BYTES || '104857600',
    10,
  ),
  uploadUrlExpirationSeconds: parseInt(
    process.env.VIDEO_UPLOAD_URL_EXPIRATION_SECONDS || '86400',
    10,
  ),
  processingAttempts: parseInt(
    process.env.VIDEO_PROCESSING_ATTEMPTS || '3',
    10,
  ),
}));
