import { defineConfig } from 'vitest/config';

const testUri = process.env.MONGO_TEST_URI?.trim() || 'mongodb://127.0.0.1:27017/conote_test';

export default defineConfig({
  test: {
    include: ['src/**/*.integration.test.ts'],
    exclude: ['dist/**', 'node_modules/**'],
    setupFiles: ['src/integration/setupEnv.ts'],
    testTimeout: 30000,
    hookTimeout: 30000,
    fileParallelism: false,
    env: {
      NODE_ENV: 'test',
      MONGO_TEST_URI: testUri,
      MONGO_URI: testUri,
      AUTH_RATE_LIMIT_MAX_REQUESTS: '1000',
      RATE_LIMIT_MAX_REQUESTS: '1000',
      INVITE_RATE_LIMIT_MAX_REQUESTS: '1000',
      SHARE_LINK_RATE_LIMIT_MAX_REQUESTS: '1000'
    }
  }
});
