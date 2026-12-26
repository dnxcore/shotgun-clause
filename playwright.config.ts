import { defineConfig } from '@playwright/test';

// Real transactions on a real network: testnet by default, or the private one that
// `npm run local -- --no-page` starts (set VITE_NETWORK=local), as CI does.
export default defineConfig({
  testDir: 'tests',
  timeout: 300_000,
  expect: { timeout: 90_000 },
  workers: 1,
  retries: 0,
  use: {
    baseURL: 'http://localhost:5716',
    actionTimeout: 90_000,
    trace: 'retain-on-failure',
  },
  webServer: {
    // A dev server may already be open (the demo), and this Vite allows one unless told.
    command: 'npx vite web --port 5716 --strictPort --bypass-lock',
    url: 'http://localhost:5716',
    reuseExistingServer: false,
  },
});
