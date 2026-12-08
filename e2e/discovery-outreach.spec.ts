import { randomUUID } from "node:crypto";
import { expect, test, RECRUITER_CREDENTIALS } from "./fixtures";

test("filters, archives, and reopens a shortlist without losing its candidates", async ({ recruiterPage: page, playwright, baseURL }) => {
  const candidate = await playwright.request.newContext({ baseURL });
  try {
    const signup = await candidate.post("/api/auth/sign-up/email", {
      data: { name: "Shortlist Fixture", email: `shortlist-${randomUUID()}@example.test`, password: "fixture-password-only" },
    });
    await expect(signup).toBeOK();
    const { user: { id: candidateId } } = await signup.json();
    await expect(await candidate.post("/api/candidate", {
      data: { professionalTitle: "Engineer", yearsExperience: 4, location: "Remote" },
    })).toBeOK();

    await page.goto("/recruiter/openings?candidate=" + candidateId);
    const title = page.getByRole("textbox", { name: "Job title", exact: true });
    await title.fill("Workflow Lead");
    await page.getByRole("button", { name: "Create opening" }).click();
    await expect(page).toHaveURL((url) => url.searchParams.has("opening") && url.searchParams.get("candidate") === candidateId);
    await expect(page.getByRole("textbox", { name: "Opening title" })).toHaveValue("Workflow Lead");
    await expect(title).toHaveValue("");
    await page.getByRole("button", { name: "Add Shortlist Fixture to this shortlist" }).click();
    await expect(page.getByText("Shortlist Fixture is already on this shortlist.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Add Shortlist Fixture to this shortlist" })).toHaveCount(0);

    await page.getByRole("combobox", { name: "Status for Shortlist Fixture" }).selectOption("interviewing");
    await page.getByRole("combobox", { name: "Assignee for Shortlist Fixture" }).selectOption({ label: "E2E Recruiter" });
    await page.getByRole("button", { name: "Save assignment" }).click();

    await page.setViewportSize({ width: 390, height: 844 });
    const candidateRow = page.getByText("Shortlist Fixture", { exact: true });
    await page.getByRole("searchbox", { name: "Search shortlist" }).fill("engineer");
    await page.getByRole("combobox", { name: "Stage", exact: true }).selectOption("interviewing");
    const assigneeFilter = page.getByRole("combobox", { name: "Assignee", exact: true });
    await assigneeFilter.selectOption("mine");
    await expect(candidateRow).toBeVisible();
    await assigneeFilter.selectOption("unassigned");
    await expect(page.getByText("No candidates match your filters.")).toBeVisible();
    await expect(candidateRow).toHaveCount(0);
    await page.getByRole("button", { name: "Clear filters" }).click();
    await expect(candidateRow).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);

    const opening = new URL(page.url()).searchParams.get("opening");
    const openingPath = "/api/recruiter/openings/" + opening;
    const archive = { action: "set-archived", archived: true };
    const archiveResponse = page.waitForResponse((response) =>
      response.url().endsWith(openingPath) && response.request().method() === "PATCH");
    await page.getByRole("button", { name: "Archive opening" }).click();
    expect((await archiveResponse).ok()).toBeTruthy();
    await expect(page.getByRole("button", { name: "Reopen opening" })).toBeVisible();
    await expect(candidateRow).toBeVisible();
    await expect(page.getByRole("button", { name: "Remove Shortlist Fixture" })).toHaveCount(0);
    const repeated = await page.request.patch(openingPath, { data: archive });
    await expect(repeated).toBeOK();
    const { data: savedOpening } = await repeated.json();
    expect(savedOpening.archivedAt).toEqual(expect.any(String));
    const blocked = await page.request.patch(openingPath, { data: { action: "remove", candidateId } });
    expect(blocked.status()).toBe(409);

    await page.getByRole("button", { name: "Reopen opening" }).click();
    await expect(page.getByRole("button", { name: "Archive opening" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Remove Shortlist Fixture" })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Status for Shortlist Fixture" })).toHaveValue("interviewing");
  } finally {
    await candidate.dispose();
  }
});

