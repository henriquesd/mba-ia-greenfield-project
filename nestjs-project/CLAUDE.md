# CLAUDE.md

## Environment Startup Verification

**Default behavior:** starting the environment means starting **only infrastructure services** (database, mail, etc.) — **never** start the NestJS application server unless the user explicitly asks to run/serve the project (e.g., "rode o projeto", "suba o servidor", "run the app").

After starting infrastructure, always confirm the containers are up before proceeding:

```bash
docker compose ps   # all services must show status "running"
```

Then verify each infrastructure service is actually ready to accept connections — not just running:

- **PostgreSQL:** `docker compose exec db pg_isready -U streamtube` — expect `accepting connections`
- **Redis:** `docker compose exec redis redis-cli ping` — expect `PONG`
- **MinIO:** `curl -f http://localhost:9000/minio/health/live` (from the host) — expect HTTP 200

Only start the NestJS dev server (`npm run start:dev`) when the user **explicitly** asks to run the application — never as part of "start the environment".

## Development Environment

This project runs inside Docker. Always use the container for development:

```bash
# Start containers
docker compose up -d

# Install dependencies (first time only)
docker compose exec nestjs-api npm install

# Run the dev server (watch mode)
docker compose exec nestjs-api npm run start:dev
```

Services:
- `nestjs-api` — NestJS API, port `3000`
- `db` — PostgreSQL 17, port `5432`, database `streamtube`, user/password `streamtube`
- `mailpit` — SMTP `1025`, web UI `8025`
- `redis` — Redis 7 for BullMQ, port `6379`
- `minio` — S3-compatible object storage, API `9000`, console `9001` (credentials = `S3_ACCESS_KEY` / `S3_SECRET_KEY`)
- `worker` — video worker (`npm run start:worker`), same image as `nestjs-api` plus `ffmpeg`; restarts automatically

All verification and teardown commands run on the **host machine**:

```bash
# Verify NestJS is running (expect 200 + "Hello World!")
curl http://localhost:3000

# Verify PostgreSQL is ready (runs inside the db container)
docker compose exec db pg_isready -U streamtube

# Check container logs
docker compose logs nestjs-api
docker compose logs db

# Tear down the entire environment
docker compose down
```

## Commands

**Strict rule:** every `npm`, `npx`, `node`, `tsc`, and test command runs **inside the container**, never on the host. Running on the host causes env-var divergence (`DB_HOST` resolves to `localhost` instead of the Compose service), uses a different Node version, and produces results that do not reflect what runs in CI/prod.

### Container-only commands (always prefix with `docker compose exec nestjs-api`)

```bash
npm run start:dev                        # Dev server with hot-reload
npm run build                            # Compile to dist/
npm run start:prod                       # Run compiled build

npm test                                 # Unit tests
npm run test:watch                       # Unit tests in watch mode
npm run test:cov                         # Coverage report
npm run test:e2e                         # End-to-end tests (always with --runInBand)

npx tsc --noEmit                         # Type-check (required before declaring a task done)
npm run lint                             # ESLint with auto-fix
npm run format                           # Prettier formatting
```

### Host-only commands (Docker / connectivity probes)

```bash
docker compose ps
docker compose logs nestjs-api
docker compose exec db pg_isready -U streamtube
curl http://localhost:3000
```

### Test execution

Integration and e2e suites share a single test database. They **must** be run with `--runInBand`:

```bash
docker compose exec nestjs-api npm test -- --runInBand
docker compose exec nestjs-api npm run test:e2e   # already configured
```

Parallel execution causes FK violations, deadlocks, and cross-suite contamination because suites truncate or seed shared tables concurrently.

During active development, run only the tests related to the file being changed (`npm test -- path/to/file.spec.ts`). Before declaring a task done, run the full suite — see the global `CLAUDE.md` → "Definition of Done (Technical)".

## Long-running Processes

Commands that never exit (dev server, watch modes) must be run in background in the Bash tool — otherwise the agent blocks indefinitely waiting for the process to return.

This applies to: `start:dev`, `start:prod`, `test:watch`, and any other persistent process.

## Test Type Selection

Choose the suffix by what the test really does, not by where the code under test lives. The suffix is a contract that drives Jest config (`testRegex`, parallelism), CI steps, and reader expectations.

| Suffix                  | Purpose                                                              | DB / external I/O | Location                     |
|-------------------------|----------------------------------------------------------------------|-------------------|------------------------------|
| `*.spec.ts`             | **Unit** — pure logic, all collaborators mocked                      | Forbidden         | Next to the source file      |
| `*.integration-spec.ts` | **Integration** — exercises real DB, real repositories, real modules | Required          | Next to the source file      |
| `*.e2e-spec.ts`         | **End-to-end** — full HTTP cycle via `supertest`                     | Required          | `nestjs-project/test/`       |

A test that constructs a `TypeOrmModule.forRoot`, opens a connection, or hits the `db` service **must** be `*.integration-spec.ts`, never `*.spec.ts`. A test that boots the full Nest application and makes HTTP calls **must** be `*.e2e-spec.ts`.

Conventions for **how to write** each kind of test (mocking patterns, AAA structure, override strategies for global guards, etc.) live in `.claude/rules/nestjs-testing.md` and load when you edit a test file.

## Jest Configuration

These settings are required in `package.json` (jest config) and `test/jest-e2e.json` for the project's tests to work correctly:

