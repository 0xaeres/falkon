// The question chosen while Falkon still reads the code: one copy for every tab, sent once, never lost, never another person's.
import assert from "node:assert/strict";
import test from "node:test";
import { createFirstQuestion } from "../src/features/chat/lib/first-question";

/** One browser: the storage its tabs share, its lock, and the news a change sends to the other tabs. */
function browser({ locks = true } = {}) {
  const data = new Map<string, string>();
  const tabs = new Set<() => void>();
  let queue: Promise<unknown> = Promise.resolve();
  /** One page load of one tab. */
  const page = ({ shown = true } = {}) => {
    const heard = new Set<() => void>();
    const mine = () => heard.forEach((changed) => changed());
    tabs.add(mine);
    const tell = () => tabs.forEach((tab) => tab !== mine && tab());
    const tab = { shown };
    const question = createFirstQuestion({
      storage: () => ({
        get length() {
          return data.size;
        },
        key: (index) => [...data.keys()][index] ?? null,
        getItem: (key) => data.get(key) ?? null,
        setItem: (key, value) => (data.set(key, value), tell()),
        removeItem: (key) => void (data.delete(key) && tell()),
      }),
      visible: () => tab.shown,
      watch: (changed) => (heard.add(changed), () => void heard.delete(changed)),
      lock: (_name, run) => {
        if (!locks) return Promise.resolve(run());
        const next = queue.then(run);
        queue = next;
        return next;
      },
    });
    return Object.assign(question, {
      show() {
        tab.shown = true;
        mine();
      },
    });
  };
  return { data, page };
}
const Q = "What does api do?";

test("every tab sees the one question, in its own Product only, and removing it anywhere removes it everywhere", () => {
  const { page } = browser();
  const [one, two] = [page(), page()];
  let heard = 0;
  const stop = two.subscribe(() => heard++);
  one.choose("alpha", `  ${Q}  `);
  assert.equal(two.text("alpha"), Q);
  assert.equal(two.text("beta"), "");
  assert.equal(heard, 1, "the other tab is told");
  two.choose("alpha", "Another?");
  assert.equal(one.text("alpha"), "Another?", "the last choice replaces the first");
  one.remove("alpha");
  assert.equal(two.text("alpha"), "");
  assert.equal(page().text("alpha"), "", "nor after a reload");
  stop();
  heard = 0;
  one.choose("alpha", Q);
  assert.equal(heard, 0);
});

test("a tab starts it once, however often it is told the index is ready", async () => {
  const mine = browser().page();
  mine.choose("alpha", Q);
  assert.deepEqual([mine.start("alpha"), mine.start("alpha")], [Q, ""]);
  assert.equal(await mine.take("alpha"), Q);
  assert.equal(await mine.take("alpha"), "");
});

test("not lost: until it is taken for the engine it stays stored, so a failed creation and a reload send it", async () => {
  const { page } = browser();
  const first = page();
  first.choose("alpha", Q);
  assert.equal(first.start("alpha"), Q);
  // Creating the thread failed here: nothing was taken.
  assert.equal(first.due("alpha"), "", "the same page does not try again by itself");
  assert.equal(first.left("alpha"), Q, "but still offers it");
  const reloaded = page();
  assert.equal(reloaded.start("alpha"), Q);
  assert.equal(await reloaded.take("alpha"), Q);
  assert.equal(page().start("alpha"), "", "taken: a later reload sends nothing");
});

test("not lost: a refused send puts it back, without a second try on the same page", async () => {
  const { page } = browser();
  const first = page();
  first.choose("alpha", Q);
  first.start("alpha");
  assert.equal(await first.take("alpha"), Q);
  first.putBack("alpha", Q);
  assert.equal(first.start("alpha"), "");
  assert.equal(first.left("alpha"), Q);
  assert.equal(page().start("alpha"), Q, "a reload sends it");
  first.choose("alpha", "New choice?");
  assert.equal(first.start("alpha"), "New choice?", "choosing again is a new question");
});

for (const locks of [true, false])
  test(`two visible windows start together: one takes it (${locks ? "with" : "without"} Web Locks)`, async () => {
    const { page } = browser({ locks });
    const [one, two] = [page(), page()];
    one.choose("alpha", Q);
    // Both saw it before either had its thread.
    assert.deepEqual([one.start("alpha"), two.start("alpha")], [Q, Q]);
    const taken = await Promise.all([one.take("alpha"), two.take("alpha")]);
    assert.deepEqual(taken.filter(Boolean), [Q]);
    assert.equal(one.left("alpha") + two.left("alpha"), "", "Retry in the other window finds it gone");
  });

test("a hidden tab never starts it, and finds it gone when shown later", async () => {
  const { page } = browser({ locks: false });
  const [shown, hidden] = [page(), page({ shown: false })];
  let told = 0;
  hidden.subscribe(() => told++);
  shown.choose("alpha", Q);
  assert.equal(hidden.due("alpha"), "");
  assert.equal(hidden.start("alpha"), "");
  shown.start("alpha");
  await shown.take("alpha");
  told = 0;
  hidden.show();
  assert.equal(told, 1, "being shown is news");
  assert.equal(hidden.start("alpha"), "");
});

test("a hidden tab that is shown while the question still waits sends it", () => {
  const hidden = browser().page({ shown: false });
  hidden.choose("alpha", Q);
  assert.equal(hidden.start("alpha"), "");
  hidden.show();
  assert.equal(hidden.start("alpha"), Q);
});

test("one person's question is never the next person's: signing out clears every Product, in every open tab", async () => {
  const { data, page } = browser();
  const [first, stillOpen] = [page(), page()];
  first.choose("alpha", Q);
  first.choose("beta", "And beta?");
  data.set("theme", "dark");
  // This page already tried it, and shows Retry.
  stillOpen.start("alpha");
  first.clear();
  assert.deepEqual([...data], [["theme", "dark"]], "nothing else of the site is touched");
  const next = page();
  assert.equal(next.start("alpha") + next.start("beta"), "");
  assert.equal(stillOpen.left("alpha"), "");
  assert.equal(await stillOpen.take("alpha"), "");
});

test("blocked storage loses the question but never throws", async () => {
  const none = createFirstQuestion({
    storage: () => {
      throw new Error("SecurityError");
    },
    visible: () => true,
    watch: () => () => {},
    lock: async (_name, run) => run(),
  });
  none.choose("alpha", Q);
  none.putBack("alpha", Q);
  none.remove("alpha");
  none.clear();
  assert.equal(none.text("alpha") + none.start("alpha") + (await none.take("alpha")), "");
});