test("discovery pause and invite blocking apply to recruiter workflows", async ({ playwright, baseURL }) => {
  test.setTimeout(180_000);
  const candidate = await playwright.request.newContext({ baseURL });
  const recruiter = await playwright.request.newContext({ baseURL });
  const email = `flow-${randomUUID()}@example.test`;
  const candidateName = "Discovery Fixture";

  try {
    const signup = await candidate.post("/api/auth/sign-up/email", {
      data: { name: candidateName, email, password: "fixture-password-only" },
    });
    await expect(signup).toBeOK();
    const { user: { id: candidateId } } = await signup.json();
    await expect(await candidate.post("/api/candidate", {
      data: { professionalTitle: "Engineer", yearsExperience: 4, location: "Remote" },
    })).toBeOK();

    await expect(await recruiter.post("/api/auth/sign-in/email", { data: RECRUITER_CREDENTIALS })).toBeOK();
    const browsePath = "/api/recruiter/candidates?pageSize=1";
    const browse = await recruiter.get(browsePath);
    await expect(browse).toBeOK();
    const visible = (await browse.json()).data;
    expect(visible.data).toEqual([expect.objectContaining({ id: candidateId, profilePreview: expect.objectContaining({ email: "" }) })]);

    const opening = await recruiter.post("/api/recruiter/openings", {
      data: { title: "Platform Engineer", requirements: "Own PostgreSQL operations" },
    });
    await expect(opening).toBeOK();
    const { data: { id: openingId } } = await opening.json();
    const shortlistPath = "/api/recruiter/openings/" + openingId;
    const profilePath = "/api/candidate/" + candidateId;

    const add = { data: { action: "add", candidateId } };
    await expect(await recruiter.patch(shortlistPath, add)).toBeOK();
    await expect(await recruiter.patch(shortlistPath, add)).toBeOK();
    const shortlist = await (await recruiter.get(shortlistPath)).json();
    expect(shortlist.data.entries).toEqual([
      expect.objectContaining({ id: candidateId, name: candidateName, status: "shortlisted" }),
    ]);

    const invite = { data: { candidateUserId: candidateId } };
    const sent = await recruiter.post("/api/contacts", invite);
    await expect(sent).toBeOK();
    expect(await sent.json()).toMatchObject({ alreadyInvited: false });
    const duplicate = await recruiter.post("/api/contacts", invite);
    expect(await duplicate.json()).toMatchObject({ alreadyInvited: true });
    const inbox = await (await candidate.get("/api/contacts")).json();
    expect(inbox).toHaveLength(1);

    await expect(await candidate.patch("/api/contacts", {
      data: { contactId: inbox[0].id, status: "accepted" },
    })).toBeOK();
    expect((await (await recruiter.get(profilePath)).json()).user.email).toBe(email);
    await expect(await candidate.patch("/api/contacts", {
      data: { contactId: inbox[0].id, status: "blocked" },
    })).toBeOK();
    expect((await (await recruiter.get(profilePath)).json()).user.email).toBe("");
    expect((await recruiter.post("/api/contacts", invite)).status()).toBe(404);

    await expect(await candidate.put("/api/candidate/preferences", {
      data: { discoverable: false, targetRoles: "Platform", workPreference: "remote", availability: "available" },
    })).toBeOK();
    expect((await recruiter.get(profilePath)).status()).toBe(404);
    expect((await (await recruiter.get(shortlistPath)).json()).data.entries).toEqual([]);
    const paused = await recruiter.get(browsePath);
    await expect(paused).toBeOK();
    const results = (await paused.json()).data;
    expect(results.total).toBe(visible.total - 1);
    expect(results.data.map(({ id }: { id: string }) => id)).not.toContain(candidateId);
  } finally {
    await Promise.all([candidate.dispose(), recruiter.dispose()]);
  }
});
