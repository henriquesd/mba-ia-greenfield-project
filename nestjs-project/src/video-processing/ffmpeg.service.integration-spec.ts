import { mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { Test } from '@nestjs/testing';
import {
  generateSampleVideo,
  isJpeg,
  SAMPLE_VIDEO,
} from '../test/sample-video';
import { FfmpegService } from './ffmpeg.service';
import { InvalidMediaError } from './invalid-media.error';

describe('FfmpegService (integration — real ffmpeg)', () => {
  let ffmpeg: FfmpegService;
  let dir: string;
  let videoPath: string;
  let notAVideoPath: string;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      providers: [FfmpegService],
    }).compile();
    ffmpeg = module.get(FfmpegService);

    dir = await mkdtemp(join(tmpdir(), 'streamtube-ffmpeg-'));
    videoPath = join(dir, 'sample.mp4');
    notAVideoPath = join(dir, 'notes.mp4');
    await writeFile(videoPath, await generateSampleVideo());
    await writeFile(notAVideoPath, 'definitely not a video');
  }, 30000);

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('should probe duration and metadata of a real video', async () => {
    const result = await ffmpeg.probe(videoPath);

    expect(result.durationSeconds).toBeCloseTo(
      SAMPLE_VIDEO.DURATION_SECONDS,
      0,
    );
    expect(result.metadata).toMatchObject({
      width: SAMPLE_VIDEO.WIDTH,
      height: SAMPLE_VIDEO.HEIGHT,
      video_codec: 'h264',
      audio_codec: 'aac',
      frame_rate: SAMPLE_VIDEO.FRAME_RATE,
    });
  });

  it('should extract a JPEG frame', async () => {
    const frame = await ffmpeg.extractFrame(videoPath, 0.2);

    expect(isJpeg(frame)).toBe(true);
  });

  it('should reject a file that is not a video with InvalidMediaError', async () => {
    await expect(ffmpeg.probe(notAVideoPath)).rejects.toThrow(
      InvalidMediaError,
    );
  });
});
