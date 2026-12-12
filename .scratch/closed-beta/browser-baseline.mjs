import { pathToFileURL } from "node:url";
import { performance } from "node:perf_hooks";

const playwrightModule = process.env.PLAYWRIGHT_CORE_MODULE;
const executablePath = process.env.CHROMIUM_EXECUTABLE_PATH;
if (!playwrightModule || !executablePath) {
  throw new Error(
    "Set PLAYWRIGHT_CORE_MODULE and CHROMIUM_EXECUTABLE_PATH to the installed Playwright module and Chromium executable.",
  );
}
const { chromium } = await import(pathToFileURL(playwrightModule).href);
const [base, control] = process.argv.slice(2);
const browser = await chromium.launch({
  headless: true,
  executablePath,
  args: ["--no-sandbox"],
});
try {

const percentile = (values) =>
  [...values].sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1];
const round = (value) => Math.round(value * 100) / 100;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchMs(url, options) {
  const start = performance.now();
  const response = await fetch(url, options);
  if (!response.ok) throw new Error(`${response.status} ${url}`);
  await response.arrayBuffer();
  return performance.now() - start;
}

async function sampleP95(url, options) {
  for (let i = 0; i < 5; i += 1) await fetchMs(url, options);
  const samples = [];
  for (let i = 0; i < 50; i += 1) samples.push(await fetchMs(url, options));
  return round(percentile(samples));
}

const adminBase = `http://127.0.0.1:${process.env.BASELINE_ADMIN_PORT ?? "3314"}`;
const adminOptions = {
  headers: { authorization: `Bearer ${process.env.BASELINE_ADMIN_TOKEN}` },
};
const directStatusUrl = `${adminBase}/ui/products/fixtures/status`;
const proxiedStatusUrl = `${base}/api/products/fixtures/status`;

let directStatus;
let proxiedStatus;
let ready = false;
for (let i = 0; i < 30; i += 1) {
  if (i > 0) await sleep(1000);
  const [directResponse, proxiedResponse] = await Promise.all([
    fetch(directStatusUrl, adminOptions),
    fetch(proxiedStatusUrl),
  ]);
  if (!directResponse.ok) throw new Error(`direct status: ${directResponse.status}`);
  if (!proxiedResponse.ok) throw new Error(`proxy status: ${proxiedResponse.status}`);
  [directStatus, proxiedStatus] = await Promise.all([
    directResponse.json(),
    proxiedResponse.json(),
  ]);
  ready =
    directStatus.scenario === "current" &&
    proxiedStatus.scenario === "current" &&
    typeof directStatus.generation === "string" &&
    directStatus.generation.length > 0 &&
    directStatus.generation === proxiedStatus.generation;
  if (ready) break;
}
if (!ready) {
  throw new Error(
    `fixture status never reached a matching current generation: ${JSON.stringify({ directStatus, proxiedStatus })}`,
  );
}

const firstPage = await browser.newPage();
const firstResponse = await firstPage.goto(`${base}/fixtures/status`, { waitUntil: "load" });
if (firstResponse?.status() !== 200) {
  throw new Error(`status route returned ${firstResponse?.status() ?? "no response"}`);
}
const js = await firstPage.evaluate(() => {
  const resources = performance
    .getEntriesByType("resource")
    .filter((entry) => entry.name.includes("/_next/static/") && entry.name.endsWith(".js"));
  return {
    files: [...new Set(resources.map((entry) => new URL(entry.name).pathname))].length,
    transferBytes: resources.reduce((total, entry) => total + entry.transferSize, 0),
    encodedBytes: resources.reduce((total, entry) => total + entry.encodedBodySize, 0),
  };
});
if (js.files === 0 || js.transferBytes === 0) {
  throw new Error(`first route load had no transferred JS assets: ${JSON.stringify(js)}`);
}
await firstPage.close();

