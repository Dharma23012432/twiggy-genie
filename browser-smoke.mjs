import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { fixture } from "./harness.js";
const app = await fixture();
let browser;
try {
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(app.base);
  await page.locator("#budget").fill("1000");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Find me a dosa" }).click();
  await page
    .locator("#items")
    .getByText(/1 × .*dosa/i)
    .waitFor();
  await page
    .locator("#feed")
    .getByText(/↳ preview_order/)
    .waitFor();
  async function say(s) {
    await page.locator("#prompt").fill(s);
    await page.locator("#prompt").press("Enter");
  }
  await say("yes but make it two");
  await page
    .locator("#items")
    .getByText(/2 × .*dosa/i)
    .waitFor();
  assert.equal(
    await page
      .locator("#feed")
      .getByText(/↳ place_order/)
      .count(),
    0,
  );
  await say("yes place this order.");
  await page
    .locator("#tracking")
    .getByText(/placed/)
    .waitFor();
  await page
    .locator("#feed")
    .getByText(/^Order placed\./i)
    .waitFor();
  await page.locator("#items").getByText("Your cart is empty.").waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  assert.deepEqual(errors, []);
  console.log(
    "PASS Chrome guest checkout, explicit consent, edit and re-preview, trace, ticket, pushed chat status, mobile width (model fixture).",
  );
} finally {
  await browser?.close();
  app.close();
}
