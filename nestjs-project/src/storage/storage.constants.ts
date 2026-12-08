/** S3 client bound to the internal endpoint (e.g. `http://minio:9000`). */
export const S3_CLIENT = Symbol('S3_CLIENT');

/**
 * S3 client bound to the public endpoint. Used only to sign URLs handed to
 * clients outside the Docker network — SigV4 signs the host header.
 */
export const S3_PRESIGN_CLIENT = Symbol('S3_PRESIGN_CLIENT');

export const S3_ERROR_NAMES = {
  NOT_FOUND: 'NotFound',
  NO_SUCH_BUCKET: 'NoSuchBucket',
  INVALID_UPLOAD_PARTS: [
    'InvalidPart',
    'InvalidPartOrder',
    'NoSuchUpload',
    'EntityTooSmall',
  ],
} as const;
