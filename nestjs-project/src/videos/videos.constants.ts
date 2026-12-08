export const VIDEO_PROCESSING_QUEUE = 'video-processing';
export const PROCESS_VIDEO_JOB = 'process-video';

export const VIDEO_SLUG = {
  RANDOM_BYTES: 8,
  LENGTH: 11,
  MAX_ATTEMPTS: 5,
} as const;

export const VIDEO_STREAM = {
  /** Open-ended ranges (`bytes=N-`) are served in chunks of at most 10 MiB. */
  MAX_CHUNK_BYTES: 10 * 1024 * 1024,
} as const;

export const VIDEO_PROCESSING = {
  BACKOFF_DELAY_MS: 5000,
  KEEP_FAILED_JOBS: 100,
  INTERNAL_URL_EXPIRATION_SECONDS: 3600,
  THUMBNAIL_POSITION_RATIO: 0.1,
  THUMBNAIL_MAX_POSITION_SECONDS: 5,
  THUMBNAIL_CONTENT_TYPE: 'image/jpeg',
} as const;

export const videoStorageKeys = {
  original: (videoId: string): string => `videos/${videoId}/original`,
  thumbnail: (videoId: string): string => `videos/${videoId}/thumbnail.jpg`,
};

export interface ProcessVideoJobData {
  videoId: string;
}
