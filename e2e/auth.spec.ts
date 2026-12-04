import { test, expect } from '@playwright/test';
import { CANDIDATE_CREDENTIALS, RECRUITER_CREDENTIALS } from './fixtures';

test.describe('Authentication', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/auth');
    await page.waitForLoadState('domcontentloaded');
  });

  test('renders auth page and login controls', async ({ page }) => {
    await expect(page.getByRole('heading', { name: /welcome back/i })).toBeVisible();
    await expect(page.getByPlaceholder(/name@company\.com/i)).toBeVisible();
    await expect(page.locator('input[type="password"]').first()).toBeVisible();
    await expect(page.getByRole('button', { name: /sign in/i })).toBeVisible();
  });

  test('shows remember me checkbox', async ({ page }) => {
    await expect(page.getByRole('checkbox', { name: /remember me/i })).toBeVisible();
  });

  test('candidate login redirects to dashboard', async ({ page }) => {
    await page.getByPlaceholder(/name@company\.com/i).fill(CANDIDATE_CREDENTIALS.email);
    await page.locator('input[type="password"]').first().fill(CANDIDATE_CREDENTIALS.password);
    await page.getByRole('button', { name: /sign in/i }).click();

    await page.waitForURL('**/dashboard', { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(/\/dashboard/);
  });

  test('recruiter login redirects to dashboard', async ({ page }) => {
    await page.getByPlaceholder(/name@company\.com/i).fill(RECRUITER_CREDENTIALS.email);
    await page.locator('input[type="password"]').first().fill(RECRUITER_CREDENTIALS.password);
    await page.getByRole('button', { name: /sign in/i }).click();

    await page.waitForURL('**/dashboard', { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(/\/dashboard/);
  });

  test('invalid credentials keep user on auth flow', async ({ page }) => {
    await page.getByPlaceholder(/name@company\.com/i).fill('invalid@email.com');
    await page.locator('input[type="password"]').first().fill('wrongpassword');
    await page.getByRole('button', { name: /sign in/i }).click();

    await page.waitForTimeout(2000);

    const stillOnAuth = page.url().includes('/auth');
    const hasError = await page.locator('[role="alert"]').isVisible().catch(() => false);
    expect(stillOnAuth || hasError).toBe(true);
  });

  test('shows sign up action', async ({ page }) => {
    await expect(page.getByRole('button', { name: /sign up/i })).toBeVisible();
  });

  test('recruiter signup keeps typed account details when switching roles', async ({ page }) => {
    await page.getByRole('button', { name: 'Sign up', exact: true }).click();
    await page.getByLabel('Full Name').fill('Recruiter Fixture');
    await page.getByRole('button', { name: 'Recruiter', exact: true }).click();
    await expect(page.getByLabel('Full Name')).toHaveValue('Recruiter Fixture');
    await expect(page.getByLabel('Work email')).toBeVisible();
  });

  test('expired session cookie leaves sign-in and recovery reachable', async ({ page, context }) => {
    await context.addCookies([{ name: 'better-auth.session_token', value: 'expired', url: page.url() }]);
    await page.reload();
    await expect(page.getByRole('button', { name: 'Sign In' })).toBeVisible();
    await page.getByRole('link', { name: 'Forgot password?' }).click();
    await expect(page.getByRole('heading', { name: 'Reset password' })).toBeVisible();
    await page.getByLabel('Email').fill('reset-check@example.invalid');
    await page.getByRole('button', { name: 'Send reset link' }).click();
    await expect(page.getByRole('status')).toContainText('If an account exists');
  });

  test('candidate account cannot self-promote or access reviewer endpoints', async ({ page }) => {
    const login = await page.request.post('/api/auth/sign-in/email', { data: CANDIDATE_CREDENTIALS });
    expect(login.ok()).toBe(true);
    const promote = await page.request.post('/api/recruiter', {
      data: { inviteCode: 'a'.repeat(43), role: 'recruiter' },
    });
    expect(promote.status()).toBe(400);
    const invalidInvite = await page.request.post('/api/recruiter', { data: { inviteCode: 'a'.repeat(43) } });
    expect(invalidInvite.status()).toBe(403);
    expect((await page.request.get('/api/verification/review')).status()).toBe(403);
    const decision = await page.request.post('/api/verification/review', {
      data: { requestId: 'auth-check', decision: 'approved' },
    });
    expect(decision.status()).toBe(403);
    const session = await page.request.get('/api/auth/get-session');
    await expect(session.json()).resolves.toMatchObject({ user: { role: 'candidate' } });
  });
});
