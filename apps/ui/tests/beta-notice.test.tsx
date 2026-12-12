import assert from "node:assert/strict";
import test from "node:test";
import { BETA_NOTICE } from "../src/components/layout/shell/beta-notice-dialog";

test("the beta capture notice text is the approved wording", () => {
  assert.equal(
    BETA_NOTICE,
    "Beta notice. During this beta, the messages you send and the answers Falkon gives are recorded and kept for 30 days so the Falkon team can review and improve answer quality. Only authorised beta reviewers can read them. Do not enter passwords, keys or other secrets, or anything you are not allowed to share. By continuing you agree to this.",
  );
});
