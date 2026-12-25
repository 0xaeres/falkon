import assert from "node:assert/strict";
import test from "node:test";
import { toast } from "sonner";
import { syncMessages } from "../src/components/layout/shell/messages";

// sonner tells its list about a dismissal on the next frame; Node has none.
globalThis.requestAnimationFrame ??= (run) => (run(0), 0);
globalThis.cancelAnimationFrame ??= () => {};

const open = () => toast.getToasts().map((entry) => ("title" in entry ? entry.title : ""));

test("a new sync or a failure closes the earlier result: opposite messages never show together", () => {
  syncMessages.done("Sync finished. Index updated.");
  syncMessages.close();
  assert.deepEqual(open(), []);
  syncMessages.done("Sync finished. Index updated.");
  syncMessages.failed("The update did not start.");
  assert.deepEqual(open(), ["The update did not start."]);
  syncMessages.close();
  assert.deepEqual(open(), []);
});

test("the message about no result yet is one calm message, closed by the next sync", () => {
  syncMessages.close();
  syncMessages.waiting("Falkon has not reported a result yet.");
  syncMessages.waiting("Falkon has not reported a result yet.");
  assert.deepEqual(open(), ["Falkon has not reported a result yet."]);
  assert.notEqual((toast.getToasts()[0] as { type?: string }).type, "error");
  syncMessages.close();
  assert.deepEqual(open(), []);
});
