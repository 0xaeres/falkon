// Live Ask check: three questions against a real model through the browser UI. Output is evidence, not a pass/fail gate on exact wording.
import { pathToFileURL } from "node:url";
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_CORE_MODULE).href);
const [base] = process.argv.slice(2);
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_EXECUTABLE_PATH, args: ["--no-sandbox"] });
const cases = [
  { name: "greet citation", q: "Where is the greet function defined?", expectSource: true },
  { name: "absent symbol", q: "Where is missingSymbol defined?", expectSource: false },
  { name: "explicit feature ref", q: "On the feature ref, where is its unique marker?", expectSource: true },
];
const out = [];
try {
  for (const c of cases) {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const t0 = Date.now();
    let first;
    page.on("response", (r) => { if (r.url().includes("/messages") && first === undefined) first = Date.now() - t0; });
    await page.goto(`${base}/fixtures/chat`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => { const e = document.querySelector('textarea[aria-label="Ask about Fixtures"]'); return e && !e.disabled; }, null, { timeout: 30000 });
    await page.getByRole("textbox", { name: "Ask about Fixtures" }).fill(c.q);
    await page.getByRole("button", { name: "Send question" }).click();
    let text = "", settled = false;
    for (let i = 0; i < 90 && !settled; i += 1) {
      await page.waitForTimeout(2000);
      text = await page.evaluate(() => [...document.querySelectorAll("article")].map((a) => a.innerText).join("\n---\n"));
      const busy = await page.getByRole("button", { name: /stop/i }).count();
      settled = text.length > c.q.length + 20 && busy === 0;
    }
    const sourceButton = await page.locator('button[aria-label^="Read source"]').count();
    out.push({ name: c.name, question: c.q, settled, firstResponseMs: first, totalMs: Date.now() - t0, sourceButtons: sourceButton, expectSource: c.expectSource, answer: text.slice(0, 1200) });
    await ctx.close();
  }
} finally { await browser.close(); }
console.log("LIVE_ASK", JSON.stringify(out, null, 2));
