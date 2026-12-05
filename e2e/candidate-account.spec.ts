import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { loginAs, RECRUITER_CREDENTIALS } from "./fixtures";

test("keeps the deletion receipt visible until sign-in navigation", async ({ page }) => {
  let finishDeletion = () => {};
  const deletion = new Promise<void>((resolve) => { finishDeletion = resolve; });
  await page.route("**/api/candidate/account", async (route) => {
    await deletion;
    await route.fulfill({ status: 202, json: { success: true, data: { receipt: "fixture-receipt" } } });
  });

  await loginAs(page, "candidate");
  await page.getByRole("button", { name: "Delete account" }).click();
  const dialog = page.getByRole("dialog", { name: "Delete your account" });
  await dialog.getByLabel("Current password").fill("fixture-password-only");
  await dialog.getByRole("checkbox").check();
  const requested = page.waitForRequest((request) =>
    request.method() === "DELETE" && new URL(request.url()).pathname === "/api/candidate/account");
  await dialog.getByRole("button", { name: "Permanently delete account" }).click();
  try {
    await requested;
    await expect(dialog.getByRole("button", { name: "Permanently delete account" })).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Close", exact: true })).toHaveCount(0);
  } finally {
    finishDeletion();
  }
  const receipt = page.getByRole("dialog", { name: "Account deleted" });
  await expect(receipt.getByText("fixture-receipt")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(receipt).toBeVisible();
  await expect(receipt.getByRole("button", { name: "Close", exact: true })).toHaveCount(0);
});

test("candidate export and deletion invalidate active sessions and recruiter access", async ({ playwright, baseURL }) => {
  test.setTimeout(180_000);
  const owner = await playwright.request.newContext({ baseURL });
  const second = await playwright.request.newContext({ baseURL });
  const recruiter = await playwright.request.newContext({ baseURL });
  const email = `deletion-${randomUUID()}@example.test`;
  const password = "fixture-password-only";
  const account = "/api/candidate/account";

  try {
    const signedUp = await owner.post("/api/auth/sign-up/email", {
      data: { email, password, name: "Deletion Fixture" },
    });
    await expect(signedUp).toBeOK();
    const { user: { id } } = await signedUp.json();
    await expect(await owner.post("/api/candidate", {
      data: { professionalTitle: "Engineer", yearsExperience: 4, location: "Remote" },
    })).toBeOK();
    await expect(await second.post("/api/auth/sign-in/email", { data: { email, password } })).toBeOK();
    await expect(await recruiter.post("/api/auth/sign-in/email", { data: RECRUITER_CREDENTIALS })).toBeOK();

    const downloaded = await owner.get(account);
    await expect(downloaded).toBeOK();
    expect(downloaded.headers()["content-disposition"]).toContain("getfinaloffer-data.json");
    expect(await downloaded.json()).toMatchObject({
      account: { id, email },
      candidateProfile: { professionalTitle: "Engineer" },
    });
    expect((await recruiter.get(account)).status()).toBe(403);
    expect((await owner.delete(account, { data: { password: "wrong-password", confirm: true } })).status()).toBe(403);
    await expect(await recruiter.get("/api/candidate/" + id)).toBeOK();

    const response = await owner.delete(account, { data: { password, confirm: true } });
    expect(response.status()).toBe(202);
    expect(await response.json()).toMatchObject({ data: { receipt: expect.any(String) } });
    expect(await (await second.get("/api/auth/get-session")).json()).toBeNull();
    expect((await recruiter.get("/api/candidate/" + id)).status()).toBe(404);
  } finally {
    await Promise.all([owner.dispose(), second.dispose(), recruiter.dispose()]);
  }
});
