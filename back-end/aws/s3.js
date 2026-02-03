// back-end/aws/s3.js
import { S3Client, PutObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const REGION = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || "us-east-1";
const BUCKET = process.env.S3_BUCKET;

if (!BUCKET) {
  console.warn("⚠️  S3_BUCKET is not set in environment (.env)");
}

export const s3 = new S3Client({ region: REGION });

// ---------- helpers ----------
export function buildS3Key({ reportId, filename }) {
  return `reports/${reportId}/${filename}`;
}

export async function uploadToS3({ key, body, contentType }) {
  if (!BUCKET) throw new Error("S3_BUCKET is missing");
  if (!key) throw new Error("uploadToS3: key is required");

  const cmd = new PutObjectCommand({
    Bucket: BUCKET,
    Key: key,
    Body: body,
    ContentType: contentType,
  });

  await s3.send(cmd);
  return { bucket: BUCKET, key };
}

// This is the basic presigned GET
export async function getPresignedGetUrl(key, expiresInSec = 600) {
  if (!BUCKET) throw new Error("S3_BUCKET is missing");
  if (!key) throw new Error("getPresignedGetUrl: key is required");

  const cmd = new GetObjectCommand({
    Bucket: BUCKET,
    Key: key,
  });

  return getSignedUrl(s3, cmd, { expiresIn: expiresInSec });
}

// ✅ Alias export to match your existing route import name
export async function getPresignedDownloadUrl(key, expiresInSec = 600) {
  return getPresignedGetUrl(key, expiresInSec);
}
