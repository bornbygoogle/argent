import { defineConfig, defineProject } from 'vitest/config';
import { fileURLToPath, URL } from 'node:url';

const alias = { '@': fileURLToPath(new URL('./src', import.meta.url)) };

// Two environments: `api/` is pure Node (node:crypto, Request/Response),
// `src/` needs a DOM for React components and localStorage. Vitest 5 removed
// `environmentMatchGlobs`, so each tree is its own project instead.
export default defineConfig({
  resolve: { alias },
  test: {
    projects: [
      defineProject({
        resolve: { alias },
        test: {
          name: 'api',
          environment: 'node',
          include: ['api/**/*.test.ts'],
        },
      }),
      defineProject({
        resolve: { alias },
        test: {
          name: 'src',
          environment: 'happy-dom',
          include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
          setupFiles: ['./vitest.setup.ts'],
        },
      }),
    ],
  },
});
