import { defineConfig, devices } from '@playwright/test';

const port = process.env.E2E_PORT || '3001';
if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    throw new Error('E2E_PORT must be a TCP port');
}
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
    testDir: './e2e',
    fullyParallel: false,
    forbidOnly: !!process.env.CI,
    retries: process.env.CI ? 2 : 0,
    timeout: 60_000,
    expect: { timeout: 15_000 },
    workers: 1,
    reporter: process.env.CI
        ? [['github'], ['html', { outputFolder: 'playwright-report' }], ['list']]
        : [['html', { outputFolder: 'playwright-report' }], ['list']],
    use: {
        baseURL,
        trace: 'on-first-retry',
        screenshot: 'only-on-failure',
        video: 'on-first-retry',
    },
    projects: [
        {
            name: 'chromium',
            use: { ...devices['Desktop Chrome'] },
        },
    ],
    webServer: {
        command: `node node_modules/next/dist/bin/next dev --hostname 127.0.0.1 --port ${port}`,
        env: {
            BETTER_AUTH_SECRET: 'playwright-only-secret-at-least-32-characters',
            BETTER_AUTH_URL: baseURL,
            AUTH_SIGN_IN_RATE_LIMIT_MAX: '100',
            NEXT_PUBLIC_APP_URL: baseURL,
            DATABASE_URL: process.env.E2E_DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5432/getoffer_e2e',
            REDIS_URL: process.env.E2E_REDIS_URL || 'redis://127.0.0.1:6379',
            GRAPH_SEARCH_MODE: 'off',
            OPENAI_API_KEY: 'unused-playwright-key',
            NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:1',
            SUPABASE_SERVICE_ROLE_KEY: 'unused-playwright-key',
            RESEND_API_KEY: '',
            HONEYCOMB_API_KEY: '',
        },
        url: baseURL,
        reuseExistingServer: false,
        timeout: 120 * 1000,
    },
});
