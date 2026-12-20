import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

const alias = {
  '@shared': resolve('src/shared'),
  '@main': resolve('electron/main'),
  '@renderer': resolve('src/renderer'),
};

export default defineConfig({
  resolve: { alias },
  test: {
    projects: [
      {
        resolve: { alias },
        test: {
          name: 'pure',
          environment: 'node',
          include: ['tests/unit/**/*.spec.ts'],
        },
      },
      {
        resolve: { alias },
        test: {
          name: 'native',
          environment: 'node',
          include: ['tests/native/**/*.spec.ts'],
          testTimeout: 15000,
        },
      },
    ],
  },
});
