import { PutObjectCommand } from "@aws-sdk/client-s3";
import { s3 } from "../aws/s3Client.js";

export async function putToS3({ bucket, key, body, contentType }) {
  await s3.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: body,
      ContentType: contentType,
    })
  );
  return key;
}