- `setupFiles: ["dotenv/config"]` — without this, `.env` is not loaded inside the Jest process. `DB_HOST`, `JWT_SECRET`, etc. fall back to undefined or to the host's `localhost`, breaking container-to-container DNS.
- `testRegex: '.*\\.(spec|integration-spec)\\.ts$'` — covers both unit (`*.spec.ts`) and integration (`*.integration-spec.ts`) suffixes.

Do not add new test-file suffixes; if a new test type is needed, update the regex deliberately.

## Environment File Conventions

`.env` is parsed by both Docker Compose and `dotenv` — values containing shell-special characters (`<`, `>`, `|`, `&`, spaces) **must be quoted** or rewritten:

```dotenv
# Wrong — the unquoted angle brackets are shell redirection syntax and break parsing
MAIL_FROM=StreamTube <noreply@streamtube.local>

# Right — quote the value
MAIL_FROM="StreamTube <noreply@streamtube.local>"
```

Whenever possible, prefer storing only the bare address in `.env` and composing display names in code (e.g., in `mail.config.ts`) so the file stays shell-safe.

## Build Assets

`tsc` (and therefore `nest build`) only emits compiled `.ts` files to `dist/`. Any non-TypeScript runtime asset — Handlebars templates (`.hbs`), JSON fixtures, static config files, etc. — must be declared in `nest-cli.json` under `compilerOptions.assets` (with `watchAssets: true` for dev). Without that, the file exists in `src/` but is missing in `dist/` and runtime fails only after build.

## Architecture

NestJS with standard module structure. Source lives in `src/`, compiled output in `dist/`.

- Each domain feature gets its own module (e.g., `UsersModule`, `VideosModule`) registered in `AppModule`
- Controllers handle HTTP routing; Services hold business logic; both are scoped to their module
- Global infrastructure (`ConfigModule`, `TypeOrmModule`, `BullModule` root connection) lives in `src/config/root-imports.ts`, shared by `AppModule` (HTTP API) and `WorkerModule` (video worker)

## Videos, Storage and Worker (Phase 03)

| Path | Responsibility |
|------|----------------|
| `src/storage/` | `StorageModule` / `StorageService` — the only place that talks to S3/MinIO (bucket provisioning on init, multipart upload, presigned URLs, ranged reads, thumbnail writes). Two clients: `S3_CLIENT` (internal `S3_ENDPOINT`) and `S3_PRESIGN_CLIENT` (`S3_PUBLIC_ENDPOINT`, signs URLs for clients outside Docker). |
| `src/videos/` | `Video` entity (table `videos`, many-to-one `Channel`), `VideosService` (draft creation, upload completion, status changes, media streams), `VideosController`, `VideoProcessingQueue` (BullMQ producer). |
| `src/video-processing/` | Worker-only: `VideoProcessingProcessor` (`@Processor('video-processing')`), `VideoProcessingService`, `FfmpegService` (spawns `ffprobe`/`ffmpeg`), `parseProbeOutput`. Imported only by `WorkerModule` — never by `AppModule`. |
| `src/worker.ts` / `src/worker.module.ts` | Worker entrypoint (`NestFactory.createApplicationContext`, no HTTP). |

Endpoints (`/videos`):

| Method & path | Auth | Purpose |
|---------------|------|---------|
| `POST /videos` | JWT | Create `draft` + return presigned part URLs (`file_size` ≤ 10GB, `content_type` `video/*`) |
| `POST /videos/{id}/upload/complete` | JWT, owner | Complete multipart upload → `processing` + enqueue job (`202`) |
| `GET /videos/{slug}` | public | Video data incl. `status` |
| `GET /videos/{slug}/stream` | public | Range streaming (`206` with `Range`, `200` without); only `ready` |
| `GET /videos/{slug}/download` | public | Whole file as attachment; only `ready` |
| `GET /videos/{slug}/thumbnail` | public | JPEG thumbnail; only `ready` |

Rules worth knowing before changing this area:

- **Never stream upload bytes through the API.** Uploads are presigned S3 multipart (≤ 10,000 parts, every part except the last ≥ 5 MiB).
- **Status lifecycle:** `draft → processing → ready | failed`. The processor only acts on `processing`; `InvalidMediaError` becomes a BullMQ `UnrecoverableError` (no retries); other errors retry `VIDEO_PROCESSING_ATTEMPTS` times with exponential backoff, and the video is marked `failed` on the final attempt.
- **Queue job:** name `process-video`, payload `{ videoId }`, `jobId = videoId` (idempotent enqueue).
- **Storage keys:** `videos/{id}/original` and `videos/{id}/thumbnail.jpg` (`videoStorageKeys` in `videos.constants.ts`).
- **Tests that touch storage/queue/ffmpeg** are `*.integration-spec.ts` and run against the real Compose services. Helpers: `src/test/storage.ts` (`useInternalEndpointForPresignedUrls`, `putPart`), `src/test/videos.ts` (isolated BullMQ prefix `streamtube-test`), `src/test/sample-video.ts` (generates a real 2s MP4 with ffmpeg).

## Code Conventions

- **TypeScript:** `nodenext` module resolution, `ES2023` target, `strictNullChecks` on, `noImplicitAny` off
- **Decorators:** `emitDecoratorMetadata` + `experimentalDecorators` enabled — required for NestJS DI
- **Prettier:** single quotes, trailing commas everywhere
- **ESLint:** `no-explicit-any` allowed; `no-floating-promises` and `no-unsafe-argument` are warnings

## REST Conventions

This is a RESTful API. All endpoints must follow standard REST conventions — correct HTTP methods, proper status codes, plural resource nouns, and consistent URL structure. Details are enforced via rules on controller files.
