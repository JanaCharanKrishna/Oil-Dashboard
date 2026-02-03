import { S3Client } from "@aws-sdk/client-s3";

const provider = (process.env.S3_PROVIDER || "aws").toLowerCase();

export const s3 = new S3Client({
  region: process.env.AWS_REGION || "ap-south-1",

  credentials: {
    accessKeyId: process.env.S3_ACCESS_KEY_ID || process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY || process.env.AWS_SECRET_ACCESS_KEY,
  },

  ...(provider === "minio"
    ? {
        endpoint: process.env.S3_ENDPOINT,   // e.g. http://localhost:9000
        forcePathStyle: true,                // ✅ critical for MinIO
      }
    : {}),
});
