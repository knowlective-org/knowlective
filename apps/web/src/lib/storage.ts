import { randomBytes } from "node:crypto";
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from "@aws-sdk/client-s3";
import { fromContainerMetadata, fromInstanceMetadata, fromNodeProviderChain } from "@aws-sdk/credential-providers";
import { decrypt, encrypt, loadDataKey } from "shared";
import { prisma } from "@/lib/db";
import { proxyAgent, proxyUrlFor } from "@/lib/outbound-proxy";
import { type StorageAuthMethod, keepCredentials, usesKeys } from "@/lib/storage-auth";

// File attachment storage on any S3-compatible service.
//
// - Settings come from StorageSettings (edited in /admin). While none are
//   saved, the bundled SeaweedFS from docker-compose.yml is used.
// - The app signs in with an access key, or with temporary credentials from
//   the AWS environment (instance profile, task role, …: lib/storage-auth.ts).
// - Content is encrypted with the instance data key before upload (AAD bound
//   to the file id), so the storage provider only ever holds ciphertext.
// - Object keys are keyPrefix + "files/" + id and don't depend on anything
//   else, so moving storage is a plain bucket copy (an infrastructure task;
//   the app never migrates objects itself).

const SECRET_AAD = "knowlective:s3-secret";
const fileAad = (id: string) => `knowlective:file:${id}`;

// Hard cap for the admin-configurable upload limit: files are encrypted in
// memory as a whole, so this bounds per-request memory use.
export const MAX_FILE_SIZE_MB_LIMIT = 500;
export const DEFAULT_MAX_UPLOAD_SIZE_MB = 100;
const BUNDLED_BUCKET = "knowlective";

export type StorageConfig = {
  source: "custom" | "bundled";
  endpoint: string;
  region: string;
  bucket: string;
  authMethod: StorageAuthMethod;
  // "" without keys (authMethod other than KEYS).
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
  keyPrefix: string;
};

export class StorageNotConfiguredError extends Error {
  constructor() {
    super("File storage is not configured");
  }
}

// Signing needs a region. AWS endpoints carry it in the host; everything else
// (SeaweedFS, MinIO, R2, …) accepts us-east-1.
export function resolveRegion(endpoint: string, region: string | null | undefined): string {
  if (region?.trim()) return region.trim();
  const m = /(?:^|\.)s3[.-]([a-z0-9-]+)\.amazonaws\.com(?:\.cn)?$/i.exec(new URL(endpoint).hostname);
  return m && m[1] !== "external-1" ? m[1] : "us-east-1";
}

export function normalizeKeyPrefix(raw: string): string {
  const p = raw.trim().replace(/^\/+/, "").replace(/\/{2,}/g, "/");
  return p && !p.endsWith("/") ? `${p}/` : p;
}

let warnedAccessKey = false;

function bundledConfig(): StorageConfig | null {
  const accessKeyId = process.env.SEAWEEDFS_ACCESS_KEY;
  const secretAccessKey = process.env.SEAWEEDFS_SECRET_KEY;
  if (!accessKeyId || !secretAccessKey) return null;
  // The access key is part of the request signature's "<key>/<date>/…": with
  // a "/" in it (e.g. a base64 value) the storage rejects every request.
  if (!/^[A-Za-z0-9]+$/.test(accessKeyId) && !warnedAccessKey) {
    warnedAccessKey = true;
    console.error(
      "[files] SEAWEEDFS_ACCESS_KEY must be letters and digits only; uploads will fail. " +
        "Generate a new one with `pnpm gen:storage-key`, recreate the seaweedfs container and restart.",
    );
  }
  return {
    source: "bundled",
    endpoint: process.env.KNOWLECTIVE_BUNDLED_S3_ENDPOINT || "http://localhost:8333",
    region: "us-east-1",
    bucket: BUNDLED_BUCKET,
    authMethod: "KEYS",
    accessKeyId,
    secretAccessKey,
    forcePathStyle: true,
    keyPrefix: "",
  };
}

