import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
    environmentOptions: {
      happyDOM: { url: 'http://localhost:5173/' },
    },
  },
});
