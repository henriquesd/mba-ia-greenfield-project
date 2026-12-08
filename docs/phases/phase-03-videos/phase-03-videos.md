---
kind: phase
name: phase-03-videos
sources_mtime:
  docs/project-plan.md: "2026-04-08T14:58:57-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-07T18:00:00-03:00"
  docs/phases/phase-03-videos/context.md: "2026-12-07T18:10:00-03:00"
  docs/phases/phase-03-videos/validation.md: "2026-12-07T18:15:00-03:00"
---

# Phase 03 — Upload e Processamento de Vídeos

## Objective

Let an authenticated user upload videos of up to 10GB straight to object storage (the API only brokers the handshake), register each video as a draft on upload start, process it automatically in a separate worker container (duration/metadata via ffprobe, thumbnail via ffmpeg), and expose each video under a unique short URL with range-based streaming and download.

---

## Step Implementations

### SI-03.1 — Dependencies, Configuration Namespaces, and Docker Compose Infrastructure

**Description:** Install the queue and S3 libraries, add Redis, MinIO and the worker service to Compose, add FFmpeg to the dev image, and create the `redis`, `storage` and `videos` config namespaces. Extract the root infrastructure imports (Config, TypeORM, BullMQ) so the API and the worker boot the same way.

**Technical actions:**

