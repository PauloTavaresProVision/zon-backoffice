import assert from "node:assert/strict";
import { test } from "node:test";
import { smsBlockedBy } from "./run";

const today = "2026-11-23";

test("\"não avisar até\" do IXC trava a SMS até esse dia, inclusive", () => {
  assert.match(smsBlockedBy({ noAlertUntil: "2026-11-23", lateNotice: true, dueDate: "2026-11-30" }, today)!, /23\/11\/2026/);
  assert.equal(smsBlockedBy({ noAlertUntil: "2026-11-22", lateNotice: true, dueDate: "2026-11-30" }, today), null);
});

test("sem aviso de atraso, só sai SMS antes do vencimento", () => {
  assert.equal(smsBlockedBy({ noAlertUntil: null, lateNotice: false, dueDate: "2026-11-23" }, today), null);
  assert.match(smsBlockedBy({ noAlertUntil: null, lateNotice: false, dueDate: "2026-11-22" }, today)!, /atraso/);
  assert.equal(smsBlockedBy({ noAlertUntil: null, lateNotice: true, dueDate: "2026-11-01" }, today), null);
});
