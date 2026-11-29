import assert from "node:assert/strict";
import { test } from "node:test";
import { createSpacesClient, presignSizedUpload } from "../lib/sirah/spaces";

test("messaging upload URL signs its content length and type", async () => {
  const client = createSpacesClient({ endpoint: "https://example.invalid", region: "test", bucket: "test", key: "test", secret: "test" });
  const url = await presignSizedUpload("sirah/classroom/test/file.pdf", "application/pdf", 1024, { client, bucket: "test" });
  const signed = new URL(url).searchParams.get("X-Amz-SignedHeaders")?.split(";") ?? [];
  assert.ok(signed.includes("content-length"));
  assert.ok(signed.includes("content-type"));
});
