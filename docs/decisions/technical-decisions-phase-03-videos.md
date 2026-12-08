---
scope_type: phase
related_phases: [3]
status: decided
date: 2026-12-07
scope_description: "Backend foundation for video upload and processing: queue technology, 10GB upload strategy, object storage usage, video worker runtime and FFmpeg integration, unique video URL, streaming/download delivery, and the video status lifecycle with failure handling."
---

# Technical Decisions — Phase 03: Upload e Processamento de Vídeos

_Subprojects in scope:_

- `nestjs-project/` — delivers the videos module (upload initiation/completion, metadata, streaming, download, thumbnail), the object-storage integration, the queue producer and the video worker (same codebase, separate container).
- `next-frontend/` — no open decision in this document: the video UI is explicitly out of scope for this phase (backend-only challenge). The upload handshake contract (TD-02) is still marked `Cross-layer` because a future frontend phase will consume it.

---

## TD-01: Background Queue Technology

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas)

**Context:** `docs/project-plan.md` and the C4 diagram list the message queue as "TBD". Video processing (ffprobe + thumbnail extraction over files up to 10GB) cannot run inside the HTTP request, so the API must hand work to a separate consumer with retries and failure visibility. This is the main stack choice of the phase and it adds a new container to `compose.yaml`.

**Options:**

### Option A: BullMQ on Redis (`bullmq` + `@nestjs/bullmq`)
- Redis-backed job queue with first-party NestJS integration (`BullModule`, `@Processor`, `WorkerHost`, `@InjectQueue`). Jobs carry attempts, exponential backoff, removal policies and lifecycle events.
- **Pros:** Official Nest recipe — DI, config injection and worker events integrate with the existing module pattern. Built-in retry/backoff/`UnrecoverableError`. Redis is a single light container. Worker concurrency and job inspection are trivial.
- **Cons:** Adds Redis to the stack (new service to run/monitor). Persistence depends on Redis AOF/RDB settings. Not a general-purpose message broker (no fan-out routing).

### Option B: RabbitMQ (`amqplib` / `@nestjs/microservices` RMQ transport)
- AMQP broker with durable queues, acknowledgements and dead-letter exchanges. Nest exposes it as a microservice transport.
- **Pros:** True message broker — routing, fan-out and DLX are native. Durable by design. Language-agnostic consumers.
- **Cons:** Heavier container and more operational surface. Retry with backoff must be assembled manually (DLX + TTL queues). The Nest RMQ transport is request/event oriented — job semantics (attempt count, progress) must be hand-written.

### Option C: PostgreSQL-backed queue (`pg-boss`)
- Uses the existing PostgreSQL as the job store via `SKIP LOCKED`.
- **Pros:** Zero new infrastructure; transactional enqueue in the same DB transaction as the video row.
- **Cons:** No official Nest integration. Puts queue polling load on the primary database. The challenge explicitly expects a dedicated queue service in Compose, which this option does not provide.

**Recommendation:** **Option A (BullMQ + Redis)** — it is the only option with first-party NestJS integration, it gives attempts/backoff/unrecoverable-error semantics out of the box (needed by TD-06), and Redis is the lightest dedicated queue service to add to `compose.yaml`.

**Decision:** A (BullMQ + Redis)

**Libraries:** `bullmq@^5.81.6`, `@nestjs/bullmq@^11.0.5`

**Revisions:**
- 2026-12-07 — Library pins lowered from `@nestjs/bullmq@^12` / `bullmq@^6` to `@nestjs/bullmq@^11.0.5` / `bullmq@^5.81.6`. Rationale: `@nestjs/bullmq@12` ships ESM-only (`"type": "module"`) and fails to load under the project's CommonJS build and `ts-jest`; v11 targets NestJS 11 (the installed major) and keeps the same API.

---

## TD-02: Upload Strategy for Files up to 10GB

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance", "Pré-cadastro automático do vídeo como rascunho ao iniciar o upload"

**Context:** A 10GB body streamed through the API would hold an HTTP connection and API bandwidth for the whole transfer, and any restart loses the upload. The handshake decided here is a contract between the backend and any client (future frontend), so it is decided once.