export async function getStorageConfig(): Promise<StorageConfig | null> {
  const row = await prisma.storageSettings.findUnique({ where: { id: 1 } });
  if (!row) return bundledConfig();
  return {
    source: "custom",
    endpoint: row.endpoint,
    region: resolveRegion(row.endpoint, row.region),
    bucket: row.bucket,
    authMethod: row.authMethod,
    accessKeyId: usesKeys(row.authMethod) ? row.accessKeyId : "",
    secretAccessKey:
      usesKeys(row.authMethod) && row.secretAccessKeyEnc
        ? decrypt(await loadDataKey(prisma), row.secretAccessKeyEnc, SECRET_AAD).toString("utf8")
        : "",
    forcePathStyle: row.forcePathStyle,
    keyPrefix: row.keyPrefix,
  };
}

// What /admin shows: no secret, plus where the values came from.
export type StorageSettingsView = Omit<StorageConfig, "secretAccessKey" | "region"> & {
  region: string | null;
  // Whether a secret is stored (with keys, saving without one keeps it).
  hasSecret: boolean;
};

export async function getStorageSettingsView(): Promise<StorageSettingsView | null> {
  const row = await prisma.storageSettings.findUnique({ where: { id: 1 }, omit: { id: true, updatedAt: true } });
  if (row) {
    const { secretAccessKeyEnc, ...fields } = row;
    return { source: "custom", ...fields, hasSecret: secretAccessKeyEnc !== null };
  }
  const bundled = bundledConfig();
  if (!bundled) return null;
  return {
    source: bundled.source,
    endpoint: bundled.endpoint,
    region: null,
    bucket: bundled.bucket,
    authMethod: bundled.authMethod,
    accessKeyId: bundled.accessKeyId,
    forcePathStyle: bundled.forcePathStyle,
    keyPrefix: bundled.keyPrefix,
    hasSecret: true,
  };
}

export type StorageSettingsInput = {
  endpoint: string;
  region: string | null;
  bucket: string;
  authMethod: StorageAuthMethod;
  // Both ignored (and the stored ones removed) without keys.
  accessKeyId: string;
  // undefined = keep the stored secret.
  secretAccessKey: string | undefined;
  forcePathStyle: boolean;
  keyPrefix: string;
};

export async function saveStorageSettings(input: StorageSettingsInput): Promise<void> {
  const { secretAccessKey, ...fields } = input;
  const keys = usesKeys(input.authMethod);
  if (!keys) fields.accessKeyId = "";
  // Without keys, a stored secret isn't kept: nothing would use it.
  const secretAccessKeyEnc = !keys
    ? null
    : secretAccessKey !== undefined
      ? Uint8Array.from(encrypt(await loadDataKey(prisma), Buffer.from(secretAccessKey, "utf8"), SECRET_AAD))
      : undefined;
  const existing = await prisma.storageSettings.findUnique({ where: { id: 1 }, select: { secretAccessKeyEnc: true } });
  if (keys && !secretAccessKeyEnc && !existing?.secretAccessKeyEnc) throw new Error("secretAccessKey is required");
  const data = { ...fields, ...(secretAccessKeyEnc !== undefined ? { secretAccessKeyEnc } : {}) };
  if (existing) await prisma.storageSettings.update({ where: { id: 1 }, data });
  else await prisma.storageSettings.create({ data });
}


// Largest file an editor may attach (MB). Set in /admin, independent of the
// storage in use.
export async function getMaxUploadSizeMb(): Promise<number> {
  const config = await prisma.instanceConfig.findUnique({ where: { id: 1 }, select: { maxUploadSizeMb: true } });
  return Math.min(config?.maxUploadSizeMb ?? DEFAULT_MAX_UPLOAD_SIZE_MB, MAX_FILE_SIZE_MB_LIMIT);
}

// Whether files can be added to pages at all (/admin/files).
export async function getUploadsEnabled(): Promise<boolean> {
  const config = await prisma.instanceConfig.findUnique({ where: { id: 1 }, select: { uploadsEnabled: true } });
  return config?.uploadsEnabled ?? true;
}

