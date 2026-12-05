import { randomUUID } from "node:crypto";
import { expect, test, RECRUITER_CREDENTIALS } from "./fixtures";

test("clears the opening draft after creation and shows existing shortlist membership", async ({ recruiterPage: page, playwright, baseURL }) => {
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
