---
libs:
  bullmq:
    version: "^5.81.6"
    context7_id: "/taskforcesh/bullmq"
    source: "context7 (v5.81.5 docs, closest indexed) + installed type definitions"
    fetched_at: "2026-12-08T00:00:00-03:00"
  "@nestjs/bullmq":
    version: "^11.0.5"
    context7_id: "/taskforcesh/bullmq"
    source: "context7 (BullMQ NestJS guide, v5.81.5) + installed type definitions"
    fetched_at: "2026-12-08T00:00:00-03:00"
  "@aws-sdk/client-s3":
    version: "^3.1185.0"
    context7_id: "/aws/aws-sdk-js-v3"
    source: "context7 + installed type definitions"
    fetched_at: "2026-12-08T00:00:00-03:00"
  "@aws-sdk/s3-request-presigner":
    version: "^3.1185.0"
    context7_id: "/aws/aws-sdk-js-v3"
    source: "context7 (s3-request-presigner README) + installed type definitions"
    fetched_at: "2026-12-08T00:00:00-03:00"
sources_mtime:
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-07T18:00:00-03:00"
---

# phase-03-videos — Library References

Distilled API notes for the libraries pinned by this phase. Every API below was first confirmed against the **installed** version's type definitions (context7 was unavailable during planning — `validation.md` → ICC-1) and then re-confirmed through context7 on 2026-12-08: `Processor`/`WorkerHost`/`OnWorkerEvent`, `registerQueue`, `UnrecoverableError` (skips remaining attempts), exponential backoff, `removeOnComplete`/`removeOnFail`, `getSignedUrl(client, command, { expiresIn })`, ascending `PartNumber`/`ETag` on completion, and `forcePathStyle` with a custom endpoint. No discrepancy found. Re-check when a version range changes.

## @nestjs/bullmq + bullmq

**Maps to:** `phase-03-videos/TD-01` (A), `phase-03-videos/TD-06` (A).

### Root connection (once per process)

`BullModule.forRootAsync(asyncBullConfig: SharedBullAsyncConfiguration)` — factory returns `{ connection: { host, port } }`. Used in both the API (`AppModule`) and the worker (`WorkerModule`) through the shared root imports.

```typescript
BullModule.forRootAsync({
  inject: [redisConfig.KEY],
  useFactory: (cfg: ConfigType<typeof redisConfig>) => ({
    connection: { host: cfg.host, port: cfg.port },
  }),
});
```

### Queue registration and producer

`BullModule.registerQueue(...options: RegisterQueueOptions[])` registers the queue; `@InjectQueue(name)` injects a `Queue`.

```typescript
await queue.add(PROCESS_VIDEO_JOB, { videoId }, {
  jobId: videoId,                  // dedupes double enqueue
  attempts: 3,
  backoff: { type: 'exponential', delay: 5000 },
  removeOnComplete: true,
  removeOnFail: 100,
});
```

### Consumer

`@Processor(queueName)` on a class extending `WorkerHost` (abstract `process(job: Job, token?: string): Promise<any>`). Lifecycle listeners via `@OnWorkerEvent(eventName: keyof WorkerListener)` — `'failed'` receives `(job, error)`.

- `job.attemptsMade` — attempts already made (incremented before `failed` fires).
- `job.opts.attempts` — configured attempts.
- `throw new UnrecoverableError(msg)` (exported by `bullmq`) — moves the job to failed **without** further retries.

The explorer resolves queue options with `moduleRef.get(token, { strict: false })`, so the worker module must import the module that calls `registerQueue` (here `VideosModule`).

## @aws-sdk/client-s3 + @aws-sdk/s3-request-presigner

**Maps to:** `phase-03-videos/TD-02` (C), `phase-03-videos/TD-03` (A), `phase-03-videos/TD-07` (A).

### Client for MinIO

```typescript
new S3Client({
  endpoint: 'http://minio:9000',
  region: 'us-east-1',
  forcePathStyle: true,            // MinIO serves buckets by path
  credentials: { accessKeyId, secretAccessKey },
});
```

A second client with `endpoint: S3_PUBLIC_ENDPOINT` is used **only** for `getSignedUrl` (SigV4 signs the host, so the URL must be signed with the host the client will call). Signing does not open a connection.

### Multipart upload (TD-02)

| Step | Command | Key fields |
|------|---------|------------|
| Initiate | `CreateMultipartUploadCommand` | `Bucket`, `Key`, `ContentType` → `UploadId` |
| Part URL | `getSignedUrl(client, new UploadPartCommand({ Bucket, Key, UploadId, PartNumber }), { expiresIn })` | client PUTs raw bytes; response header `ETag` |
| Complete | `CompleteMultipartUploadCommand` | `MultipartUpload: { Parts: [{ PartNumber, ETag }] }` (ascending order) |

Limits: parts 1–10,000; every part except the last ≥ 5 MiB; max object 5 TiB. Invalid/missing parts raise `InvalidPart` / `NoSuchUpload` (`error.name`).

### Reads (TD-07)

- `GetObjectCommand({ Bucket, Key, Range: 'bytes=start-end' })` → `Body` is a Node `Readable` (`IncomingMessage`) in Node runtimes, plus `ContentLength`, `ContentRange`, `ContentType`.
- `HeadObjectCommand` → `ContentLength`, `ContentType`.
- `PutObjectCommand({ Bucket, Key, Body: Buffer, ContentType })` for thumbnails.
- `HeadBucketCommand` / `CreateBucketCommand` for idempotent bucket provisioning at startup.

---

_generated with AI_
