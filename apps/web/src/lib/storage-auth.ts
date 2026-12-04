// How the app signs in to file storage set in /admin (StorageSettings.authMethod).
// No dependencies (unit tested: test/storage-auth.test.ts); the credentials
// themselves are fetched in lib/storage.ts.
//
// - KEYS: the access key and secret entered in /admin (stored encrypted). Any
//   S3-compatible storage.
// - DEFAULT: the AWS SDK's default chain, with no key stored: environment
//   variables (AWS_ACCESS_KEY_ID …), web identity (EKS IRSA / Pod Identity),
//   the shared config files, the ECS task role, then the EC2 instance profile.
// - INSTANCE: the EC2 instance profile only (instance metadata, IMDSv2).
// - CONTAINER: the ECS task role only (the container credentials endpoint).
//
// Without keys the credentials are temporary and come from the AWS
// environment: AWS's recommendation over long-lived access keys.

export const STORAGE_AUTH_METHODS = ["KEYS", "DEFAULT", "INSTANCE", "CONTAINER"] as const;
export type StorageAuthMethod = (typeof STORAGE_AUTH_METHODS)[number];

export function parseStorageAuthMethod(raw: unknown): StorageAuthMethod | null {
  return typeof raw === "string" && (STORAGE_AUTH_METHODS as readonly string[]).includes(raw)
    ? (raw as StorageAuthMethod)
    : null;
}

export const usesKeys = (method: StorageAuthMethod) => method === "KEYS";

// Temporary credentials are fetched again this long before they expire.
export const REFRESH_BEFORE_MS = 5 * 60_000;

type Expiring = { expiration?: Date };

// A provider that asks `fetch` once and keeps the answer until it's about to
// expire (or forever without an expiration). One request at a time: callers
// meanwhile share it. A failure isn't kept.
export function keepCredentials<T extends Expiring>(fetch: () => Promise<T>, now: () => number = Date.now): () => Promise<T> {
  let current: T | null = null;
  let pending: Promise<T> | null = null;
  return () => {
    if (current && (!current.expiration || current.expiration.getTime() - now() > REFRESH_BEFORE_MS)) {
      return Promise.resolve(current);
    }
    pending ??= fetch().then(
      (value) => {
        current = value;
        pending = null;
        return value;
      },
      (err: unknown) => {
        pending = null;
        throw err;
      },
    );
    return pending;
  };
}