**Options:**

### Option A: Proxy upload through the API (streamed multipart/form-data)
- Client POSTs the file to the API; the API streams the body (busboy) to object storage.
- **Pros:** Single endpoint; API sees every byte (can validate on the fly).
- **Cons:** API bandwidth and connections are tied up for the entire transfer — exactly what "sem travar o sistema" forbids. No resume; a dropped connection restarts 10GB.

### Option B: Single presigned PUT URL
- API returns one presigned `PUT` URL; client uploads directly to storage.
- **Pros:** API is out of the data path; trivial client.
- **Cons:** S3 caps a single `PutObject` at **5GB** — cannot meet the 10GB requirement. No resume.

### Option C: Presigned S3 multipart upload
- API creates the draft video and calls `CreateMultipartUpload`, then returns one presigned `UploadPart` URL per part. Client PUTs parts directly to storage (parallel, retryable per part) and calls the API to `CompleteMultipartUpload` with the part ETags.
- **Pros:** API never touches the bytes. Supports up to 10,000 parts × 5GB — 10GB fits comfortably. Per-part retry/resume. Native to S3 and MinIO.
- **Cons:** Two-step handshake (initiate → complete) the client must implement. Incomplete uploads leave orphan parts unless aborted or expired by a lifecycle rule.

### Option D: tus resumable protocol (`@tus/server`)
- Dedicated resumable-upload server with chunk offsets.
- **Pros:** Standard resumable protocol with mature clients.
- **Cons:** Bytes still flow through a server process we host; extra library and storage adapter; duplicates what S3 multipart already offers.

**Recommendation:** **Option C (Presigned S3 multipart upload)** — it is the only option that keeps the API out of the data path *and* exceeds the 5GB single-PUT limit; the draft video row is created in the same initiate call, satisfying the pre-registration capability.

**Decision:** C (Presigned S3 multipart upload)

**Libraries:** `@aws-sdk/client-s3@^3.1185.0`, `@aws-sdk/s3-request-presigner@^3.1185.0`

---

## TD-03: Object Storage Client and Organization

**Scope:** Backend

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** The storage service itself is fixed (S3-compatible; MinIO locally, S3 in production). What is open is the client library and how keys/buckets are organized. The bucket name and endpoints are cross-component (env schema + `compose.yaml` + runtime).

**Options:**

### Option A: AWS SDK v3 (`@aws-sdk/client-s3`) + single bucket with per-video prefixes
- One bucket (`S3_BUCKET`); keys `videos/{videoId}/original` and `videos/{videoId}/thumbnail.jpg`. Client configured with `endpoint` + `forcePathStyle: true` for MinIO. Two client instances: internal endpoint (`http://minio:9000`) for server calls, public endpoint for presigning URLs handed to clients.
- **Pros:** Same SDK works against MinIO and AWS S3 — switching is config only. Presigner and multipart are first-class. Per-video prefix makes cleanup a prefix delete.
- **Cons:** Larger dependency than the MinIO SDK. Two endpoints to configure because the container hostname is not reachable from a browser.

### Option B: MinIO JS SDK (`minio`) + separate `videos` / `thumbnails` buckets
- MinIO's own client; one bucket per asset type.
- **Pros:** Smaller API surface; separate buckets allow distinct policies per asset type.
- **Cons:** Ties code to MinIO's SDK even though production targets S3. Presigned multipart part URLs are not a first-class helper. Two buckets to provision.

**Recommendation:** **Option A** — the AWS SDK v3 is the vendor-neutral choice for "MinIO now, S3 later", and its presigner covers multipart part URLs needed by TD-02. A single bucket keeps provisioning to one idempotent `HeadBucket`/`CreateBucket` at startup.

**Decision:** A (AWS SDK v3 + single bucket with per-video prefixes)

**Libraries:** `@aws-sdk/client-s3@^3.1185.0`, `@aws-sdk/s3-request-presigner@^3.1185.0`

---

