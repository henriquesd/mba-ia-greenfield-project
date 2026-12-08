---
kind: phase
name: phase-03-videos
sources_mtime:
  docs/project-plan.md: "2026-04-08T14:58:57-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-07T18:00:00-03:00"
  docs/decisions/technical-decisions-phase-02-auth.md: "2026-05-12T12:23:19-03:00"
  docs/decisions/technical-decisions-phase-01-configuracao-base.md: "2026-05-12T12:21:12-03:00"
  docs/phases/phase-02-auth/phase-02-auth.md: "2026-05-12T13:36:17-03:00"
---

# phase-03-videos — Context

## Scope

**Phase name:** Fase 03 — Upload e Processamento de Vídeos

**Capabilities**

- Serviço de armazenamento de arquivos (vídeos e thumbnails)
- Serviço de processamento em segundo plano (filas)
- Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance
- Pré-cadastro automático do vídeo como rascunho ao iniciar o upload
- Processamento automático do vídeo após upload (extração de duração e metadados)
- Geração automática de thumbnail a partir de um frame do vídeo
- URL única por vídeo, sem conflito com outros vídeos
- Reprodução via streaming (sem necessidade de download completo)
- Download do vídeo pelo usuário

**Out of scope:** Edição de título/descrição/categoria e thumbnail customizada, visibilidade público/unlisted, fluxo rascunho → publicação e painel do canal (Fase 04); página de visualização/player (Fase 05); qualquer tela no `next-frontend/`.

**Deliverables:** upload de até 10GB funcional, processamento automático do vídeo, streaming funcionando, URLs únicas geradas.

**Affected subprojects:** `nestjs-project/`

**Deferred subprojects:** `next-frontend/` — the video UI is not part of this phase (backend-only challenge).

