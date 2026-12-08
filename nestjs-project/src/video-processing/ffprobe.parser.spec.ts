import { InvalidMediaError } from './invalid-media.error';
import { parseProbeOutput } from './ffprobe.parser';

function buildProbeOutput(overrides: Record<string, unknown> = {}): {
  streams: Record<string, unknown>[];
  format: Record<string, unknown>;
} {
  return {
    streams: [
      {
        codec_type: 'video',
        codec_name: 'h264',
        width: 1920,
        height: 1080,
        avg_frame_rate: '30000/1001',
        r_frame_rate: '30000/1001',
        duration: '12.480000',
      },
      { codec_type: 'audio', codec_name: 'aac' },
    ],
    format: {
      format_name: 'mov,mp4,m4a,3gp,3g2,mj2',
      duration: '12.500000',
      bit_rate: '4500000',
    },
    ...overrides,
  };
}

describe('parseProbeOutput', () => {
  it('should extract duration from the container format', () => {
    expect(parseProbeOutput(buildProbeOutput()).durationSeconds).toBe(12.5);
  });

  it('should extract video and audio metadata', () => {
    expect(parseProbeOutput(buildProbeOutput()).metadata).toEqual({
      width: 1920,
      height: 1080,
      video_codec: 'h264',
      audio_codec: 'aac',
      format_name: 'mov,mp4,m4a,3gp,3g2,mj2',
      bit_rate: 4500000,
      frame_rate: 29.97,
    });
  });

  it('should fall back to the video stream duration', () => {
    const output = buildProbeOutput({ format: { format_name: 'webm' } });

    expect(parseProbeOutput(output).durationSeconds).toBe(12.48);
  });

  it('should leave audio_codec null for a silent video', () => {
    const output = buildProbeOutput();
    output.streams = [output.streams[0]];

    expect(parseProbeOutput(output).metadata.audio_codec).toBeNull();
  });

  it('should leave frame_rate null for an invalid fraction', () => {
    const output = buildProbeOutput();
    output.streams[0] = {
      ...output.streams[0],
      avg_frame_rate: '0/0',
      r_frame_rate: '0/0',
    };

    expect(parseProbeOutput(output).metadata.frame_rate).toBeNull();
  });

  it('should throw InvalidMediaError when there is no video stream', () => {
    const output = buildProbeOutput({
      streams: [{ codec_type: 'audio', codec_name: 'mp3' }],
    });

    expect(() => parseProbeOutput(output)).toThrow(InvalidMediaError);
  });

  it('should throw InvalidMediaError when the duration is unknown', () => {
    const output = buildProbeOutput({ format: {} });
    output.streams[0] = { ...output.streams[0], duration: undefined };

    expect(() => parseProbeOutput(output)).toThrow(InvalidMediaError);
  });
});
