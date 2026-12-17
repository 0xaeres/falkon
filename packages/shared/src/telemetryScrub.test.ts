import assert from "node:assert/strict";
import { test } from "node:test";
import { scrubTelemetry } from "./telemetry/scrub";

test("redacts values for keys containing sensitive terms, regardless of case", () => {
  const keys = ["x-api-key", "X-Auth-Token", "secret", "access_token", "refresh_token", "client_secret",
    "passwd", "private_key", "api-key", "apikey", "proxyAuthorization", "setCookie"];
  const entries = keys.map((key) => [key, "fake-value"]);
  const redacted = keys.map((key) => [key, "[REDACTED]"]);
  assert.deepEqual(scrubTelemetry(Object.fromEntries(entries)), Object.fromEntries(redacted));
  assert.deepEqual(scrubTelemetry(entries), redacted);
});

test("scrubs sk-style API keys in text", () => {
  assert.equal(scrubTelemetry("failed with sk-proj-FAKE_test"), "failed with [REDACTED]");
});

test("scrubs Bearer credentials in text", () => {
  assert.equal(scrubTelemetry("used bEaReR fake.jwt_token in a request"), "used Bearer [REDACTED] in a request");
});

test("scrubs auth and cookie headers, including folded values", () => {
  const scrubbed = scrubTelemetry("Authorization: Basic fake-basic\r\n continuation\r\nCookie: a=fake-cookie; b=fake-other\nSet-Cookie: a=fake-set\nOK");
  assert.equal(scrubbed, "Authorization: [REDACTED]\r\nCookie: [REDACTED]\nSet-Cookie: [REDACTED]\nOK");
});

test("scrubs password, token and API key assignments, including quoted values", () => {
  const scrubbed = scrubTelemetry('password=fake-password&token=fake-token&API_KEY="fake key" ok');
  assert.equal(scrubbed, "password=[REDACTED]&token=[REDACTED]&API_KEY=[REDACTED] ok");
  assert.equal(scrubTelemetry("password=\n  fake-password"), "password=\n  [REDACTED]");
});

test("scrubs credentials in URLs", () => {
  assert.equal(scrubTelemetry("https://fake-user:fake-pass@example.test/path"), "https://[REDACTED]@example.test/path");
});

test("scrubs nested objects, arrays, redacted header names and explicit secrets in keys and values", () => {
  const scrubbed = scrubTelemetry({
    headers: { AUTHORIZATION: ["fake-auth"], cookie: "fake-cookie", "Set-Cookie": "fake-set" },
    data: [{ password: "fake-plain", apiKey: "fake-key", event: "saw exact.secret" }, "exact.secret", 42],
    "prefix-exact.secret": "ok",
  }, ["exact.secret"]);
  assert.deepEqual(scrubbed, {
    headers: { AUTHORIZATION: "[REDACTED]", cookie: "[REDACTED]", "Set-Cookie": "[REDACTED]" },
    data: [{ password: "[REDACTED]", apiKey: "[REDACTED]", event: "saw [REDACTED]" }, "[REDACTED]", 42],
    "prefix-[REDACTED]": "[REDACTED]",
  });
});

test("scrubs cycles while preserving shared acyclic values", () => {
  const entry = { ok: true };
  const list: unknown[] = [entry, entry];
  const value = { list };
  list.push(value, list);
  assert.deepEqual(scrubTelemetry(value), { list: [entry, entry, "[Circular]", "[Circular]"] });
});

test("caps a 1 MB string at 64 KiB of valid UTF-8 and redacts secrets across the cap", () => {
  const huge = "x".repeat(65_532) + "exact.secret" + "😀".repeat(233_597);
  const scrubbed = scrubTelemetry(huge, ["exact.secret"]);
  assert.equal(typeof scrubbed, "string");
  assert.ok(Buffer.byteLength(String(scrubbed)) <= 65_536);
  assert.doesNotMatch(String(scrubbed), /exact|\uFFFD|[\uD800-\uDFFF]$/u);
  assert.match(String(scrubTelemetry("x".repeat(65_534) + "😀".repeat(250_000))), /^x+$/);
});

test("scrubs credential header values in name-value arrays", () => {
  assert.deepEqual(scrubTelemetry([["Authorization", "fake-auth"], ["Set-Cookie", ["fake-set"]], ["mode", "sync"]]), [
    ["Authorization", "[REDACTED]"], ["Set-Cookie", "[REDACTED]"], ["mode", "sync"],
  ]);
});

test("scrubs a Bearer value inside a password assignment", () => {
  assert.doesNotMatch(String(scrubTelemetry("password=Bearer fake-token")), /fake-token/);
});

