import assert from "node:assert/strict";
import { test } from "node:test";
import { dayGroup, generationAge, relativeTime } from "../src/lib/format";

const now = Date.parse("2026-10-20T12:00:00.000Z");
const ago = (ms: number) => new Date(now - ms).toISOString();

test("relativeTime formats ISO timestamps against a clock", () => {
  assert.equal(relativeTime(ago(10_000), now), "just now");
  assert.equal(relativeTime(ago(12 * 60_000), now), "12 min ago");
  assert.equal(relativeTime(ago(2 * 3_600_000), now), "2 h ago");
  assert.equal(relativeTime(ago(30 * 3_600_000), now), "yesterday");
  assert.equal(relativeTime(ago(3 * 86_400_000), now), "3 days ago");
  assert.equal(relativeTime(ago(14 * 86_400_000), now), "2 weeks ago");
  assert.equal(relativeTime(ago(90 * 86_400_000), now), "3 months ago");
  assert.equal(relativeTime("not a date", now), "unknown");
});

test("generationAge: minutes, a future time reads just now, days after midnight and long gaps", () => {
  assert.equal(generationAge(now - 6 * 60_000, now), "6 min ago");
  assert.equal(generationAge(now + 3_600_000, now), "just now");
  assert.equal(generationAge(now - 26 * 3_600_000, now), "yesterday");
  assert.equal(generationAge(now - 5 * 86_400_000, now), "5 days ago");
});

test("days are local calendar days: the group changes at midnight, and a clock change does not shift it", () => {
  const zone = process.env.TZ;
  process.env.TZ = "Europe/Berlin";
  try {
    const at = (day: number, hour: number, minute = 0) => new Date(2026, 2, day, hour, minute).getTime();
    assert.equal(dayGroup(at(20, 23, 50), at(20, 23, 59)), "Today");
    assert.equal(dayGroup(at(20, 23, 50), at(21, 0, 1)), "Yesterday");
    assert.equal(dayGroup(at(20, 23, 50), at(22, 0, 0)), "Previous");
    // 29 March 2026 has 23 hours in Berlin: from the 28th to the 30th is two days, though under 48 hours.
    assert.equal(dayGroup(at(28, 23, 30), at(30, 0, 30)), "Previous");
    assert.equal(dayGroup(at(29, 0, 30), at(30, 0, 0)), "Yesterday");
    // The age beside a question agrees with its group.
    assert.equal(relativeTime(new Date(at(28, 23, 30)).toISOString(), at(30, 0, 30)), "2 days ago");
    assert.equal(relativeTime(new Date(at(28, 12)).toISOString(), at(29, 14)), "yesterday");
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});
