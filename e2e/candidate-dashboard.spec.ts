import { test, expect, loginAs, waitForPageLoad } from './fixtures';

test('recovers profile and invite failures independently', async ({ page }) => {
    let profileAvailable = false;
    let invitesAvailable = false;
    await page.route('**/api/candidate', async (route) => {
        if (profileAvailable) await route.fulfill({ json: { success: true, data: null } });
        else await route.fulfill({ status: 503, json: { error: 'Unavailable' } });
    });
    await page.route('**/api/contacts?type=candidate', async (route) => {
        if (invitesAvailable) await route.fulfill({ json: [] });
        else await route.fulfill({ status: 503, json: { error: 'Unavailable' } });
    });

    await loginAs(page, 'candidate');
    await expect(page.getByRole('alert').filter({ hasText: 'Could not load your profile' })).toBeVisible();
    profileAvailable = true;
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Delete account' })).toBeVisible();
    await expect(page.getByText('Could not load recruiter invites.')).toBeVisible();
    invitesAvailable = true;
    await page.getByRole('button', { name: 'Retry invites' }).click();
    await expect(page.getByText('Could not load recruiter invites.')).toHaveCount(0);
    await expect(page.getByText('Loading recruiter invites…')).toHaveCount(0);
});

test.describe('Candidate Dashboard', () => {
    test.beforeEach(async ({ page }) => {
        await loginAs(page, 'candidate');
        await waitForPageLoad(page);
        // Extra wait for dashboard content to load
        await page.waitForTimeout(2000);
    });

    test('should display dashboard after login', async ({ page }) => {
        await expect(page).toHaveURL(/\/dashboard/);

        // Should have header with sign out button
        await expect(page.getByRole('button', { name: /sign out/i })).toBeVisible();
    });

    test('should display header with navigation', async ({ page }) => {
        // Header should have logo link
        await expect(page.getByRole('link', { name: /getfinaloffer/i })).toBeVisible();

        // Should have sign out button
        await expect(page.getByRole('button', { name: /sign out/i })).toBeVisible();
    });

    test('should have theme toggle', async ({ page }) => {
        // Look for theme toggle button
        const themeToggle = page.getByRole('button', { name: /dark mode|light mode|switch to/i });
        await expect(themeToggle).toBeVisible();
    });

    test('should be able to sign out', async ({ page }) => {
        // Look for sign out button in header
        const signOutButton = page.getByRole('button', { name: /sign out/i });
        await expect(signOutButton).toBeVisible();

        await signOutButton.click();
        await expect(page).toHaveURL((url) => url.pathname === '/' || url.pathname === '/auth');
    });

    test('should toggle dark mode', async ({ page }) => {
        // Find and click theme toggle
        const themeToggle = page.getByRole('button', { name: /dark mode|light mode|switch to/i });
        await expect(themeToggle).toBeVisible();

        await themeToggle.click();
        await page.waitForTimeout(500);

        // Verify header is still visible after toggle
        await expect(page.getByRole('button', { name: /sign out/i })).toBeVisible();
    });
});
