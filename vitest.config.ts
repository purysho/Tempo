import { defineConfig } from 'vitest/config';

export default defineConfig({
  define: {
    __DESKTOP__: 'false',
    __APP_VERSION__: JSON.stringify('1.0.0'),
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    reporters: ['default'],
  },
});