- Install in `nestjs-project`: `bullmq@^5.81.6`, `@nestjs/bullmq@^11.0.5`, `@aws-sdk/client-s3@^3.1185.0`, `@aws-sdk/s3-request-presigner@^3.1185.0` (TD-01, TD-02, TD-03)
- `Dockerfile.dev`: add `ffmpeg` to the `apt install` line (TD-04, DG-1)
- `compose.yaml`: add `redis` (`redis:7-alpine`, healthcheck `redis-cli ping`), `minio` (`pgsty/minio` pinned release — `minio/minio` no longer exists on Docker Hub; API `9000`, console `9001`, root credentials from `S3_ACCESS_KEY`/`S3_SECRET_KEY`, named volume; dependents wait on `service_started`, the worker restarts until storage is reachable) and `worker` (same build as `nestjs-api`, `command: npm run start:worker`, depends on healthy `db`, `redis`, `minio`, `restart: unless-stopped`); `nestjs-api` also depends on `redis` and `minio`
- Create `src/config/redis.config.ts` (`REDIS_HOST` default `redis`, `REDIS_PORT` default `6379`), `src/config/storage.config.ts` (`S3_ENDPOINT` default `http://minio:9000`, `S3_PUBLIC_ENDPOINT` default `http://localhost:9000`, `S3_REGION` default `us-east-1`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_BUCKET` default `streamtube-videos`) and `src/config/videos.config.ts` (`VIDEO_UPLOAD_PART_SIZE_BYTES` default `104857600`, `VIDEO_UPLOAD_URL_EXPIRATION_SECONDS` default `86400`, `VIDEO_PROCESSING_ATTEMPTS` default `3`)
- Extend `src/config/env.validation.ts` and `.env.example` with all keys above
- Create `src/config/root-imports.ts` exporting the `ConfigModule.forRoot`, `TypeOrmModule.forRootAsync` and `BullModule.forRootAsync` registrations; `AppModule` spreads it
- Add npm scripts `start:worker` (`ts-node --transpile-only src/worker.ts`) and `start:worker:prod` (`node dist/worker`)

**Dependencies:** None

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/config/env.validation.integration-spec.ts` | Unit (existing file) | New storage/redis/videos keys get defaults; `S3_ACCESS_KEY` / `S3_SECRET_KEY` are required |

**Acceptance criteria:**

- `docker compose up -d` brings up `nestjs-api`, `db`, `mailpit`, `redis`, `minio` and `worker`; `redis` reports healthy and `minio` answers `GET /minio/health/live` with 200
- Starting without `S3_ACCESS_KEY` fails Joi validation

---

### SI-03.2 — Storage Module (S3/MinIO)

**Description:** Create `StorageModule` with a `StorageService` that owns every S3 call: bucket provisioning, multipart upload, presigned URLs, ranged reads and small object writes (TD-02, TD-03).

**Technical actions:**

- `src/storage/storage.constants.ts` — DI tokens `S3_CLIENT` (internal endpoint) and `S3_PRESIGN_CLIENT` (public endpoint)
- `src/storage/storage.module.ts` — factory providers for both `S3Client`s (`forcePathStyle: true`), provides/exports `StorageService`
- `src/storage/storage.service.ts`: `onModuleInit` → `ensureBucket()` (`HeadBucket`, `CreateBucket` on `NotFound`); `createMultipartUpload(key, contentType)`; `presignUploadParts(key, uploadId, partCount, expiresIn)`; `completeMultipartUpload(key, uploadId, parts)` (maps `InvalidPart`/`NoSuchUpload`/`EntityTooSmall` to `InvalidUploadPartsException`); `headObject(key)`; `getObjectStream(key, range?)`; `putObject(key, body, contentType)`; `presignInternalGetUrl(key, expiresIn)` (internal client — for the worker)

**Dependencies:** SI-03.1

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/storage/storage.service.integration-spec.ts` | Integration (real MinIO) | Bucket exists after init; multipart round-trip via presigned part URL; `headObject` size; ranged `getObjectStream` returns the exact bytes; invalid ETag → `InvalidUploadPartsException`; `putObject` + read back |

**Acceptance criteria:**

- A file uploaded through presigned part URLs is readable back byte-for-byte
- Wrong part ETags raise a domain exception, never a raw SDK error

---

### SI-03.3 — Video Entity, Migration, and Channel Relation

**Description:** Create the `Video` entity linked to `Channel` (many-to-one) and the `CreateVideos` migration (TD-05, TD-06).

**Technical actions:**

- `src/videos/entities/video.entity.ts` — table `videos` per Data Model; `VideoStatus` enum; `size_bytes` `bigint` with a number transformer; `metadata` `jsonb`
- `src/channels/entities/channel.entity.ts` — add `@OneToMany(() => Video, (video) => video.channel) videos` (both sides, no schema change)
- `src/database/migrations/<ts>-CreateVideos.ts` — enum type, table, unique index on `slug`, index on `channel_id`, FK to `channels(id)` `ON DELETE CASCADE`
- Add `Video` to every test entity array and `DELETE FROM "videos"` first in `cleanAllTables`
- Update `src/database/migrations.integration-spec.ts` for three migrations

**Dependencies:** SI-03.1

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/videos/entities/video.entity.integration-spec.ts` | Integration | Persist with defaults (`status = draft`); unique `slug`; FK to channel; `size_bytes` round-trips as number; `metadata` jsonb round-trip |
| `src/database/migrations.integration-spec.ts` | Integration | All 3 migrations apply; reverting the last drops `videos` |

**Acceptance criteria:**

- Migration creates `videos` with FK to `channels`; revert removes it cleanly

---

### SI-03.4 — Video Domain Exceptions, Slug and Range Utilities

**Description:** Add video domain exceptions to the shared catalog and the pure helpers for slug generation (TD-05) and HTTP range parsing (TD-07).

**Technical actions:**

- `src/common/exceptions/domain.exception.ts` — `VideoNotFoundException` (404), `VideoAccessDeniedException` (403), `InvalidVideoStateException` (409), `VideoNotReadyException` (409), `InvalidUploadPartsException` (400), `RangeNotSatisfiableException` (416)
- `src/videos/slug.util.ts` — `generateVideoSlug()` → 11-char base64url from `crypto.randomBytes(8)`
- `src/videos/range.util.ts` — `resolveByteRange(header, size, maxChunk)` supports `bytes=a-b`, `bytes=a-`, `bytes=-n`; open-ended ranges capped at `maxChunk`; unsatisfiable → `RangeNotSatisfiableException`

**Dependencies:** None

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/videos/slug.util.spec.ts` | Unit | Length 11, URL-safe alphabet, 1,000 draws unique |
| `src/videos/range.util.spec.ts` | Unit | All range forms, clamping, cap, malformed and out-of-bounds headers |
| `src/common/filters/domain-exception.filter.spec.ts` | Unit (existing) | New exceptions map to their status/code |

---

### SI-03.5 — Upload Initiation (draft pre-registration)

**Description:** `POST /videos` creates the draft video for the caller's channel and starts the S3 multipart upload, returning one presigned URL per part (TD-02, TD-05, TD-06).

**Technical actions:**

- `src/channels/channels.service.ts` — add `findByUserId(userId)` (channel lookup stays in the channels domain)
- `src/videos/dto/create-video.dto.ts` — `title` (1–100), `file_name` (1–255), `file_size` (int, 1..`10737418240` — the 10GB ceiling lives only in the DTO), `content_type` (matches `^video\/`)
- `src/videos/dto/upload-session-response.dto.ts`, `src/videos/dto/video-response.dto.ts` — response DTOs with `@ApiProperty`
- `src/videos/videos.service.ts` — `initiateUpload(userId, dto)`: load channel, insert draft with a unique slug (retry on `23505` up to 5 times), `createMultipartUpload`, persist `upload_id`, presign `ceil(file_size / partSize)` part URLs
- `src/videos/videos.controller.ts` — `POST /videos` (201, authenticated)
- `src/videos/videos.module.ts` registered in `AppModule`

**Dependencies:** SI-03.2, SI-03.3, SI-03.4

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/videos/videos.service.spec.ts` | Unit | Part count math; slug retry on unique violation; draft fields |
| `src/videos/videos.service.integration-spec.ts` | Integration (DB + MinIO) | Draft row persisted with `upload_id`; part URLs accept a PUT |

**Acceptance criteria:**

- The API never receives video bytes; a 10GB declaration yields ⌈10GB / part size⌉ part URLs
- Draft video exists (`status = draft`) as soon as the call returns

---

### SI-03.6 — Upload Completion and Job Enqueue

**Description:** `POST /videos/{id}/upload/complete` finalizes the multipart upload, moves the video to `processing` and enqueues the processing job (TD-01, TD-06).

**Technical actions:**

- `src/videos/videos.constants.ts` — `VIDEO_PROCESSING_QUEUE`, `PROCESS_VIDEO_JOB`, storage key builders
- `src/videos/video-processing.queue.ts` — `VideoProcessingQueue.enqueue(videoId)` with `jobId = videoId`, attempts from config, exponential backoff
- `src/videos/dto/complete-upload.dto.ts` — `parts: { part_number, etag }[]` (validated nested, ≥1)
- `VideosService.completeUpload(userId, id, dto)`: owner check (403), status must be `draft` (409), complete S3 upload, `headObject` for real size, set `processing`, clear `upload_id`, enqueue; if enqueue throws → mark `failed` and rethrow
- `VideosModule` imports `BullModule.registerQueue({ name: VIDEO_PROCESSING_QUEUE })`

**Dependencies:** SI-03.5

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/videos/videos.service.spec.ts` | Unit | Owner check, state check, enqueue-failure compensation |
| `src/videos/videos.service.integration-spec.ts` | Integration (DB + MinIO + Redis) | Status `processing`; job present in Redis with `jobId = videoId` |

---

### SI-03.7 — FFmpeg Service and Probe Parsing

**Description:** Wrap `ffprobe`/`ffmpeg` with `child_process.spawn` (TD-04).

**Technical actions:**

- `src/video-processing/ffprobe.parser.ts` — `parseProbeOutput(json)` → `{ durationSeconds, metadata: { width, height, video_codec, audio_codec, format_name, bit_rate, frame_rate } }`; throws `InvalidMediaError` when there is no video stream or duration
- `src/video-processing/ffmpeg.service.ts` — `probe(input)`; `extractFrame(input, atSeconds)` → JPEG `Buffer` (`-ss`, `-frames:v 1`, `-vf scale=1280:-2`, `image2pipe`); non-zero exit → `Error` with stderr tail

**Dependencies:** SI-03.1

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/video-processing/ffprobe.parser.spec.ts` | Unit | Parses real-shaped JSON; frame rate fraction; missing video stream → `InvalidMediaError` |
| `src/video-processing/ffmpeg.service.integration-spec.ts` | Integration (real ffmpeg) | Probes a generated 2s clip; extracts a JPEG (`FF D8` magic); non-video input rejected |

---

### SI-03.8 — Video Worker (processor + entrypoint)

**Description:** The worker consumes `process-video` jobs, extracts metadata, stores the thumbnail and updates the status; it runs as its own container (TD-04, TD-06).

**Technical actions:**

- `VideosService.markReady(id, { durationSeconds, metadata, thumbnailKey })` and `markFailed(id, reason)`; `findByIdOrFail(id)`
- `src/video-processing/video-processing.service.ts` — `process(videoId)`: require `processing`, presign internal GET, probe, grab frame at `min(duration × 0.1, 5)`, `putObject` thumbnail, `markReady`
- `src/video-processing/video-processing.processor.ts` — `@Processor(VIDEO_PROCESSING_QUEUE)` / `WorkerHost`; `InvalidMediaError` → `UnrecoverableError`; `@OnWorkerEvent('failed')` marks `failed` on the final attempt or unrecoverable errors (catch-and-log, background context)
- `src/video-processing/video-processing.module.ts`, `src/worker.module.ts`, `src/worker.ts` (`createApplicationContext`, shutdown hooks)

**Dependencies:** SI-03.6, SI-03.7

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/video-processing/video-processing.processor.spec.ts` | Unit | Final-attempt detection; unrecoverable mapping; non-final failures do not mark failed |
| `src/video-processing/video-processing.service.integration-spec.ts` | Integration (DB + MinIO + ffmpeg) | Valid clip → `ready` with duration/metadata/thumbnail in MinIO; non-video → `InvalidMediaError` |

---

### SI-03.9 — Public Video Read, Streaming, Download, and Thumbnail

**Description:** Public endpoints addressed by the unique slug (TD-05, TD-07).

**Technical actions:**

- `VideosService.findBySlug(slug)`, `openStream(slug, rangeHeader)`, `openDownload(slug)`, `openThumbnail(slug)`; media requires `ready` (409)
- Controller: `GET /videos/{slug}`, `GET /videos/{slug}/stream` (`206` + `Content-Range` + `Accept-Ranges` when ranged, `200` otherwise), `GET /videos/{slug}/download` (`Content-Disposition: attachment`), `GET /videos/{slug}/thumbnail` (`image/jpeg`) — all `@Public()`, responses via `StreamableFile`

**Dependencies:** SI-03.8

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/videos/videos.service.spec.ts` | Unit | Not-ready → 409; unknown slug → 404 |

---

### SI-03.10 — End-to-End Flow and Documentation

**Description:** Exercise the whole flow over HTTP against real Postgres, MinIO, Redis and ffmpeg, and document the module.

**Technical actions:**

- `test/videos.e2e-spec.ts` — boots `AppModule` plus an in-test `WorkerModule` context; signs presigned URLs against the internal endpoint
- Update `CLAUDE.md` (root) and `nestjs-project/CLAUDE.md` with the videos module, endpoints, queue/worker and storage
- Regenerate `nestjs-project/openapi.json` (`npm run openapi:export`)

**Dependencies:** SI-03.9

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `test/videos.e2e-spec.ts` | E2E | 401 without token; 400 over 10GB; draft on initiate; direct PUT to storage; 202 on complete; worker drives `ready`; stream `206`; download `200` attachment; thumbnail `image/jpeg`; 403 for non-owner; 409 for not-ready media; 404 unknown slug; distinct slugs; non-video upload ends `failed` |

---

### SI-03.11 — Lint Baseline (Definition of Done)

**Description:** `npm run lint` was already failing on the inherited Phase 01–02 code (typed `no-unsafe-*` rules on untyped test bodies, an untyped `any` in `channels.service.ts`, an unused import, a `Function` type). The Definition of Done requires a green lint, so this SI brings the baseline to zero errors without changing behavior.

**Technical actions:**

- `eslint.config.mjs` — override for test files only (`*.spec.ts`, `*.integration-spec.ts`, `src/test/**`, `test/**`): turn off `no-unsafe-assignment`, `no-unsafe-member-access`, `no-unsafe-call`, `no-unsafe-return` (untyped `res.body`, Joi results, jest mock internals) and `unbound-method` (`expect(mock.method)`); production code keeps every rule
- `src/channels/channels.service.ts` — reuse the typed `isPgUniqueViolationOnColumn` from `src/common/database/pg-errors.ts` (also used by `VideosService`) instead of the local `any`-based copy
- Fix remaining test-file errors (`require-await` in mock implementations, unused variables/imports) and the `Function` type in `src/test/create-test-data-source.ts`

**Dependencies:** None

**Tests:** no new tests — `npm run lint` exits with 0 errors; existing suites unchanged

---

## Technical Specifications

### Data Model

#### Video

| Column | Type | Constraints | Notes |
|--------|------|-------------|-------|
| id | uuid | PK, generated | |
| slug | varchar(11) | unique, not null | Public URL id, base64url of 8 random bytes (TD-05) |
| title | varchar(100) | not null | |
| status | enum `videos_status_enum` | not null, default `draft` | `draft`, `processing`, `ready`, `failed` (TD-06) |
| channel_id | uuid | FK → channels.id `ON DELETE CASCADE`, not null | Owner |
| original_file_name | varchar(255) | not null | As declared by the client |
| content_type | varchar(100) | not null | `video/*` |
| size_bytes | bigint | not null | Declared size, replaced by the stored size on completion |
| storage_key | varchar(255) | not null | `videos/{id}/original` |
| upload_id | varchar(255) | nullable | S3 multipart upload id while `draft` |
| thumbnail_key | varchar(255) | nullable | `videos/{id}/thumbnail.jpg` once `ready` |
| duration_seconds | double precision | nullable | From ffprobe |
| metadata | jsonb | nullable | `{ width, height, video_codec, audio_codec, format_name, bit_rate, frame_rate }` |
| failure_reason | text | nullable | Set when `failed` |
| created_at | timestamp | not null, auto | |
| updated_at | timestamp | not null, auto | |

**Relations:** Video → Channel (many-to-one via `channel_id`); Channel → Video (one-to-many).
**Indexes:** `(slug)` unique, `(channel_id)`.

#### Status lifecycle

```
draft ──(upload/complete)──▶ processing ──(worker ok)──▶ ready
                                  │
                                  └──(unrecoverable, or last attempt)──▶ failed
```

---

### API Contracts

#### POST /videos (SI-03.5)

**Request headers:** `Authorization: Bearer <access_token>`, `Content-Type: application/json`

**Request body:**
- title: string, required — 1..100 chars
- file_name: string, required — 1..255 chars
- file_size: integer, required — 1..10737418240 bytes
- content_type: string, required — must match `^video/`

**Response 201:**
- video: VideoResponse (status `draft`)
- upload: { upload_id: string, part_size: number, expires_in: number, parts: [{ part_number: number, url: string }] }

**Error responses:** 400 VALIDATION_ERROR; 401

---

#### POST /videos/{id}/upload/complete (SI-03.6)

**Request headers:** `Authorization: Bearer <access_token>`, `Content-Type: application/json`

**Request body:**
- parts: array (≥1) of { part_number: integer ≥1, etag: string non-empty }

**Response 202:** VideoResponse (status `processing`)

**Error responses:** 400 VALIDATION_ERROR / INVALID_UPLOAD_PARTS; 401; 403 VIDEO_ACCESS_DENIED; 404 VIDEO_NOT_FOUND; 409 INVALID_VIDEO_STATE

---

#### GET /videos/{slug} (SI-03.9)

**Response 200 — VideoResponse:** id, slug, title, status, channel_id, original_file_name, content_type, size_bytes, duration_seconds (nullable), metadata (nullable), has_thumbnail, failure_reason (nullable), created_at, updated_at

**Error responses:** 404 VIDEO_NOT_FOUND

---

#### GET /videos/{slug}/stream (SI-03.9)

**Request headers:** `Range: bytes=start-end` (optional)

**Response 206:** partial body; headers `Content-Range: bytes start-end/size`, `Accept-Ranges: bytes`, `Content-Length`, `Content-Type` (video content type). Open-ended ranges are capped at 10 MiB.
**Response 200:** full body when no `Range` header; `Accept-Ranges: bytes`.

**Error responses:** 404 VIDEO_NOT_FOUND; 409 VIDEO_NOT_READY; 416 RANGE_NOT_SATISFIABLE

---

#### GET /videos/{slug}/download (SI-03.9)

**Response 200:** full body; `Content-Disposition: attachment; filename="<original_file_name>"`, `Content-Length`.

**Error responses:** 404 VIDEO_NOT_FOUND; 409 VIDEO_NOT_READY

---

#### GET /videos/{slug}/thumbnail (SI-03.9)

**Response 200:** `image/jpeg` body.

**Error responses:** 404 VIDEO_NOT_FOUND; 409 VIDEO_NOT_READY

---

### Authorization Matrix

| Endpoint | Public | Authenticated | Notes |
|----------|--------|---------------|-------|
| POST /videos | | ✓ | Video created in the caller's channel |
| POST /videos/{id}/upload/complete | | ✓ | Caller must own the video's channel (403 otherwise) |
| GET /videos/{slug} | ✓ | | Anonymous watching; any status (AMB-2) |
| GET /videos/{slug}/stream | ✓ | | Only `ready` |
| GET /videos/{slug}/download | ✓ | | Only `ready` |
| GET /videos/{slug}/thumbnail | ✓ | | Only `ready` |

---

### Error Catalog

Same envelope as Phase 02: `{ statusCode, error, message }`.

| Code | HTTP | Message | Trigger |
|------|------|---------|---------|
| VIDEO_NOT_FOUND | 404 | Video not found | Unknown id or slug |
| VIDEO_ACCESS_DENIED | 403 | You do not own this video | Completing an upload of another channel's video |
| INVALID_VIDEO_STATE | 409 | Video upload is not in draft state | Completing an upload twice / after processing started |
| VIDEO_NOT_READY | 409 | Video is not ready yet | Stream/download/thumbnail while not `ready` |
| INVALID_UPLOAD_PARTS | 400 | Uploaded parts are invalid or incomplete | S3 rejects the part list (`InvalidPart`, `NoSuchUpload`, `EntityTooSmall`, `InvalidPartOrder`) |
| RANGE_NOT_SATISFIABLE | 416 | Requested range not satisfiable | Malformed or out-of-bounds `Range` |

Worker-only (not HTTP): `InvalidMediaError` — ffprobe found no video stream/duration; converted to BullMQ `UnrecoverableError`, video → `failed`.

---

### Events / Messages

#### Queue `video-processing` — job `process-video`

| Field | Value |
|-------|-------|
| Producer | `VideoProcessingQueue.enqueue` (API, on upload completion) |
| Consumer | `VideoProcessingProcessor` (worker container) |
| Transport | BullMQ on Redis (`REDIS_HOST:REDIS_PORT`) |
| Payload | `{ "videoId": "<uuid>" }` |
| Job id | `<videoId>` (idempotent enqueue) |
| Attempts | `VIDEO_PROCESSING_ATTEMPTS` (default 3), exponential backoff 5s |
| Retention | `removeOnComplete: true`, `removeOnFail: 100` |
| Success effect | `videos.status = ready`, `duration_seconds`, `metadata`, `thumbnail_key` set |
| Failure effect | Unrecoverable or last attempt → `videos.status = failed`, `failure_reason` |
| Idempotency | Processor only acts on `status = processing`; thumbnail key is deterministic (overwrite-safe) |

---

## Dependency Map

```
SI-03.1 (no deps)
├── SI-03.2
├── SI-03.3
└── SI-03.7

SI-03.4 (no deps)

SI-03.2 + SI-03.3 + SI-03.4
└── SI-03.5
    └── SI-03.6

SI-03.6 + SI-03.7
└── SI-03.8
    └── SI-03.9
        └── SI-03.10

SI-03.11 (no deps — lint baseline for the Definition of Done)
```

Linearized implementation order: SI-03.1 → SI-03.2, SI-03.3, SI-03.4, SI-03.7 (parallel) → SI-03.5 → SI-03.6 → SI-03.8 → SI-03.9 → SI-03.10 → SI-03.11

## Deliverables

- [ ] Redis, MinIO and the video worker running in Docker Compose alongside the API
- [ ] `videos` table (migration) linked to `channels`
- [ ] Upload of up to 10GB via presigned S3 multipart — the API never receives the bytes
- [ ] Draft pre-registration on upload start
- [ ] Automatic processing after upload: duration + metadata (ffprobe) and thumbnail (ffmpeg)
- [ ] Unique 11-character slug per video
- [ ] Range streaming (`206 Partial Content`) and download (`attachment`)
- [ ] Status lifecycle `draft → processing → ready | failed` persisted
- [ ] All tests pass (`docker compose exec nestjs-api npm test -- --runInBand`)
- [ ] E2E tests pass (`docker compose exec nestjs-api npm run test:e2e`)
- [ ] `npx tsc --noEmit` exits 0 and `npm run lint` passes

---

_generated with AI_
