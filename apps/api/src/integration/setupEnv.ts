import { assertSafeTestMongoUri } from './testDb.js';

const testUri = assertSafeTestMongoUri(
  process.env.MONGO_TEST_URI?.trim() || 'mongodb://127.0.0.1:27017/conote_test'
);
process.env.MONGO_TEST_URI = testUri;
process.env.MONGO_URI = testUri;
