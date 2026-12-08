import { ApiProperty } from '@nestjs/swagger';
import { Video, VideoStatus } from '../entities/video.entity';
import type { VideoMetadata } from '../entities/video.entity';

export class VideoMetadataDto implements VideoMetadata {
  @ApiProperty({ nullable: true, example: 1920 })
  width: number | null;

  @ApiProperty({ nullable: true, example: 1080 })
  height: number | null;

  @ApiProperty({ nullable: true, example: 'h264' })
  video_codec: string | null;

  @ApiProperty({ nullable: true, example: 'aac' })
  audio_codec: string | null;

  @ApiProperty({ nullable: true, example: 'mov,mp4,m4a,3gp,3g2,mj2' })
  format_name: string | null;

  @ApiProperty({ nullable: true, example: 4500000 })
  bit_rate: number | null;

  @ApiProperty({ nullable: true, example: 29.97 })
  frame_rate: number | null;
}

export class VideoResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'dQw4w9WgXcQ', description: 'Unique public URL id' })
  slug: string;

  @ApiProperty({ example: 'My first video' })
  title: string;

  @ApiProperty({ enum: VideoStatus, example: VideoStatus.READY })
  status: VideoStatus;

  @ApiProperty({ format: 'uuid' })
  channel_id: string;

  @ApiProperty({ example: 'clip.mp4' })
  original_file_name: string;

  @ApiProperty({ example: 'video/mp4' })
  content_type: string;

  @ApiProperty({ example: 10485760 })
  size_bytes: number;

  @ApiProperty({ nullable: true, example: 12.5 })
  duration_seconds: number | null;

  @ApiProperty({ type: VideoMetadataDto, nullable: true })
  metadata: VideoMetadataDto | null;

  @ApiProperty({ example: true })
  has_thumbnail: boolean;

  @ApiProperty({ nullable: true, example: null })
  failure_reason: string | null;

  @ApiProperty()
  created_at: Date;

  @ApiProperty()
  updated_at: Date;

  static fromEntity(video: Video): VideoResponseDto {
    const dto = new VideoResponseDto();
    dto.id = video.id;
    dto.slug = video.slug;
    dto.title = video.title;
    dto.status = video.status;
    dto.channel_id = video.channel_id;
    dto.original_file_name = video.original_file_name;
    dto.content_type = video.content_type;
    dto.size_bytes = video.size_bytes;
    dto.duration_seconds = video.duration_seconds;
    dto.metadata = video.metadata;
    dto.has_thumbnail = video.thumbnail_key !== null;
    dto.failure_reason = video.failure_reason;
    dto.created_at = video.created_at;
    dto.updated_at = video.updated_at;
    return dto;
  }
}