## TD-04: Video Worker Runtime and FFmpeg Integration

**Scope:** Backend

**Capability:** Transversal — covers: "Processamento automático do vídeo após upload (extração de duração e metadados)", "Geração automática de thumbnail a partir de um frame do vídeo"

**Context:** The C4 diagram defines a separate "Video Worker (FFmpeg)" container. We must decide where its code lives, how it is started, and how it calls FFmpeg/ffprobe without downloading 10GB to local disk.

**Options:**

### Option A: Same NestJS codebase, separate entrypoint and container; FFmpeg via `child_process.spawn`
- `src/worker.ts` boots `NestFactory.createApplicationContext(WorkerModule)` (no HTTP). The `worker` Compose service runs it from the same image (with `ffmpeg` installed). ffprobe/ffmpeg read the object through a short-lived presigned GET URL (HTTP range reads), so the file is never copied to disk.
- **Pros:** Reuses entities, config namespaces, TypeORM and `VideosService` — no duplicated domain code. Independent scaling/restart from the API. Direct `spawn` has no wrapper dependency and exposes exit codes/stderr verbatim.
- **Cons:** Worker image carries the API dependencies. Argument building for ffmpeg is hand-written.

### Option B: Same codebase, `fluent-ffmpeg` wrapper
- As Option A, but calls FFmpeg through `fluent-ffmpeg`.
- **Pros:** Fluent API, built-in ffprobe JSON parsing.
- **Cons:** The package is archived/deprecated upstream — new dependency on an unmaintained library for two simple commands.

### Option C: Process inside the API process (in-process BullMQ worker)
- Register the `@Processor` in the API's `AppModule`.
- **Pros:** No extra container.
- **Cons:** FFmpeg CPU load competes with HTTP handling — contradicts "sem impacto na performance" and the C4 diagram's separate worker container.

**Recommendation:** **Option A** — keeps the worker an isolated container as in the architecture diagram while reusing the module/entity code; `spawn` avoids an unmaintained wrapper. Metadata comes from `ffprobe -print_format json -show_format -show_streams`; the thumbnail is a single JPEG frame grabbed at 10% of the duration (capped at 5s) and uploaded to `videos/{id}/thumbnail.jpg`.

**Decision:** A (Same codebase, separate container, FFmpeg via spawn)

**Libraries:** — (system `ffmpeg`/`ffprobe` installed in the container image)

---

## TD-05: Unique Video URL Identifier

**Scope:** Backend

**Capability:** URL única por vídeo, sem conflito com outros vídeos

**Context:** Each video needs a public, stable, non-conflicting identifier used in its URL (`/videos/{slug}`). It must not leak sequence information and must be generated without coordination.

**Options:**

### Option A: Random 11-character base64url slug (YouTube-style)
- `crypto.randomBytes(8)` encoded as base64url → 11 chars (64 bits). Unique index in DB; on the (astronomically rare) collision, regenerate and retry.
- **Pros:** Short, URL-safe, unguessable, no dependency (Node `crypto`). Unique constraint guarantees no conflict.
- **Cons:** Needs a retry path for unique violations.

### Option B: Use the UUID primary key in the URL
- **Pros:** Zero extra column.
- **Cons:** 36-char URLs; couples the public URL to the internal PK forever.

### Option C: Slug derived from title + suffix
- **Pros:** Human-readable URL.
- **Cons:** Title changes (Phase 04 edits) break or fork URLs; collision handling is heavier.

**Recommendation:** **Option A** — short, opaque and stable even when the title changes in Phase 04; the DB unique index makes conflicts impossible and a small retry loop covers collisions.

**Decision:** A (Random 11-character base64url slug)

**Libraries:** —

---

## TD-06: Video Status Lifecycle and Failure Handling

**Scope:** Backend

**Capability:** Transversal — covers: "Pré-cadastro automático do vídeo como rascunho ao iniciar o upload", "Processamento automático do vídeo após upload (extração de duração e metadados)"

**Context:** The video row is created before the bytes exist, and processing may fail (corrupt file, not a video, storage hiccup). The lifecycle drives what the API exposes and how the worker reacts. Depends on TD-01 (retry semantics).

