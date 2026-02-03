
export const config = {
  port: Number(process.env.PORT || 5000),
  pg: {
    host: process.env.PGHOST,
    port: process.env.PGPORT,
    database: process.env.PGDATABASE,
    user: process.env.PGUSER,
    password: process.env.PGPASSWORD,
  },
  redisUrl: process.env.REDIS_URL,
  mongoUrl: process.env.MONGO_URL,
  mongoDb: process.env.MONGO_DB || "oilops",
  aws: {
    region: process.env.AWS_REGION,
    bucket: process.env.S3_BUCKET,
    presignExpires: Number(process.env.S3_PRESIGN_EXPIRES || 600),
  },
};
