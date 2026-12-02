import "server-only";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { contentDisposition, createSpacesClient, spacesConfig, type SpacesConfig } from "@/lib/sirah/spaces";
import { recordingSpacesConfig, RecordingStorageConfigError } from "@/lib/lms/recording-storage";

/* The two private buckets a resource file can live in, behind one small
 * interface so the preview pipeline and routes need not care which:
 *   "attachment" -> LmsResource.fileKey, the direct-upload bucket (SPACES_*)
 *   "stored"     -> LmsResource.storageKey, the classroom bucket (SIRAH_SPACES_*)
 * Derived previews and thumbnails are written to the same bucket as their
 * source file. Nothing here produces a public URL: every read is a presigned
 * GET with a short expiry. Tests swap stores in through fileStorageRuntime. */

export type BucketName = "attachment" | "stored";

export type FileStore = {
  get(key: string): Promise<Uint8Array>;
  put(key: string, body: Uint8Array, contentType: string): Promise<void>;
  delete(key: string): Promise<void>;
  /** A presigned GET. `inline` previews in the browser; otherwise it downloads. */
  sign(input: { key: string; contentType: string | null; filename: string; inline: boolean; expiresIn: number }): Promise<string>;
};

export class FileStorageNotConfigured extends Error {
  constructor(bucket: BucketName) {
    super(`File storage (${bucket}) is not configured.`);
  }
}

function s3Store(config: SpacesConfig): FileStore {
  const client: S3Client = createSpacesClient(config);
  const Bucket = config.bucket;
  return {
    async get(key) {
      const object = await client.send(new GetObjectCommand({ Bucket, Key: key }));
      if (!object.Body) throw new Error("Empty object body.");
      return object.Body.transformToByteArray();
    },
    async put(key, body, contentType) {
      await client.send(new PutObjectCommand({ Bucket, Key: key, Body: body, ContentType: contentType, ACL: "private" }));
    },
    async delete(key) {
      await client.send(new DeleteObjectCommand({ Bucket, Key: key }));
    },
    sign({ key, contentType, filename, inline, expiresIn }) {
      return getSignedUrl(
        client,
        new GetObjectCommand({
          Bucket,
          Key: key,
          // A download is always an opaque attachment; a preview keeps its real type.
          ResponseContentType: inline ? contentType || "application/octet-stream" : "application/octet-stream",
          ResponseContentDisposition: contentDisposition(filename, inline),
          ResponseCacheControl: "private, max-age=0, no-store",
        }),
        { expiresIn },
      );
    },
  };
}

function configFor(bucket: BucketName): SpacesConfig {
  if (bucket === "stored") {
    const config = spacesConfig();
    if (!config) throw new FileStorageNotConfigured(bucket);
    return config;
  }
  try {
    return recordingSpacesConfig();
  } catch (error) {
    if (error instanceof RecordingStorageConfigError) throw new FileStorageNotConfigured(bucket);
    throw error;
  }
}

const cache = new Map<BucketName, FileStore>();

export const fileStorageRuntime = {
  /** Tests replace this to supply in-memory stores. */
  open: (bucket: BucketName): FileStore => {
    const existing = cache.get(bucket);
    if (existing) return existing;
    const store = s3Store(configFor(bucket));
    cache.set(bucket, store);
    return store;
  },
};

export const fileStore = (bucket: BucketName) => fileStorageRuntime.open(bucket);
