import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import { HeadBucketCommand, S3Client } from "@aws-sdk/client-s3";
import { fromContainerMetadata, fromInstanceMetadata } from "@aws-sdk/credential-providers";
import { REFRESH_BEFORE_MS, keepCredentials, parseStorageAuthMethod } from "../src/lib/storage-auth";

// How the app signs in to file storage (lib/storage-auth.ts, lib/storage.ts):
// the methods, keeping temporary credentials, and the AWS SDK's instance
// profile and task role providers against a stand-in for the AWS endpoints.
//   pnpm --filter web test:unit

describe("storage authentication methods", () => {
  test("only the known methods", () => {
    for (const method of ["KEYS", "DEFAULT", "INSTANCE", "CONTAINER"]) assert.equal(parseStorageAuthMethod(method), method);
    for (const bad of ["", "keys", "ROLE", null, undefined, 1]) assert.equal(parseStorageAuthMethod(bad), null, String(bad));
  });
});

describe("keeping temporary credentials", () => {
  test("asked once until shortly before they expire, then again", async () => {
    let now = 1_000_000;
    let calls = 0;
    const keep = keepCredentials(async () => ({ id: ++calls, expiration: new Date(now + 60 * 60_000) }), () => now);
    assert.equal((await keep()).id, 1);
    now += 60 * 60_000 - REFRESH_BEFORE_MS - 1;
    assert.equal((await keep()).id, 1);
    now += 2;
    assert.equal((await keep()).id, 2);
  });

  test("without an expiration: kept", async () => {
    let calls = 0;
    const keep = keepCredentials(async () => ({ id: ++calls, expiration: undefined }));
    await keep();
    await keep();
    assert.equal(calls, 1);
  });

  test("callers at the same time share one request; a failure isn't kept", async () => {
    let calls = 0;
    let fail = true;
    const keep = keepCredentials(async () => {
      calls++;
      await new Promise((resolve) => setTimeout(resolve, 10));
      if (fail) throw new Error("unreachable");
      return { id: calls, expiration: undefined };
    });
    const results = await Promise.allSettled([keep(), keep(), keep()]);
    assert.equal(calls, 1);
    assert.ok(results.every((r) => r.status === "rejected"));
    fail = false;
    assert.equal((await keep()).id, 2);
  });
});

describe("credentials from the AWS environment", () => {
  const expiration = new Date(Date.now() + 60 * 60_000).toISOString();
  const authorizations: string[] = [];
  // The instance metadata (IMDSv2: a token first), the container credentials
  // endpoint, and S3 (records how requests are signed).
  const server = http.createServer((req, res) => {
    const json = (body: unknown) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (req.method === "PUT" && req.url === "/latest/api/token") return res.end("token-1");
    if (req.url?.startsWith("/latest/meta-data/iam/security-credentials/")) {
      if (req.headers["x-aws-ec2-metadata-token"] !== "token-1") return res.writeHead(401).end();
      if (req.url.endsWith("/")) return res.end("knowlective-role");
      return json({ Code: "Success", AccessKeyId: "ASIAINSTANCE", SecretAccessKey: "s1", Token: "t1", Expiration: expiration });
    }
    if (req.url === "/task-credentials") {
      return json({ AccessKeyId: "ASIATASK", SecretAccessKey: "s2", Token: "t2", Expiration: expiration });
    }
    authorizations.push(String(req.headers.authorization ?? ""));
    res.writeHead(200).end();
  });
  let base = "";
  const saved = { ...process.env };
  before(async () => {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    process.env.AWS_EC2_METADATA_SERVICE_ENDPOINT = base;
    process.env.AWS_CONTAINER_CREDENTIALS_FULL_URI = `${base}/task-credentials`;
  });
  after(async () => {
    process.env = saved;
    await new Promise((resolve) => server.close(resolve));
  });

  const signedWith = async (credentials: ReturnType<typeof fromInstanceMetadata>) => {
    const client = new S3Client({ endpoint: base, region: "ap-northeast-1", forcePathStyle: true, credentials, maxAttempts: 1 });
    try {
      await client.send(new HeadBucketCommand({ Bucket: "knowlective" }));
    } finally {
      client.destroy();
    }
    return authorizations.at(-1) ?? "";
  };

  test("the EC2 instance profile", async () => {
    const credentials = keepCredentials(fromInstanceMetadata({ timeout: 3_000, maxRetries: 0 }));
    assert.match(await signedWith(credentials), /Credential=ASIAINSTANCE\/\d{8}\/ap-northeast-1\/s3\//);
  });

  test("the ECS task role", async () => {
    const credentials = keepCredentials(fromContainerMetadata({ timeout: 3_000, maxRetries: 0 }));
    assert.match(await signedWith(credentials), /Credential=ASIATASK\/\d{8}\/ap-northeast-1\/s3\//);
  });
});
