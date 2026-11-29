import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // Set at the root, which the three inline projects below inherit. Worker threads start faster than the default forked processes, and no test needs a process of its own.
    pool: 'threads',
    projects: [
      {
        // Component tests need a DOM environment + jest-dom matchers.
        test: {
          name: 'dom',
          include: ['src/components/**/*.test.tsx'],
          environment: 'happy-dom',
          globals: true,
          setupFiles: ['src/test-setup.ts', 'src/test-setup-dom.ts'],
        },
      },
      {
        // Pure store/solver/data tests run in Node.
        test: {
          name: 'node',
          include: ['src/**/*.test.ts'],
          environment: 'node',
          globals: true,
          setupFiles: ['src/test-setup.ts'],
        },
      },
      {
        // Build-script tests (icon compositing, etc.) — plain Node, no DOM.
        test: {
          name: 'scripts',
          include: ['scripts/__tests__/**/*.test.{js,ts}'],
          environment: 'node',
          globals: true,
        },
      },
    ],
  },
})
