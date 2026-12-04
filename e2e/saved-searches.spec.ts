import { expect, test } from "./fixtures";

test("recruiters can save, reopen, and opt out of digests for a filtered search", async ({ recruiterPage: page }) => {
  test.setTimeout(180_000);
  await page.route("**/api/recruiter/candidates**", (route) => route.fulfill({
    json: { success: true, data: { data: [], total: 0 } },
  }));
  await page.goto("/recruiter/candidates");

  const query = page.getByRole("textbox", { name: "Search candidates" });
  const menu = page.getByRole("button", { name: "Saved searches" });
  await query.fill("platform");
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  await page.getByRole("button", { name: "Experience" }).click();
  await page.getByRole("option", { name: "3+ years", exact: true }).click();
  await page.keyboard.press("Escape");
  await menu.click();
  await page.getByRole("button", { name: "Save current search" }).click();

  const digest = page.getByRole("checkbox", { name: "Email digest for platform" });
  await expect(digest).not.toBeChecked();
  await digest.press("Space");
  await expect(digest).toBeChecked();

  await page.reload();
  await menu.click();
  await expect(digest).toBeChecked();
  await digest.press("Space");
  await expect(digest).not.toBeChecked();
  await page.getByRole("button", { name: "platform · 3+ years" }).click();
  await expect(query).toHaveValue("platform");
  await expect(page.getByRole("button", { name: "Filters, 1 active" })).toBeVisible();

  await menu.click();
  await page.getByRole("button", { name: "Remove saved search platform" }).click();
  await expect(digest).toHaveCount(0);
});