const routeSamples = [];
for (let i = 0; i < 50; i += 1) {
  const page = await browser.newPage();
  const start = performance.now();
  const response = await page.goto(`${base}/fixtures/status`, { waitUntil: "load" });
  if (response?.status() !== 200) {
    throw new Error(`status route sample ${i + 1} returned ${response?.status() ?? "no response"}`);
  }
  routeSamples.push(performance.now() - start);
  await page.close();
}

const statusProxyP95 = await sampleP95(proxiedStatusUrl);
const searchPath = "/ui/products/fixtures/search?q=fixture_marker&regex=0&case=0&limit=500";
const searchProxyP95 = await sampleP95(
  `${base}/api/products/fixtures/search?q=fixture_marker&regex=0&case=0&limit=500`,
);
const statusDirectP95 = await sampleP95(directStatusUrl, adminOptions);
const searchDirectP95 = await sampleP95(adminBase + searchPath, adminOptions);

console.log(
  "PARTIAL",
  JSON.stringify({
    firstLoadJs: js,
    routeLoadP95Ms: round(percentile(routeSamples)),
    statusProxyP95Ms: statusProxyP95,
    searchProxyP95Ms: searchProxyP95,
    statusDirectP95Ms: statusDirectP95,
    searchDirectP95Ms: searchDirectP95,
    repoRefactorStatusDeltaPct: round((statusDirectP95 / 4.5 - 1) * 100),
    repoRefactorSearchDeltaPct: round((searchDirectP95 / 7.4 - 1) * 100),
    directStatus: { scenario: directStatus.scenario, generation: directStatus.generation },
    proxiedStatus: { scenario: proxiedStatus.scenario, generation: proxiedStatus.generation },
  }),
);

async function play(turns) {
  const response = await fetch(`${control}/play`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(turns),
  });
  if (!response.ok) throw new Error(`fake model control: ${response.status}`);
}

async function ask(question, expected, requiresSource = false) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");

  const started = new Map();
  let firstChunkMs;
  let settled = false;
  let resolveComplete;
  const complete = new Promise((resolve) => {
    resolveComplete = resolve;
  });
  const settle = (success) => {
    if (settled) return;
    settled = true;
    resolveComplete(success);
  };

  cdp.on("Network.requestWillBeSent", (event) => {
    if (event.request.url.includes("/threads/") && event.request.url.endsWith("/messages")) {
      started.set(event.requestId, event.timestamp);
    }
  });
  cdp.on("Network.dataReceived", (event) => {
    const requestStart = started.get(event.requestId);
    if (requestStart !== undefined && firstChunkMs === undefined && event.dataLength > 0) {
      firstChunkMs = (event.timestamp - requestStart) * 1000;
    }
  });
  cdp.on("Network.loadingFinished", (event) => {
    if (started.has(event.requestId)) settle(true);
  });
  cdp.on("Network.loadingFailed", (event) => {
    if (started.has(event.requestId)) settle(false);
  });

  try {
    await page.goto(`${base}/fixtures/chat`, { waitUntil: "domcontentloaded" });
    const input = page.getByRole("textbox", { name: "Ask about Fixtures" });
    await page.waitForFunction(
      () => {
        const element = document.querySelector('textarea[aria-label="Ask about Fixtures"]');
        return Boolean(element && !element.disabled);
      },
      null,
      { timeout: 30000 },
    );
    await input.fill(question);
    await page.getByRole("button", { name: "Send question" }).click();
    const completed = await Promise.race([
      complete,
      new Promise((_, reject) => setTimeout(() => reject(new Error("stream did not finish")), 30000)),
    ]);

    if (!completed) throw new Error("stream request failed");
    if (firstChunkMs === undefined) throw new Error("no first stream data event captured");
    try {
      await page.waitForFunction(
        ({ text, needsSource }) =>
          [...document.querySelectorAll("article")].some((article) => {
            if (!article.innerText.includes(text)) return false;
            if (!needsSource) return true;
            const button = article.querySelector('button[aria-label="Read source 1"]');
            if (!button) return false;
            const style = getComputedStyle(button);
            const rect = button.getBoundingClientRect();
            return style.visibility !== "hidden" && style.display !== "none" && rect.width > 0 && rect.height > 0;
          }),
        { text: expected, needsSource: requiresSource },
        { timeout: 10000 },
      );
    } catch (error) {
      const snapshot = await page.locator("body").ariaSnapshot();
      throw new Error(`fixture Ask answer did not settle visibly: ${expected}\n${snapshot}`, {
        cause: error,
      });
    }
    const answerVisible = true;
    const sourceButtonVisible = requiresSource;

    return { firstChunkMs, completed, answerVisible, sourceButtonVisible };
  } finally {
    await context.close();
  }
}

