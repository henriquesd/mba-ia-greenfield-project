# phase-03-videos — Progress

**Status:** completed
**SIs:** 11/11 implemented · 11/11 verified

> **Verification (2026-12-08, inside Compose):** `npm test -- --runInBand` → 33/33 suites, 229/229 tests; `npm run test:e2e` → 4/4 suites, 63/63 tests; `npm run lint` → 0 errors (40 pre-existing warnings); `typeorm schema:log` → schema up to date (hand-written migration matches the entities). `npx tsc --noEmit` → exit 0.

### SI-03.1 — Dependencies, Configuration Namespaces, and Docker Compose Infrastructure
- **Status:** completed
- **Tests:** 7/7 passing (env.validation.integration-spec.ts — 3 new: defaults, required S3 keys, 5 MiB part minimum)
- **Observations:** `@nestjs/bullmq@12` is ESM-only and breaks the CommonJS build/ts-jest — pinned `@nestjs/bullmq@^11.0.5` + `bullmq@^5.81.6` (TD-01 Revision, ICC-2). `VIDEO_MAX_UPLOAD_SIZE_BYTES` dropped from the plan's config list: the 10GB ceiling lives only in `CreateVideoDto` to avoid two sources of truth. Root infrastructure imports extracted to `src/config/root-imports.ts`, shared by `AppModule` and `WorkerModule`. First `docker compose up` failed: `minio/minio` no longer exists on Docker Hub — switched to the community fork `pgsty/minio` (pinned release) without a healthcheck (no guarantee `mc` ships in that image); dependents use `service_started`. Also fixed a pre-existing `.env.example` bug: unquoted `<` in `MAIL_FROM` broke Compose parsing. In-container Jest on a Windows bind mount is slow (a unit suite took ~95s), so integration `beforeAll` hooks hit Jest's 5s default — `testTimeout: 60000` set in both Jest configs.

### SI-03.2 — Storage Module (S3/MinIO)
- **Status:** completed
- **Tests:** passing (storage.service.integration-spec.ts — 7 tests)
- **Observations:** two `S3Client` providers (`S3_CLIENT` internal, `S3_PRESIGN_CLIENT` public) so presigned URLs carry a host reachable by the client (AMB-1). Test helper `useInternalEndpointForPresignedUrls()` signs against `minio:9000` inside the Compose network.

### SI-03.3 — Video Entity, Migration, and Channel Relation
- **Status:** completed
- **Tests:** passing (video.entity.integration-spec.ts — 6 tests; migrations.integration-spec.ts updated to 3 migrations)
- **Observations:** the migration could not be produced with `migration:generate` (no database in the session); it was written in the CLI's output format with constraint names computed by TypeORM's `DefaultNamingStrategy`, confirmed: `typeorm schema:log` reports the schema up to date. `Channel` gained the `videos` one-to-many side, so every test entity array now includes `Video`. The migrations test also drops the enum types, which survive `DROP TABLE`, and now drops all tables in one statement — the inherited parallel `DROP ... CASCADE` deadlocked once `videos` added another FK, leaving a half-dropped schema.

### SI-03.4 — Video Domain Exceptions, Slug and Range Utilities
- **Status:** completed
- **Tests:** 29/29 passing (slug.util.spec: 3, range.util.spec: 14, domain-exception.filter.spec: 12 — 6 new)
- **Observations:** none

### SI-03.5 — Upload Initiation (draft pre-registration)
- **Status:** completed
- **Tests:** unit passing (videos.service.spec — initiate: 5); integration passing (videos.service.integration-spec — 3 initiate tests)
- **Observations:** part size is `max(VIDEO_UPLOAD_PART_SIZE_BYTES, ceil(size / 10000))` so a misconfigured part size can never exceed S3's 10,000-part limit. Added `ChannelsService.findByUserId` (channel lookup stays in the channels domain) with integration tests.

### SI-03.6 — Upload Completion and Job Enqueue
- **Status:** completed
- **Tests:** unit passing (videos.service.spec — complete: 5); integration passing (videos.service.integration-spec — 2 tests)
- **Observations:** integration tests use an isolated BullMQ prefix (`streamtube-test`) so the Compose `worker` cannot steal their jobs.

### SI-03.7 — FFmpeg Service and Probe Parsing
- **Status:** completed
- **Tests:** 10/10 passing (ffprobe.parser.spec: 7, ffmpeg.service.integration-spec: 3 with real ffmpeg)
- **Observations:** ffprobe "Invalid data found" / "moov atom not found" map to `InvalidMediaError` (unrecoverable); any other non-zero exit stays a plain error so BullMQ retries it.

### SI-03.8 — Video Worker (processor + entrypoint)
- **Status:** completed
- **Tests:** 8/8 unit passing (video-processing.processor.spec); integration passing (video-processing.service.integration-spec — 3 tests)
- **Observations:** confirmed in the installed `bullmq` source that `attemptsMade` is incremented before the `failed` event fires, which is what `isFinalFailure` relies on.

### SI-03.9 — Public Video Read, Streaming, Download, and Thumbnail
- **Status:** completed
- **Tests:** unit passing (videos.service.spec — media access: 8)
- **Observations:** responses use `StreamableFile` with `@Res({ passthrough: true })` to set `206` + `Content-Range` without bypassing Nest's exception filters.

### SI-03.10 — End-to-End Flow and Documentation
- **Status:** completed
- **Tests:** passing (videos.e2e-spec.ts — 11 tests)
- **Observations:** `CLAUDE.md` (root) and `nestjs-project/CLAUDE.md` updated. `openapi.json` regenerated inside the container — documents the 6 `/videos` routes.

### SI-03.11 — Lint Baseline (Definition of Done)
- **Status:** completed
- **Tests:** no tests — `npm run lint` reports 0 errors (40 pre-existing warnings); `npx tsc --noEmit` exits 0
- **Observations:** lint was already failing on the inherited Phase 01–02 code. Fixed with a test-files-only ESLint override and small code fixes; `channels.service.ts` now reuses the shared typed `pg-errors` helper.

---

_generated with AI_
