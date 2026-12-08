---
kind: phase
name: phase-03-videos
status: clean
issue_count: 6
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-07T18:10:00-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-07T18:00:00-03:00"
issues:
  - id: OQ-1
    status: resolved
  - id: AMB-1
    status: resolved
  - id: AMB-2
    status: resolved
  - id: DG-1
    status: resolved
  - id: ICC-1
    status: resolved
  - id: ICC-2
    status: resolved
advisories: []
---

# phase-03-videos — Validation

## Findings

### Inconsistencies

_None._

### Ambiguities

_None open (AMB-1 and AMB-2 resolved — see below)._

### Missing Decisions

_None._ Every capability bullet in `## Capability Coverage` maps to at least one TD.

### Dependency Gaps

_None open (DG-1 resolved — see below)._

### Inherited Constraint Conflicts

_None open (ICC-1 resolved — see below)._

### Unresolved Open Questions

_None open (OQ-1 resolved — see below)._

### UI Coverage Gaps

_None._ No capability bullet of Fase 03 is a UI bullet; the video UI is out of scope for this phase.

## Resolved Issues

- **OQ-1** — All seven TDs were emitted by `research` with `**Decision:** _[pending]_`. Resolved in `plan-resolve`: each TD set to its recommended option (TD-01 A, TD-02 C, TD-03 A, TD-04 A, TD-05 A, TD-06 A, TD-07 A); `**Libraries:**` lines added and pinned in `library-refs.md`.
- **AMB-1** — Presigned URLs for TD-02 are consumed by clients outside the Docker network, but the storage hostname inside Compose is `minio`. Clarified without a TD change: the storage config exposes two endpoints — `S3_ENDPOINT` (internal, `http://minio:9000`, used for server-side calls) and `S3_PUBLIC_ENDPOINT` (used only to sign URLs handed to clients, default `http://localhost:9000`). Recorded in TD-03's Option A text.
- **AMB-2** — Visibility of non-ready videos to anonymous users was not specified (visibility is a Fase 04 capability). Clarified: `GET /videos/{slug}` is public and returns the current status for any video (the 64-bit slug is unguessable and there is no listing endpoint in this phase); media endpoints (`stream`, `download`, `thumbnail`) answer `409 VIDEO_NOT_READY` unless `status = ready`. Recorded in TD-06's Recommendation.
- **DG-1** — TD-04 requires `ffmpeg`/`ffprobe` in the container, but `nestjs-project/Dockerfile.dev` only installs `procps curl`. Resolved by planning: SI-03.1 adds `ffmpeg` to the image, and both `nestjs-api` (tests) and the new `worker` service use it.
- **ICC-2** _(found during SI-03.5)_ — `@nestjs/bullmq@12` is ESM-only and cannot be loaded by the CommonJS NestJS 11 build. Resolved with a Revision on TD-01 (same option A): pins moved to `@nestjs/bullmq@^11.0.5` + `bullmq@^5.81.6`; `library-refs.md` updated.
- **ICC-1** — The project rule requires library docs via the context7 MCP, but no context7 server is configured in `.mcp.json` for this session. Resolved: library APIs were confirmed against the installed versions' type definitions (`node_modules/**/*.d.ts`) and recorded in `library-refs.md` with that source noted; no API used in the plan is outside those definitions. Re-confirmed through context7 on 2026-12-08 (`/taskforcesh/bullmq`, `/aws/aws-sdk-js-v3`) with no discrepancy.

---

_generated with AI_
