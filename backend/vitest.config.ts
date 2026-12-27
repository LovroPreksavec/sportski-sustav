import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'], testTimeout: 20000, fileParallelism: false,
    // Testovi otvaraju puno računa s iste adrese; ograničenje po IP-u ovdje ne smije smetati.
    env: { REGISTER_LIMIT_PER_HOUR: '1000' },
  },
});