**Options:**

### Option A: `draft → processing → ready | failed`, retry transient errors, fail fast on invalid media
- `draft` on upload initiation; `processing` when the client completes the multipart upload (job enqueued); `ready` when metadata + thumbnail are stored; `failed` with `failure_reason` after the last BullMQ attempt (3 attempts, exponential backoff) or immediately via `UnrecoverableError` when ffprobe finds no video stream.
- **Pros:** Transient storage/network errors self-heal; invalid files do not waste retries. The DB always reflects the terminal state.
- **Cons:** Needs a worker `failed` event handler that distinguishes "will retry" from "final".

### Option B: Same states, no retries
- Any error marks `failed` immediately.
- **Pros:** Simplest worker.
- **Cons:** A brief MinIO restart permanently fails valid uploads.

### Option C: Option A plus manual reprocess endpoint
- **Pros:** Operator recovery path.
- **Cons:** Extra endpoint and authorization rules not required by any Phase 03 capability.

**Recommendation:** **Option A** — gives resilience for transient errors with no extra API surface. Media endpoints (stream, download, thumbnail) answer `409 VIDEO_NOT_READY` until the status is `ready`.

**Decision:** A (`draft → processing → ready | failed` with retries)

**Libraries:** `bullmq@^5.81.6` (attempts/backoff, `UnrecoverableError`)

---

## TD-07: Streaming and Download Delivery

**Scope:** Backend

**Capability:** Transversal — covers: "Reprodução via streaming (sem necessidade de download completo)", "Download do vídeo pelo usuário"

**Context:** Players need byte-range access to start playback without the full file; users need an "attachment" download. Anonymous users can watch.

**Options:**

### Option A: API proxies byte ranges from storage (`206 Partial Content`)
- `GET /videos/{slug}/stream` forwards the `Range` header to `GetObject` and pipes the body with `206`, `Content-Range`, `Accept-Ranges: bytes`. `GET /videos/{slug}/download` pipes the whole object with `Content-Disposition: attachment`.
- **Pros:** One public origin; status/authorization checks stay in the API; streams are piped with backpressure (no buffering). Fully testable end to end.
- **Cons:** Video bytes flow through the API (bandwidth cost; a CDN would be the production evolution).

### Option B: Redirect (`302`) to a presigned GET URL
- API checks status then redirects; storage serves ranges natively.
- **Pros:** API out of the data path.
- **Cons:** Exposes storage URLs/expiry to clients; players re-request after expiry; needs the public storage endpoint for every viewer.

### Option C: HLS/DASH transcoding
- **Pros:** Adaptive bitrate.
- **Cons:** Transcoding pipeline far beyond Phase 03 capabilities (which only ask for metadata + thumbnail).

**Recommendation:** **Option A** — satisfies range-based streaming (`206`) and download with a single, testable contract while keeping the storage private; reads are piped so the event loop is not blocked. Moving to a CDN/presigned redirect later does not change the URL contract.

**Decision:** A (API proxies byte ranges)

**Libraries:** `@aws-sdk/client-s3@^3.1185.0`

---

## Decisions Summary

| ID | Scope | Decision | Recommendation | Choice |
|----|-------|----------|---------------|--------|
| TD-01 | Backend | Background Queue Technology | A (BullMQ + Redis) | A |
| TD-02 | Cross-layer | Upload Strategy for Files up to 10GB | C (Presigned S3 multipart) | C |
| TD-03 | Backend | Object Storage Client and Organization | A (AWS SDK v3, single bucket) | A |
| TD-04 | Backend | Video Worker Runtime and FFmpeg Integration | A (separate container, spawn) | A |
| TD-05 | Backend | Unique Video URL Identifier | A (11-char base64url slug) | A |
| TD-06 | Backend | Video Status Lifecycle and Failure Handling | A (retry + fail fast) | A |
| TD-07 | Backend | Streaming and Download Delivery | A (API range proxy, 206) | A |

---

_generated with AI_
