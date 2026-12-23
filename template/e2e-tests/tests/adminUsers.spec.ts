import { expect, test } from "@playwright/test";
import { logUserIn, signUserUp } from "./utils";

test("admin filters reset pagination and persist in the address bar", async ({
  page,
}, info) => {
  const email = process.env.E2E_ADMIN_EMAIL;
  test.skip(!email, "Requires an isolated test administrator");
  const user = { email: email! };
  await signUserUp({ page, user });
  await logUserIn({ page, user });
  await page.goto("/admin/users?page=100&keep=1");
  const filter = page.getByRole("searchbox", { name: "Filter by email" });
  await filter.fill(user.email);
  await filter.press("Enter");
  await expect
    .poll(() => new URL(page.url()).searchParams.get("email"))
    .toBe(email);
  expect(new URL(page.url()).searchParams.has("page")).toBe(false);
  expect(new URL(page.url()).searchParams.get("keep")).toBe("1");
  await expect(
    page.getByRole("switch", { name: "Admin rights for " + user.email }),
  ).toHaveCount(1);
  await page.reload();
  await expect(filter).toHaveValue(user.email);
  await expect(
    page.getByRole("switch", { name: "Admin rights for " + user.email }),
  ).toHaveCount(1);
  await page.screenshot({ path: info.outputPath("users.png") });
});
