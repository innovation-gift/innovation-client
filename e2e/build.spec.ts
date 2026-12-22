import { expect, test } from "@playwright/test";

test("the menu compares the loaded bundle with each deployment on demand", async ({ page }) => {
  await page.goto("/");
  const button = page.getByRole("button", { name: /^Build / });
  const dialog = page.getByRole("dialog", { name: "Build details" });
  await expect(page.getByRole("button", { name: "New Game" })).toBeVisible();
  const api = await page.request.get("/api/build");
  expect(api.headers()["cache-control"]).toContain("no-store");
  expect(api.headers()["set-cookie"]).toBeUndefined();
  const build = await api.json();
  await expect(button).toContainText(build.client.replace("+", " · "));
  await button.click();
  for (const tag of Object.values(build)) await expect(dialog).toContainText(String(tag));
  await expect(dialog.getByRole("status")).toBeEmpty();
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();

  await page.route("**/api/build", (route) =>
    route.fulfill({ json: { ...build, client: "9.9.9+1234567890" } }),
  );
  await button.click();
  await expect(dialog).toContainText("This tab is running a different build");
  await expect(dialog).toContainText(build.client);
  await dialog.getByRole("button", { name: "Close" }).click();
  await page.route("**/api/build", (route) => route.fulfill({ status: 503 }));
  await button.click();
  await expect(dialog).toContainText("Deployment details are unavailable");
  await expect(dialog).toContainText(build.client);
});

test("the build tag accepts taps below the mobile menu", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto("/");
  const button = page.getByRole("button", { name: /^Build / });
  await expect(button).toBeInViewport({ ratio: 1 });
  await button.click({ timeout: 5000 });
  await expect(page.getByRole("dialog", { name: "Build details" })).toContainText("Deployed client");
});
