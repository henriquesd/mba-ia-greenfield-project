import { ApiProperty } from '@nestjs/swagger';
import type { UploadSession } from '../videos.service';
import { VideoResponseDto } from './video-response.dto';

export class UploadPartUrlDto {
  @ApiProperty({ example: 1 })
  part_number: number;

  @ApiProperty({
    description: 'Presigned URL — PUT the raw part bytes here',
    example: 'http://localhost:9000/streamtube-videos/videos/…?partNumber=1',
  })
  url: string;
}

export class UploadInstructionsDto {
  @ApiProperty({ description: 'S3 multipart upload id' })
  upload_id: string;

  @ApiProperty({
    example: 104857600,
    description: 'Bytes per part (the last part may be smaller)',
  })
  part_size: number;

  @ApiProperty({
    example: 86400,
    description: 'Seconds until the part URLs expire',
  })
  expires_in: number;

  @ApiProperty({ type: [UploadPartUrlDto] })
  parts: UploadPartUrlDto[];
}

export class UploadSessionResponseDto {
  @ApiProperty({ type: VideoResponseDto })
  video: VideoResponseDto;

  @ApiProperty({ type: UploadInstructionsDto })
  upload: UploadInstructionsDto;

  static fromSession(session: UploadSession): UploadSessionResponseDto {
    const dto = new UploadSessionResponseDto();
    dto.video = VideoResponseDto.fromEntity(session.video);
    dto.upload = {
      upload_id: session.uploadId,
      part_size: session.partSize,
      expires_in: session.expiresIn,
      parts: session.parts.map((part) => ({
        part_number: part.partNumber,
        url: part.url,
      })),
    };
    return dto;
  }
}
