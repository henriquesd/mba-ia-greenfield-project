import {
  IsInt,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

/** 10GB — the platform's upload ceiling (Fase 03). */
export const MAX_VIDEO_FILE_SIZE_BYTES = 10737418240;

export class CreateVideoDto {
  /** Video title shown to viewers. */
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  title: string;

  /** Original file name, used for the download file name. */
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  file_name: string;

  /** File size in bytes (max 10GB). Drives the number of upload parts. */
  @IsInt()
  @Min(1)
  @Max(MAX_VIDEO_FILE_SIZE_BYTES)
  file_size: number;

  /** MIME type of the file; must be a `video/*` type. */
  @IsString()
  @Matches(/^video\/[\w.+-]+$/)
  content_type: string;
}
