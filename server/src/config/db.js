import mongoose from 'mongoose';
import { env } from './env.js';

export async function connectDB() {
  mongoose.set('strictQuery', true);

  if (env.nodeEnv !== 'test') {
    mongoose.connection.on('connected', () => {
      console.log(`[db] MongoDB connected: ${mongoose.connection.host}`);
    });
    mongoose.connection.on('error', (err) => {
      console.error(`[db] MongoDB error: ${err.message}`);
    });
  }

  await mongoose.connect(env.mongoUri, {
    serverSelectionTimeoutMS: env.nodeEnv === 'test' ? 2000 : 10000,
  });

  return mongoose.connection;
}