test("redacts quoted JSON secrets embedded in text and preserves surrounding JSON", () => {
  const input = String.raw`received {"password":"hunter2","token":"tk1","api_key":"k","Authorization":"Basic fake","Cookie":"a=fake","client_secret":"one\"two","ok":true} done`;
  assert.equal(scrubTelemetry(input),
    'received {"password":"[REDACTED]","token":"[REDACTED]","api_key":"[REDACTED]","Authorization":"[REDACTED]","Cookie":"[REDACTED]","client_secret":"[REDACTED]","ok":true} done');
});

test("redacts JSON scalar secrets with numeric values or escaped keys", () => {
  assert.equal(
    scrubTelemetry(String.raw`payload {"pass\u0077ord":"fake-secret","access_token":123456,"ok":true}`),
    String.raw`payload {"pass\u0077ord":"[REDACTED]","access_token":"[REDACTED]","ok":true}`,
  );
});

test("redacts prefixed and hyphenated credentials in colon and equals assignments", () => {
  assert.equal(
    scrubTelemetry("access_token=abc refresh_token=def secret=xyz passwd=pp api-key=zz apikey: yy x-api-key: abc next"),
    "access_token=[REDACTED] refresh_token=[REDACTED] secret=[REDACTED] passwd=[REDACTED] api-key=[REDACTED] apikey: [REDACTED] x-api-key: [REDACTED] next",
  );
});

test("detects bare Basic credentials, JWTs, and GitHub, Slack, AWS and Stripe keys", () => {
  const credentials = [
    "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmYWtlIn0.fake_signature",
    "ghp_FAKE123", "gho_FAKE123", "github_pat_FAKE_123",
    "xoxb-123-fake", "xoxa-123-fake", "xoxp-123-fake",
    "AKIA0000000000000000", "sk_live_FAKE123", "sk_test_FAKE123",
  ];
  for (const credential of credentials) {
    assert.equal(scrubTelemetry(`used ${credential} in a request`), "used [REDACTED] in a request");
  }
  assert.equal(scrubTelemetry("used bAsIc dXNlcjpmYWtlIQ== in a request"), "used Basic [REDACTED] in a request");
  assert.equal(scrubTelemetry("password=Basic dXNlcjpmYWtlIQ=="), "password=[REDACTED]");
});

test("preserves scrubbed Error diagnostics and bounds nested causes", () => {
  const error = Object.assign(new Error("password=hunter2", { cause: new Error("token=fake-cause") }), {
    name: "Basic dXNlcjpmYWtlIQ==",
    stack: "api_key=fake-stack-key\n    at run (file.ts:1:1)",
    code: "E_FAILED",
  });
  assert.deepEqual(scrubTelemetry(error), {
    name: "Basic [REDACTED]",
    message: "password=[REDACTED]",
    stack: "api_key=[REDACTED]\n    at run (file.ts:1:1)",
    cause: { name: "Error", message: "token=[REDACTED]", stack: String((error.cause as Error).stack).replace("fake-cause", "[REDACTED]") },
    code: "E_FAILED",
  });

  let cause = error;
  for (let depth = 0; depth < 40; depth++) {
    cause = Object.assign(new Error("outer", { cause }), { name: "Error", stack: "outer", code: "E_FAILED" });
  }
  let current: unknown = scrubTelemetry(cause);
  for (let depth = 0; depth < 32; depth++) current = (current as { cause: unknown }).cause;
  assert.equal(current, "[Truncated]");
  error.cause = error;
  assert.equal((scrubTelemetry(error) as { cause: unknown }).cause, "[Circular]");
});

test("serializes dates and bounded scrubbed Map and Set entries", () => {
  const map = new Map<string, unknown>([["private_key", "fake-key"], ["mode", "sync"]]);
  const set = new Set<unknown>(["token=fake", map]);
  map.set("cycle", set);
  assert.deepEqual(scrubTelemetry({ date: new Date("2026-01-02T03:04:05Z"), set }), {
    date: "2026-01-02T03:04:05.000Z",
    set: ["token=[REDACTED]", [["private_key", "[REDACTED]"], ["mode", "sync"], ["cycle", "[Circular]"]]],
  });
  assert.equal(scrubTelemetry(new Date(NaN)), null);
  const values = Array.from({ length: 500 }, (_, index) => index);
  for (const collection of [new Set(values), new Map(values.map((value) => [value, value]))]) {
    const scrubbed = scrubTelemetry(collection);
    assert.ok(Array.isArray(scrubbed));
    assert.ok(scrubbed.length > 0 && scrubbed.length <= 255);
  }
});

test("scrubs standalone PEM private key blocks, including an unterminated one", () => {
  const pem = "-----BEGIN RSA PRIVATE KEY-----\nMIIfakeKEYbody\nmore\n-----END RSA PRIVATE KEY-----";
  assert.equal(scrubTelemetry(`before ${pem} after`), "before [REDACTED] after");
  assert.equal(scrubTelemetry("x -----BEGIN PRIVATE KEY-----\nMIIfake"), "x [REDACTED]");
});