// Extensions of the files an editor may attach (lib/upload-types.ts). Empty =
// any file.
export async function getAllowedUploadExtensions(): Promise<string[]> {
  const config = await prisma.instanceConfig.findUnique({ where: { id: 1 }, select: { uploadAllowedExtensions: true } });
  return config?.uploadAllowedExtensions ?? [];
}

// Back to the bundled SeaweedFS.
export async function resetStorageSettings(): Promise<void> {
  await prisma.storageSettings.deleteMany({});
}

// Credentials from the AWS environment, kept across requests (a client is
// made for each): fetched again shortly before they expire. Per method,
// region and proxy. The instance metadata and the container credentials
// endpoint are link-local addresses, always reached directly; the default
// chain's own requests to AWS (STS for web identity, SSO) go through the
// outbound proxy like the storage itself.
type AwsCredentialIdentityProvider = ReturnType<typeof fromNodeProviderChain>;
type AwsCredentialIdentity = Awaited<ReturnType<AwsCredentialIdentityProvider>>;
type Providers = Map<string, AwsCredentialIdentityProvider>;
const providerStore = globalThis as typeof globalThis & { __knowlectiveStorageCredentials?: Providers };

async function environmentCredentials(method: Exclude<StorageAuthMethod, "KEYS">, region: string): Promise<AwsCredentialIdentityProvider> {
  const proxy = method === "DEFAULT" ? await proxyUrlFor(prisma, `sts.${region}.amazonaws.com`) : null;
  const key = `${method}|${region}|${proxy ?? ""}`;
  const providers = (providerStore.__knowlectiveStorageCredentials ??= new Map());
  let provider = providers.get(key);
  if (!provider) {
    const source: AwsCredentialIdentityProvider =
      method === "INSTANCE"
        ? fromInstanceMetadata({ timeout: 3_000, maxRetries: 2 })
        : method === "CONTAINER"
          ? fromContainerMetadata({ timeout: 3_000, maxRetries: 2 })
          : fromNodeProviderChain({
              clientConfig: {
                region,
                ...(proxy ? { requestHandler: { httpAgent: proxyAgent(proxy, false), httpsAgent: proxyAgent(proxy, true) } } : {}),
              },
            });
    provider = keepCredentials<AwsCredentialIdentity>(() => source());
    providers.set(key, provider);
  }
  return provider;
}

// Storage set in /admin goes through the outbound proxy (unless on its bypass
// list); the bundled SeaweedFS is always reached directly.
async function clientFor(config: StorageConfig): Promise<S3Client> {
  const proxy = config.source === "bundled" ? null : await proxyUrlFor(prisma, config.endpoint ?? "");
  return new S3Client({
    ...(proxy ? { requestHandler: { httpAgent: proxyAgent(proxy, false), httpsAgent: proxyAgent(proxy, true) } } : {}),
    endpoint: config.endpoint,
    region: config.region,
    forcePathStyle: config.forcePathStyle,
    credentials:
      config.authMethod === "KEYS"
        ? { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey }
        : await environmentCredentials(config.authMethod, config.region),
    // Only send/verify checksums when the API requires it: several
    // S3-compatible services reject the newer default CRC32 headers.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    maxAttempts: 2,
  });
}

export function objectKey(config: Pick<StorageConfig, "keyPrefix">, fileId: string): string {
  return `${config.keyPrefix}files/${fileId}`;
}

const isNoSuchBucket = (err: unknown) =>
  err instanceof S3ServiceException && (err.name === "NoSuchBucket" || err.$metadata.httpStatusCode === 404);

async function putObject(config: StorageConfig, client: S3Client, key: string, body: Uint8Array) {
  const put = () =>
    client.send(new PutObjectCommand({ Bucket: config.bucket, Key: key, Body: body, ContentType: "application/octet-stream" }));
  try {
    await put();
  } catch (err) {
    // The bundled storage starts empty: create its bucket on first use.
    // Never auto-create buckets on user-configured storage.
    if (config.source !== "bundled" || !isNoSuchBucket(err)) throw err;
    await client.send(new CreateBucketCommand({ Bucket: config.bucket }));
    await put();
  }
}

