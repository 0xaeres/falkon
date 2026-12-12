import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeEngineDb } from "./fakeEngineDb";
import { ThreadService } from "./threads";

test("each tester sees only their own threads and cannot operate on another tester's thread", async () => {
  const { db } = fakeEngineDb();
  await db.product.create({ data: { slug: "beta", name: "Beta", definition: {}, repoNames: [] } });
  const threads = new ThreadService(db, { status: async () => { throw Error("unexpected model path"); } });
  const alice = await threads.create("beta", "beta:alice");
  const bob = await threads.create("beta", "beta:bob");
  await threads.create("beta");
  assert.deepEqual((await threads.list("beta", "beta:alice")).map(t => t.id), [alice.id]);
  for (const id of [bob.id, "unknown"]) {
    for (const run of [
      () => threads.get("beta", id, "beta:alice"),
      () => threads.message("beta", id, { text: "hello" }, "beta:alice"),
      () => threads.resume("beta", id, "beta:alice"),
      () => threads.stop("beta", id, "beta:alice"),
      () => threads.remove("beta", id, true, "beta:alice"),
    ]) await assert.rejects(run, { message: "Thread not found." });
  }
});
