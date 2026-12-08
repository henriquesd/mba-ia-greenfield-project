import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiProduces,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import type { Response } from 'express';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { ApiErrorEnvelope } from '../common/openapi/api-error-envelope.dto';
import { CompleteUploadDto } from './dto/complete-upload.dto';
import { CreateVideoDto } from './dto/create-video.dto';
import { UploadSessionResponseDto } from './dto/upload-session-response.dto';
import { VideoResponseDto } from './dto/video-response.dto';
import { VideosService } from './videos.service';

const ERROR_SCHEMA = { $ref: getSchemaPath(ApiErrorEnvelope) };

@ApiTags('videos')
@Controller('videos')
export class VideosController {
  constructor(private readonly videosService: VideosService) {}

  @Post()
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Start a video upload',
    description:
      "Pre-registers the video as a draft in the caller's channel and opens a multipart upload. The client PUTs each part directly to storage using the returned presigned URLs (the API never receives the file), then calls POST /videos/{id}/upload/complete.",
  })
  @ApiResponse({
    status: 201,
    description: 'Draft created; upload URLs issued',
    type: UploadSessionResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Validation failed (e.g. file larger than 10GB)',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid access token' })
  async create(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateVideoDto,
  ): Promise<UploadSessionResponseDto> {
    const session = await this.videosService.initiateUpload(user.sub, dto);
    return UploadSessionResponseDto.fromSession(session);
  }

  @Post(':id/upload/complete')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Complete a video upload',
    description:
      'Assembles the uploaded parts in storage, moves the video to `processing` and enqueues the processing job (duration, metadata and thumbnail).',
  })
  @ApiResponse({
    status: 202,
    description: 'Upload completed; processing scheduled',
    type: VideoResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Validation failed or uploaded parts are invalid',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid access token' })
  @ApiResponse({
    status: 403,
    description: 'The video belongs to another channel',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 409,
    description: 'Video is not in draft state',
    schema: ERROR_SCHEMA,
  })
  async completeUpload(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CompleteUploadDto,
  ): Promise<VideoResponseDto> {
    const video = await this.videosService.completeUpload(user.sub, id, dto);
    return VideoResponseDto.fromEntity(video);
  }

  @Public()
  @Get(':slug')
  @ApiOperation({
    summary: 'Get a video',
    description:
      'Returns the video identified by its unique slug, including its processing status.',
  })
  @ApiResponse({ status: 200, description: 'Video', type: VideoResponseDto })
  @ApiResponse({
    status: 404,
    description: 'Video not found',
    schema: ERROR_SCHEMA,
  })
  async findOne(@Param('slug') slug: string): Promise<VideoResponseDto> {
    const video = await this.videosService.findBySlug(slug);
    return VideoResponseDto.fromEntity(video);
  }

  @Public()
  @Get(':slug/stream')
  @ApiOperation({
    summary: 'Stream a video',
    description:
      'Streams the video with HTTP range support: a `Range` header yields `206 Partial Content` (open-ended ranges are served in chunks of up to 10 MiB); without it the whole file is streamed.',
  })
  @ApiHeader({ name: 'Range', required: false, example: 'bytes=0-1048575' })
  @ApiProduces('video/*')
  @ApiResponse({ status: 200, description: 'Whole video (no Range header)' })
  @ApiResponse({ status: 206, description: 'Requested byte range' })
  @ApiResponse({
    status: 404,
    description: 'Video not found',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 409,
    description: 'Video is not ready yet',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 416,
    description: 'Range not satisfiable',
    schema: ERROR_SCHEMA,
  })
  async stream(
    @Param('slug') slug: string,
    @Headers('range') range: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const media = await this.videosService.openStream(slug, range);
    res.setHeader('Accept-Ranges', 'bytes');
    if (media.range) {
      res.status(HttpStatus.PARTIAL_CONTENT);
      res.setHeader(
        'Content-Range',
        `bytes ${media.range.start}-${media.range.end}/${media.range.size}`,
      );
    }
    return new StreamableFile(media.stream, {
      type: media.contentType,
      length: media.contentLength,
    });
  }

  @Public()
  @Get(':slug/download')
  @ApiOperation({
    summary: 'Download a video',
    description:
      'Sends the original video file as an attachment, using the uploaded file name.',
  })
  @ApiProduces('video/*')
  @ApiResponse({ status: 200, description: 'Video file (attachment)' })
  @ApiResponse({
    status: 404,
    description: 'Video not found',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 409,
    description: 'Video is not ready yet',
    schema: ERROR_SCHEMA,
  })
  async download(@Param('slug') slug: string): Promise<StreamableFile> {
    const media = await this.videosService.openDownload(slug);
    return new StreamableFile(media.stream, {
      type: media.contentType,
      length: media.contentLength,
      disposition: `attachment; filename="${encodeURIComponent(media.video.original_file_name)}"`,
    });
  }

  @Public()
  @Get(':slug/thumbnail')
  @ApiOperation({
    summary: 'Get a video thumbnail',
    description:
      'Returns the JPEG thumbnail generated from a frame of the video.',
  })
  @ApiProduces('image/jpeg')
  @ApiResponse({ status: 200, description: 'Thumbnail image' })
  @ApiResponse({
    status: 404,
    description: 'Video not found',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 409,
    description: 'Video is not ready yet',
    schema: ERROR_SCHEMA,
  })
  async thumbnail(@Param('slug') slug: string): Promise<StreamableFile> {
    const media = await this.videosService.openThumbnail(slug);
    return new StreamableFile(media.stream, {
      type: media.contentType,
      length: media.contentLength,
    });
  }
}
