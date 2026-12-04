import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Alle Testdateien teilen sich eine Test-Datenbank, daher nacheinander.
    fileParallelism: false,
    testTimeout: 20000,
    hookTimeout: 30000,
  },
});