**Sequencing notes:** Depends on Fase 01 (config, TypeORM, migrations) and Fase 02 (JWT guard, channels — every video belongs to the uploader's channel).

**Neighbors (for boundary detection only):** Fase 02 — Cadastro, Login e Gerenciamento de Conta (prior), Fase 04 — Gerenciamento de Vídeos e Canal (next).

## Decisions Index

| Ref | Source | Scope | Topic | Status | Decision | Libraries |
|-----|--------|-------|-------|--------|----------|-----------|
| phase-03-videos/TD-01 | technical-decisions-phase-03-videos.md | Backend | Background Queue Technology | decided | A (BullMQ + Redis) | bullmq@^5.81.6, @nestjs/bullmq@^11.0.5 |
| phase-03-videos/TD-02 | technical-decisions-phase-03-videos.md | Cross-layer | Upload Strategy for Files up to 10GB | decided | C (Presigned S3 multipart upload) | @aws-sdk/client-s3@^3.1185.0, @aws-sdk/s3-request-presigner@^3.1185.0 |
| phase-03-videos/TD-03 | technical-decisions-phase-03-videos.md | Backend | Object Storage Client and Organization | decided | A (AWS SDK v3 + single bucket) | @aws-sdk/client-s3@^3.1185.0, @aws-sdk/s3-request-presigner@^3.1185.0 |
| phase-03-videos/TD-04 | technical-decisions-phase-03-videos.md | Backend | Video Worker Runtime and FFmpeg Integration | decided | A (separate container, spawn) | — |
| phase-03-videos/TD-05 | technical-decisions-phase-03-videos.md | Backend | Unique Video URL Identifier | decided | A (11-char base64url slug) | — |
| phase-03-videos/TD-06 | technical-decisions-phase-03-videos.md | Backend | Video Status Lifecycle and Failure Handling | decided | A (retry + fail fast) | bullmq@^5.81.6 |
| phase-03-videos/TD-07 | technical-decisions-phase-03-videos.md | Backend | Streaming and Download Delivery | decided | A (API range proxy, 206) | @aws-sdk/client-s3@^3.1185.0 |

_Source files:_

- `docs/decisions/technical-decisions-phase-03-videos.md`

## Capability Coverage

| Capability | Covered by |
|------------|------------|
| Serviço de armazenamento de arquivos (vídeos e thumbnails) | phase-03-videos/TD-03 |
| Serviço de processamento em segundo plano (filas) | phase-03-videos/TD-01 |
| Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance | phase-03-videos/TD-02 |
| Pré-cadastro automático do vídeo como rascunho ao iniciar o upload | phase-03-videos/TD-02, phase-03-videos/TD-06 |
| Processamento automático do vídeo após upload (extração de duração e metadados) | phase-03-videos/TD-04, phase-03-videos/TD-06 |
| Geração automática de thumbnail a partir de um frame do vídeo | phase-03-videos/TD-04 |
| URL única por vídeo, sem conflito com outros vídeos | phase-03-videos/TD-05 |
| Reprodução via streaming (sem necessidade de download completo) | phase-03-videos/TD-07 |
| Download do vídeo pelo usuário | phase-03-videos/TD-07 |

## Decisions Detail

### phase-03-videos/TD-01

**Recommendation:** Option A (BullMQ + Redis) — it is the only option with first-party NestJS integration, it gives attempts/backoff/unrecoverable-error semantics out of the box (needed by TD-06), and Redis is the lightest dedicated queue service to add to `compose.yaml`.

**Libraries:** `bullmq@^5.81.6`, `@nestjs/bullmq@^11.0.5`

### phase-03-videos/TD-02

**Recommendation:** Option C (Presigned S3 multipart upload) — it is the only option that keeps the API out of the data path *and* exceeds the 5GB single-PUT limit; the draft video row is created in the same initiate call, satisfying the pre-registration capability.

**Libraries:** `@aws-sdk/client-s3@^3.1185.0`, `@aws-sdk/s3-request-presigner@^3.1185.0`

### phase-03-videos/TD-03

**Recommendation:** Option A — the AWS SDK v3 is the vendor-neutral choice for "MinIO now, S3 later", and its presigner covers multipart part URLs needed by TD-02. A single bucket keeps provisioning to one idempotent `HeadBucket`/`CreateBucket` at startup.

**Libraries:** `@aws-sdk/client-s3@^3.1185.0`, `@aws-sdk/s3-request-presigner@^3.1185.0`

### phase-03-videos/TD-04

**Recommendation:** Option A — keeps the worker an isolated container as in the architecture diagram while reusing the module/entity code; `spawn` avoids an unmaintained wrapper. Metadata comes from `ffprobe -print_format json -show_format -show_streams`; the thumbnail is a single JPEG frame grabbed at 10% of the duration (capped at 5s) and uploaded to `videos/{id}/thumbnail.jpg`.

**Libraries:** — (system `ffmpeg`/`ffprobe`)

### phase-03-videos/TD-05

**Recommendation:** Option A — short, opaque and stable even when the title changes in Phase 04; the DB unique index makes conflicts impossible and a small retry loop covers collisions.

**Libraries:** —

### phase-03-videos/TD-06

**Recommendation:** Option A — gives resilience for transient errors with no extra API surface. Media endpoints (stream, download, thumbnail) answer `409 VIDEO_NOT_READY` until the status is `ready`.

**Libraries:** `bullmq@^5.81.6`

### phase-03-videos/TD-07

**Recommendation:** Option A — satisfies range-based streaming (`206`) and download with a single, testable contract while keeping the storage private; reads are piped so the event loop is not blocked. Moving to a CDN/presigned redirect later does not change the URL contract.

**Libraries:** `@aws-sdk/client-s3@^3.1185.0`

## Inherited Decisions Detail

### phase-01-configuracao-base/TD-01 / TD-02 / TD-03

**Recommendation:** `@nestjs/config` with namespaced `registerAs` factories and Joi validation — Phase 03 adds `redis` and `storage`/`upload` namespaces following the same pattern.

**Libraries:** `@nestjs/config@^4.x`, `joi`

### phase-02-auth/TD-02

**Recommendation (as decided):** custom global `JwtAuthGuard` with `@Public()` opt-out — video upload endpoints are protected by default; read/stream/download endpoints opt out with `@Public()` (anonymous watching).

**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-07

**Recommendation (as decided):** custom domain exception filter emitting `{ statusCode, error, message }` — Phase 03 adds video-specific `DomainException` subclasses.

**Libraries:** —

## Inherited Conventions

- Config namespaces in `src/config/*.config.ts` via `registerAs`, validated by the Joi schema in `src/config/env.validation.ts`. _(from phase 01)_
- `TypeOrmModule.forRootAsync` with `autoLoadEntities: true`, `synchronize: false`; schema changes only via migrations in `src/database/migrations/`. _(from phase 01)_
- Global `JwtAuthGuard` + `@Public()`; `@CurrentUser()` yields `{ sub, email }`. _(from phase 02)_
- Services throw `DomainException` subclasses; `DomainExceptionFilter` maps them to `{ statusCode, error, message }`. _(from phase 02)_
- Every controller documented with `@nestjs/swagger` decorators, errors referencing `ApiErrorEnvelope`. _(from phase 02 / openapi-docs task)_
- Each user owns exactly one channel (`channels.user_id` unique). _(from phase 02)_
- Compose service names are the hosts (`db`, `mailpit`, and now `redis`, `minio`). _(root CLAUDE.md)_

## Inherited Deferred Capabilities

_No inherited deferred capabilities._

## Non-UI / Deferred Capabilities

| Capability | Status | Rationale | TD refs |
|------------|--------|-----------|---------|
| _(video UI)_ | deferred | Not a Phase 03 capability bullet; the challenge scopes this phase to backend only. | — |

## Testing Requirements

Refer to the `testing-guide-nestjs-project` Skill for layer requirements per artifact type in `nestjs-project/`. Phase 03 adds real infrastructure (MinIO, Redis, FFmpeg): storage and processing services are covered by integration tests against the Compose services (no mocks for what Compose can run), the upload/stream/download flow by E2E tests via `supertest`, and pure helpers (slug, ffprobe parsing, range parsing) by unit tests.

---

_generated with AI_
