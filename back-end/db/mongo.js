import { MongoClient } from "mongodb";

const url = process.env.MONGO_URL;
export const mongoClient = new MongoClient(url);

export async function getMongoDb() {
  if (!mongoClient.topology?.isConnected?.()) {
    await mongoClient.connect();
  }
  return mongoClient.db(); // db name comes from connection string (/oilops)
}
