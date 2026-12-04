import { test as base, expect, type Page } from '@playwright/test';

export const CANDIDATE_CREDENTIALS = {
  email: 'a@a.com',
  password: '123456789',
};

export const RECRUITER_CREDENTIALS = {
  email: 'harsh@airbnb.com',
  password: '123456789',
};

export const test = base.extend<{
  candidatePage: Page;
  recruiterPage: Page;
}>({
  candidatePage: async ({ browser, baseURL }, use) => {
    const context = await browser.newContext({ baseURL });
    const page = await context.newPage();
    await loginAs(page, 'candidate');
    await use(page);
    await context.close();
  },
  recruiterPage: async ({ browser, baseURL }, use) => {
    const context = await browser.newContext({ baseURL });
    const page = await context.newPage();
    await loginAs(page, 'recruiter');
    await use(page);
    await context.close();
  },
});

export { expect };

export async function loginAs(page: Page, role: 'candidate' | 'recruiter') {
  const credentials = role === 'candidate' ? CANDIDATE_CREDENTIALS : RECRUITER_CREDENTIALS;

  const response = await page.request.post('/api/auth/sign-in/email', {
    data: credentials,
  });
  await expect(response).toBeOK();
  await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL(/\/dashboard$/);
}

export async function waitForPageLoad(page: Page) {
  await page.waitForLoadState('domcontentloaded');
  await page.waitForTimeout(1000);
}

export async function takeScreenshot(page: Page, name: string) {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  await page.screenshot({
    path: `playwright-screenshots/${name}-${timestamp}.png`,
    fullPage: true,
  });
}
