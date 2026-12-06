import { test, expect, loginAs, waitForPageLoad } from './fixtures';

const mockCandidate = {
    id: 'cand_1',
    name: 'Alex Johnson',
    title: 'Senior React Engineer',
    image: null,
    email: 'alex.johnson@example.com',
    location: 'San Francisco, CA',
    yearsExperience: 6,
    skills: ['React', 'TypeScript', 'Next.js', 'Node.js'],
    companyCleared: null,
    matchScore: 0.91,
    graphScore: 0.72,
    blendVariant: '65/35',
    graphMatches: [
        {
            seedSkill: 'frontend engineer',
            matchedSkill: 'React',
            relationType: 'RELATED_TO',
            depth: 1,
            path: ['frontend engineer', 'React'],
            idfScore: 1.2,
            contribution: 0.84,
        },
    ],
    matchHighlight: 'Built complex React design systems at scale.',
    bio: 'Frontend engineer focused on high-performance product experiences.',
    verificationStatus: 'verified',
    resumeUrl: 'https://example.com/resume.pdf',
    profilePreview: {
        id: 'cand_1',
        name: 'Alex Johnson',
        email: 'alex.johnson@example.com',
        image: null,
        title: 'Senior React Engineer',
        currentRole: 'Staff Frontend Engineer',
        location: 'San Francisco, CA',
        yearsExperience: 6,
        bio: 'Frontend engineer focused on high-performance product experiences.',
        verificationStatus: 'verified',
        resumeUrl: 'https://example.com/resume.pdf',
        skills: ['React', 'TypeScript', 'Next.js', 'Node.js'],
        interviewProgress: [
            {
                id: 'ip_1',
                companyId: 'co_1',
                companyName: 'Acme Inc',
                position: 'Senior Frontend Engineer',
                roundsCleared: 3,
                totalRounds: 4,
                status: 'On Hold',
                verificationStatus: 'verified',
                dateCleared: new Date().toISOString(),
            },
        ],
    },
};

test.describe('Recruiter Dashboard', () => {
    test.beforeEach(async ({ page }) => {
        await loginAs(page, 'recruiter');
        await waitForPageLoad(page);
    });

    test('should display recruiter dashboard after login', async ({ page }) => {
        await expect(page).toHaveURL(/\/dashboard/);
        await expect(page.getByRole('heading', { name: /welcome back/i })).toBeVisible();
    });

    test('should display recent outreach section', async ({ page }) => {
        await expect(page.getByText('Recent Outreach', { exact: true })).toBeVisible();
    });

    test('should navigate to candidate search', async ({ page }) => {
        const searchLink = page.getByRole('link', { name: /open candidate search/i });
        await expect(searchLink).toBeVisible();

        await searchLink.click();
        await page.waitForLoadState('domcontentloaded');
        await page.waitForTimeout(2000);

        await expect(page).toHaveURL(/\/recruiter\/candidates/);
    });

    test('should have sign out button', async ({ page }) => {
        await expect(page.getByRole('button', { name: /sign out/i })).toBeVisible();
    });

    test('should have theme toggle', async ({ page }) => {
        const themeToggle = page.getByRole('button', { name: /dark mode|light mode|switch to/i });
        await expect(themeToggle).toBeVisible();
    });
});