const askCases = [];
await play([
  { tool: "read_file", args: { repo: "fixtures.test/atlas", path: "src/greet.ts" } },
  {
    text: "<!--answer-->\nThe greet function is in src/greet.ts. @file:{fixtures.test/atlas::src/greet.ts:1-3}",
  },
]);
askCases.push({
  name: "greet citation",
  question: "Where is the greet function defined?",
  expected: "The greet function is in src/greet.ts",
  requiresSource: true,
  script: "fake read_file(src/greet.ts), then fixed cited response",
});
const greetResult = await ask(
  askCases[0].question,
  askCases[0].expected,
  askCases[0].requiresSource,
);

await play([{ text: "<!--answer-->\nNo matching symbol exists in the selected fixture." }]);
askCases.push({
  name: "absent symbol",
  question: "Where is missingSymbol defined?",
  expected: "Not enough evidence to answer",
  requiresSource: false,
  script: "fixed abstention response",
});
const absentResult = await ask(
  askCases[1].question,
  askCases[1].expected,
  askCases[1].requiresSource,
);

await play([
  {
    tool: "read_file",
    args: { repo: "fixtures.test/atlas", path: "feature.txt", ref: "feature" },
  },
  {
    text: "<!--answer-->\nThe explicit feature-ref read contains its unique marker in feature.txt. @file:{fixtures.test/atlas::feature.txt:1-1}",
  },
]);
askCases.push({
  name: "explicit feature-ref read",
  question: "On the feature ref, where is its unique marker?",
  expected: "The explicit feature-ref read contains its unique marker",
  requiresSource: true,
  script: "fake read_file(feature.txt, ref=feature), then fixed cited response",
});
const featureResult = await ask(
  askCases[2].question,
  askCases[2].expected,
  askCases[2].requiresSource,
);

await play([{ text: "<!--answer-->\nThe scripted fixture response is stable." }]);
const streamSamples = [];
for (let i = 0; i < 50; i += 1) {
  const result = await ask(
    "What does the indexed fixture contain?",
    "The scripted fixture response is stable",
  );
  if (!result.completed || !result.answerVisible) {
    throw new Error(`timed Ask ${i + 1} did not complete with the expected visible response`);
  }
  streamSamples.push(result.firstChunkMs);
}
if (streamSamples.length !== 50) {
  throw new Error(`expected 50 completed timed stream requests, got ${streamSamples.length}`);
}

const askResults = [greetResult, absentResult, featureResult];
console.log(
  JSON.stringify(
    {
      samples: 50,
      warmups: 5,
      firstLoadJs: js,
      routeLoadP95Ms: round(percentile(routeSamples)),
      statusProxyP95Ms: statusProxyP95,
      searchProxyP95Ms: searchProxyP95,
      statusDirectP95Ms: statusDirectP95,
      searchDirectP95Ms: searchDirectP95,
      firstStreamChunkP95Ms: round(percentile(streamSamples)),
      timedStreamCompleted: streamSamples.length,
      browserAskCases: askCases.map((testCase, index) => ({
        ...testCase,
        firstChunkMs: round(askResults[index].firstChunkMs),
        completed: askResults[index].completed,
        expectedVisible: askResults[index].answerVisible,
        sourceButtonVisible: askResults[index].sourceButtonVisible,
      })),
      ttfcMs: streamSamples.map(round),
    },
    null,
    2,
  ),
);
} finally {
  await browser.close();
}
