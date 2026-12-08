import type { VideoMetadata } from '../videos/entities/video.entity';
import { InvalidMediaError } from './invalid-media.error';

export interface ProbeResult {
  durationSeconds: number;
  metadata: VideoMetadata;
}

interface FfprobeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  duration?: string;
}

export interface FfprobeOutput {
  streams?: FfprobeStream[];
  format?: { format_name?: string; duration?: string; bit_rate?: string };
}

function toNumber(value: string | number | undefined): number | null {
  if (value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** ffprobe reports frame rates as fractions, e.g. `30000/1001`. */
function parseFrameRate(value: string | undefined): number | null {
  if (!value) return null;
  const [num, den] = value.split('/').map(Number);
  if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0) {
    return null;
  }
  return Math.round((num / den) * 100) / 100;
}

/**
 * Turns `ffprobe -print_format json -show_format -show_streams` output into
 * the duration and metadata stored on the video.
 */
export function parseProbeOutput(output: FfprobeOutput): ProbeResult {
  const streams = output.streams ?? [];
  const video = streams.find((s) => s.codec_type === 'video');
  if (!video) {
    throw new InvalidMediaError('File has no video stream');
  }
  const audio = streams.find((s) => s.codec_type === 'audio');

  const durationSeconds =
    toNumber(output.format?.duration) ?? toNumber(video.duration);
  if (durationSeconds === null || durationSeconds <= 0) {
    throw new InvalidMediaError('Could not determine the video duration');
  }

  return {
    durationSeconds,
    metadata: {
      width: video.width ?? null,
      height: video.height ?? null,
      video_codec: video.codec_name ?? null,
      audio_codec: audio?.codec_name ?? null,
      format_name: output.format?.format_name ?? null,
      bit_rate: toNumber(output.format?.bit_rate),
      frame_rate:
        parseFrameRate(video.avg_frame_rate) ??
        parseFrameRate(video.r_frame_rate),
    },
  };
}
