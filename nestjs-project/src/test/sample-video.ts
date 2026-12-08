import { execFile } from 'child_process';
import { mkdtemp, readFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

export const SAMPLE_VIDEO = {
  DURATION_SECONDS: 2,
  WIDTH: 320,
  HEIGHT: 240,
  FRAME_RATE: 10,
} as const;

/**
 * Generates a real 2-second H.264/AAC MP4 with ffmpeg's test sources, so
 * processing tests exercise the actual binaries instead of fixtures.
 */
export async function generateSampleVideo(): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), 'streamtube-sample-'));
  const file = join(dir, 'sample.mp4');
  try {
    await execFileAsync('ffmpeg', [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      `testsrc=duration=${SAMPLE_VIDEO.DURATION_SECONDS}:size=${SAMPLE_VIDEO.WIDTH}x${SAMPLE_VIDEO.HEIGHT}:rate=${SAMPLE_VIDEO.FRAME_RATE}`,
      '-f',
      'lavfi',
      '-i',
      `sine=frequency=440:duration=${SAMPLE_VIDEO.DURATION_SECONDS}`,
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-shortest',
      '-movflags',
      '+faststart',
      file,
    ]);
    return await readFile(file);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** JPEG files start with the SOI marker `FF D8`. */
export function isJpeg(buffer: Buffer): boolean {
  return buffer.length > 2 && buffer[0] === 0xff && buffer[1] === 0xd8;
}