export async function putFile(config: StorageConfig, fileId: string, plaintext: Uint8Array): Promise<void> {
  const body = Uint8Array.from(encrypt(await loadDataKey(prisma), plaintext, fileAad(fileId)));
  const client = await clientFor(config);
  try {
    await putObject(config, client, objectKey(config, fileId), body);
  } finally {
    client.destroy();
  }
}

export async function getFile(config: StorageConfig, fileId: string): Promise<Buffer> {
  const client = await clientFor(config);
  try {
    const res = await client.send(new GetObjectCommand({ Bucket: config.bucket, Key: objectKey(config, fileId) }));
    const bytes = await res.Body!.transformToByteArray();
    return decrypt(await loadDataKey(prisma), bytes, fileAad(fileId));
  } finally {
    client.destroy();
  }
}

export async function deleteFileObject(config: StorageConfig, fileId: string): Promise<void> {
  const client = await clientFor(config);
  try {
    await client.send(new DeleteObjectCommand({ Bucket: config.bucket, Key: objectKey(config, fileId) }));
  } finally {
    client.destroy();
  }
}

// testStorage()'s message when what was read back differs (shown in the
// admin's language by the caller).
export const READ_BACK_MISMATCH = "read-back-mismatch";

// At startup: whether the bundled storage, if it's the one in use, answers.
// It runs only with the bundled-storage profile (docker-compose.prod.yml), so
// settings from before that profile existed start without it: said loudly in
// the log. Any S3 answer counts as running (a fresh one has no bucket yet).
export async function warnIfBundledStorageDown(): Promise<void> {
  const config = await getStorageConfig().catch(() => null);
  if (!config || config.source !== "bundled") return;
  const client = await clientFor(config);
  try {
    await client.send(new HeadBucketCommand({ Bucket: config.bucket }));
  } catch (err) {
    if (err instanceof S3ServiceException && err.$metadata.httpStatusCode) return;
    console.warn(
      "[files] The bundled file storage (SeaweedFS) isn't reachable, so attachments can't be read or saved. " +
        "With docker-compose.prod.yml, add bundled-storage to COMPOSE_PROFILES in .env.production " +
        "(or run ./install.sh again), then start it again.",
    );
  } finally {
    client.destroy();
  }
}

export type StorageTestResult =
  | { ok: true; checkedExisting: number; missingExisting: number }
  | { ok: false; step: "write" | "read" | "delete"; message: string };

// Writes, reads back and deletes a small object, then checks that a few of
// the already-uploaded files are present (catches an incomplete migration).
export async function testStorage(config: StorageConfig): Promise<StorageTestResult> {
  const client = await clientFor(config);
  const key = `${config.keyPrefix}knowlective-connection-test-${randomBytes(6).toString("hex")}`;
  const payload = randomBytes(32);
  let step: "write" | "read" | "delete" = "write";
  try {
    await putObject(config, client, key, payload);
    step = "read";
    const res = await client.send(new GetObjectCommand({ Bucket: config.bucket, Key: key }));
    const back = Buffer.from(await res.Body!.transformToByteArray());
    if (!back.equals(payload)) throw new Error(READ_BACK_MISMATCH);
    step = "delete";
    await client.send(new DeleteObjectCommand({ Bucket: config.bucket, Key: key }));

    const sample = await prisma.fileObject.findMany({ orderBy: { createdAt: "desc" }, take: 3, select: { id: true } });
    let missing = 0;
    for (const f of sample) {
      try {
        await client.send(new HeadObjectCommand({ Bucket: config.bucket, Key: objectKey(config, f.id) }));
      } catch {
        missing++;
      }
    }
    return { ok: true, checkedExisting: sample.length, missingExisting: missing };
  } catch (err) {
    return { ok: false, step, message: err instanceof Error ? `${err.name}: ${err.message}` : String(err) };
  } finally {
    client.destroy();
  }
}
