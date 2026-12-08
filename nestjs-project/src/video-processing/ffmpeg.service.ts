import { spawn } from 'child_process';
import { Injectable } from '@nestjs/common';
import {
  parseProbeOutput,
  type FfprobeOutput,
  type ProbeResult,
} from './ffprobe.parser';
import { InvalidMediaError } from './invalid-media.error';

const STDERR_TAIL_CHARS = 2000;
const THUMBNAIL_MAX_WIDTH = 1280;

/** ffprobe/ffmpeg say this when the input is not a decodable media file. */
const INVALID_INPUT_MARKERS = [
  'Invalid data found when processing input',
  'moov atom not found',
];

export class FfmpegProcessError extends Error {
  constructor(
    command: string,
    public readonly exitCode: number | null,
    public readonly stderr: string,
  ) {
    super(`${command} exited with code ${exitCode}: ${stderr.trim()}`);
    this.name = 'FfmpegProcessError';
  }
}

function run(command: string, args: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const stdout: Buffer[] = [];
    let stderr = '';

    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-STDERR_TAIL_CHARS);
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        resolve(Buffer.concat(stdout));
      } else {
        reject(new FfmpegProcessError(command, code, stderr));
      }
    });
  });
}

function isInvalidInput(err: unknown): boolean {
  return (
    err instanceof FfmpegProcessError &&
    INVALID_INPUT_MARKERS.some((marker) => err.stderr.includes(marker))
  );
}

/**
 * Thin wrapper over the `ffprobe` / `ffmpeg` binaries. `input` can be a file
 * path or an HTTP(S) URL — ffmpeg reads URLs with range requests, so large
 * videos are never copied to local disk.
 */
@Injectable()
export class FfmpegService {
  async probe(input: string): Promise<ProbeResult> {
    let stdout: Buffer;
    try {
      stdout = await run('ffprobe', [
        '-v',
        'error',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        input,
      ]);
    } catch (err) {
      if (isInvalidInput(err)) {
        throw new InvalidMediaError('File is not a readable video');
      }
      throw err;
    }
    return parseProbeOutput(JSON.parse(stdout.toString()) as FfprobeOutput);
  }

  /** Grabs a single frame as JPEG. */
  async extractFrame(input: string, atSeconds: number): Promise<Buffer> {
    const frame = await run('ffmpeg', [
      '-v',
      'error',
      '-ss',
      atSeconds.toFixed(3),
      '-i',
      input,
      '-frames:v',
      '1',
      '-vf',
      `scale='min(${THUMBNAIL_MAX_WIDTH},iw)':-2`,
      '-f',
      'image2pipe',
      '-vcodec',
      'mjpeg',
      'pipe:1',
    ]);
    if (frame.length === 0) {
      throw new Error(`ffmpeg produced no frame at ${atSeconds}s`);
    }
    return frame;
  }
}