test('keeps recruiter actions available during outreach loading and pages the list', async ({ page }) => {
    let releaseOutreach: () => void = () => {};
    const delayedOutreach = new Promise<void>(resolve => { releaseOutreach = resolve; });
    const requestedPages: (string | null)[] = [];
    let pageTwoAvailable = false;
    let total = 21;
    const contacts = Array.from({ length: 21 }, (_, index) => ({
        id: `outreach-${index + 1}`,
        candidateId: `candidate-${index + 1}`,
        candidateName: `Fixture candidate ${index + 1}`,
        candidateTitle: 'Platform Engineer',
        contactedAt: '2026-01-01T00:00:00.000Z',
        status: index === 0 ? 'accepted' : index === 1 ? 'rejected' : 'pending',
    }));
    await page.route((url) => url.pathname === '/api/contacts' && url.searchParams.get('type') === 'recruiter', async (route) => {
        const requestedPage = new URL(route.request().url()).searchParams.get('page');
        requestedPages.push(requestedPage);
        if (requestedPage === '1') await delayedOutreach;
        if (requestedPage === '2' && !pageTwoAvailable) {
            await route.fulfill({ status: 503 });
            return;
        }
        const start = requestedPage === '2' ? 20 : 0;
        await route.fulfill({
            json: {
                contacts: contacts.slice(start, Math.min(start + 20, total)),
                total,
                counts: { accepted: 1, pending: total - 2, rejected: 1 },
            },
        });
    });

    try {
        await loginAs(page, 'recruiter');
        await expect(page.getByRole('link', { name: 'Open Candidate Search' })).toBeVisible();
        await expect(page.getByRole('link', { name: 'Job openings' })).toBeVisible();
        await expect(page.getByRole('status').filter({ hasText: 'Loading outreach' })).toBeVisible();
    } finally {
        releaseOutreach();
    }

    await expect(page.getByText('Showing 1–20 of 21 invites')).toBeVisible();
    expect([...new Set(requestedPages)]).toEqual(['1']);
    await expect(page.getByText('Fixture candidate 1', { exact: true })).toBeVisible();
    await expect(page.getByText('Fixture candidate 21', { exact: true })).toHaveCount(0);
    const pagination = page.getByRole('navigation', { name: 'Outreach pages' });
    await pagination.getByRole('button', { name: 'Next' }).click();
    await expect(page.getByRole('heading', { name: 'Recent Outreach' })).toBeFocused();
    await expect(page.getByText('Could not load outreach.')).toBeVisible();
    expect(requestedPages.at(-1)).toBe('2');
    await expect(page.getByText('Fixture candidate 1', { exact: true })).toHaveCount(0);

    pageTwoAvailable = true;
    await page.getByRole('button', { name: 'Retry outreach' }).click();
    await expect(page.getByText('Showing 21 of 21 invites')).toBeVisible();
    await expect(page.getByText('Fixture candidate 21', { exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Outreach summary' }).getByText('19', { exact: true })).toBeVisible();
    expect(requestedPages.slice(-2)).toEqual(['2', '2']);

    await pagination.getByRole('button', { name: 'Previous' }).click();
    await expect(page.getByText('Showing 1–20 of 21 invites')).toBeVisible();
    total = 20;
    await pagination.getByRole('button', { name: 'Next' }).click();
    await expect(page.getByText('Showing 1–20 of 20 invites')).toBeVisible();
    expect(requestedPages.slice(-2)).toEqual(['2', '1']);
    await expect(pagination).toHaveCount(0);
});

test.describe('Recruiter Candidate Search', () => {
    test.beforeEach(async ({ page }) => {
        await page.route('**/api/companies', async (route) => {
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify([{ id: 'co_1', name: 'Acme Inc' }]),
            });
        });
    });

    test('should render candidate results and send search/filter query params', async ({ page }) => {
        const searchRequests: string[] = [];
        const companyRequests: string[] = [];

        page.on('request', (request) => {
            if (new URL(request.url()).pathname === '/api/companies') {
                companyRequests.push(request.url());
            }
        });

        await page.route('**/api/recruiter/candidates**', async (route) => {
            searchRequests.push(route.request().url());
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({
                    success: true,
                    data: {
                        data: [mockCandidate],
                        total: 21,
                    },
                }),
            });
        });

        await loginAs(page, 'recruiter');
        await waitForPageLoad(page);
        await page.goto('/recruiter/candidates');
        await page.waitForLoadState('domcontentloaded');
        await expect(page.getByText('Alex Johnson')).toBeVisible();

        await page.getByRole('button', { name: 'Next', exact: true }).click();
        await expect.poll(() => searchRequests.at(-1)).toContain('page=2');
        await expect(page.getByRole('region', { name: 'Candidate results' })).toBeFocused();
        const trackedClick = page.waitForRequest((request) =>
            new URL(request.url()).pathname === '/api/analytics/batch' &&
            (request.postDataJSON() ?? []).some((event: { eventType: string }) => event.eventType === 'CLICK')
        );
        await page.getByRole('button', { name: 'View profile for Alex Johnson' }).click();
        expect((await trackedClick).postDataJSON()).toEqual(expect.arrayContaining([
            expect.objectContaining({ eventType: 'CLICK', metadata: expect.objectContaining({ rankPosition: 11 }) }),
        ]));
        await page.keyboard.press('Escape');
        const firstNewRequest = searchRequests.length;

        const query = page.getByRole('textbox', { name: 'Search candidates' });
        await expect(query).toHaveAttribute('maxlength', '500');
        await query.fill('React');
        await query.press('Enter');
        await expect.poll(() => searchRequests.at(-1)).toContain('search=React');
        const requestsForEdit = searchRequests.slice(firstNewRequest).map(url => new URL(url).searchParams);
        expect(requestsForEdit.map(params => [params.get('page'), params.get('search')])).toEqual([['1', 'React']]);

        expect(companyRequests).toHaveLength(0);
        await page.getByRole('button', { name: 'Filters', exact: true }).click();
        await page.getByRole('button', { name: 'Company', exact: true }).click();
        await page.getByRole('option', { name: 'Acme Inc', exact: true }).click();
        expect(companyRequests).toHaveLength(1);
        await expect.poll(() => searchRequests.at(-1)).toContain('companyId=co_1');
        await page.getByRole('button', { name: 'Experience', exact: true }).click();
        await page.getByRole('option', { name: '5+ years', exact: true }).click();
        await expect.poll(() => searchRequests.at(-1)).toContain('minYears=5');
        await page.keyboard.press('Escape');
        await page.getByRole('button', { name: 'Remove company filter' }).click();
        await expect.poll(() => {
            const params = new URL(searchRequests.at(-1)!).searchParams;
            return { company: params.has('companyId'), experience: params.get('minYears') };
        }).toEqual({ company: false, experience: '5' });
        await expect(page.getByRole('button', { name: 'Remove experience filter' })).toBeVisible();
    });

    test('recovers from a malformed search response and a company lookup failure', async ({ page }) => {
        let companiesAvailable = false;
        let searchAvailable = false;
        await page.route('**/api/companies', async (route) => {
            if (!companiesAvailable) await route.fulfill({ status: 503, json: { error: 'Unavailable' } });
            else await route.fulfill({ json: [{ id: 'co_1', name: 'Acme Inc' }] });
        });
        await page.route('**/api/recruiter/candidates**', async (route) => {
            if (!searchAvailable) await route.fulfill({ json: { success: true, data: { total: 1 } } });
            else await route.fulfill({ json: { success: true, data: { data: [mockCandidate], total: 1 } } });
        });

        await loginAs(page, 'recruiter');
        await page.goto('/recruiter/candidates');
        await expect(page.getByRole('heading', { name: 'Search unavailable' })).toBeVisible();
        searchAvailable = true;
        await page.getByRole('button', { name: 'Retry search' }).click();
        await expect(page.getByRole('heading', { name: 'Alex Johnson' })).toBeVisible();
        await page.getByRole('button', { name: 'Filters', exact: true }).click();
        await page.getByRole('button', { name: 'Company', exact: true }).click();
        await expect(page.getByText('Could not load companies.')).toBeVisible();
        companiesAvailable = true;
        await page.getByRole('button', { name: 'Retry companies' }).click();
        await expect(page.getByRole('option', { name: 'Acme Inc', exact: true })).toBeVisible();
    });

    test('validates the legacy company filter with the canonical rules', async ({ page }) => {
        await loginAs(page, 'recruiter');

        const invalid = await page.request.get(`/api/recruiter/candidates?company=${'a'.repeat(129)}`);
        expect(invalid.status()).toBe(422);
        expect((await invalid.json()).details.errors).toContainEqual(expect.objectContaining({ field: 'companyId' }));

        const canonical = await page.request.get('/api/recruiter/candidates?companyId=co_1');
        const legacy = await page.request.get('/api/recruiter/candidates?company=%20co_1%20');
        expect(canonical.ok()).toBe(true);
        expect(legacy.ok()).toBe(true);
        expect(await legacy.json()).toEqual(await canonical.json());
    });

    test('should show explicit access error state for 403 responses', async ({ page }) => {
        await page.route('**/api/recruiter/candidates**', async (route) => {
            await route.fulfill({
                status: 403,
                contentType: 'application/json',
                body: JSON.stringify({
                    error: 'Recruiter access required',
                    code: 'FORBIDDEN',
                }),
            });
        });

        await loginAs(page, 'recruiter');
        await waitForPageLoad(page);
        await page.waitForTimeout(500);
        await page.goto('/recruiter/candidates');
        await page.waitForLoadState('domcontentloaded');

        await expect(page.getByRole('heading', { name: 'Recruiter access required' })).toBeVisible();
        await expect(page.getByRole('status').filter({ hasText: /Recruiter access required/i }))
            .toContainText(/profile is missing/i);
    });

    test('should open profile modal without calling candidate detail endpoint again', async ({ page }) => {
        let candidateDetailsRequests = 0;

        await page.route('**/api/recruiter/candidates**', async (route) => {
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({
                    success: true,
                    data: {
                        data: [mockCandidate],
                        total: 1,
                    },
                }),
            });
        });

        page.on('request', (request) => {
            if (/\/api\/candidate\/[^/?]+/.test(request.url())) {
                candidateDetailsRequests += 1;
            }
        });

        await loginAs(page, 'recruiter');
        await waitForPageLoad(page);
        await page.goto('/recruiter/candidates');
        await page.waitForLoadState('domcontentloaded');

        await page.getByRole('button', { name: /view profile/i }).click();

        await expect(page.getByText(/Interview Timeline/i)).toBeVisible();
        await expect(page.getByText(/alex.johnson@example.com/i)).toBeVisible();
        expect(candidateDetailsRequests).toBe(0);
    });

    test('should show graph match explanation popover when graph data is present', async ({ page }) => {
        await page.route('**/api/recruiter/candidates**', async (route) => {
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({
                    success: true,
                    data: {
                        data: [mockCandidate],
                        total: 1,
                    },
                }),
            });
        });

        await loginAs(page, 'recruiter');
        await waitForPageLoad(page);
        await page.goto('/recruiter/candidates');
        await page.waitForLoadState('domcontentloaded');

        const graphBadge = page.getByRole('button', { name: /related skill match/i });
        await expect(graphBadge).toBeVisible();
        await graphBadge.click();

        await expect(page.getByText(/graph match reasoning/i)).toBeVisible();
        await expect(page.getByText('path: frontend engineer -> React', { exact: true })).toBeVisible();
    });
});
