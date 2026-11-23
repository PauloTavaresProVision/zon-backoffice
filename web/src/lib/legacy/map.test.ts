import assert from "node:assert/strict";
import { test } from "node:test";
import { legacyAppypayId, legacyStatus, pickTitle, stagesSent } from "./map";

test("estado do sistema anterior: nome do enum ou número", () => {
  assert.equal(legacyStatus("ReferenceGenerated"), "pending");
  assert.equal(legacyStatus("1"), "pending");
  assert.equal(legacyStatus(2), "paid");
  assert.equal(legacyStatus("referenceexpired"), "expired");
  assert.equal(legacyStatus("4"), "cancelled");
  assert.equal(legacyStatus("x"), null);
});

test("GUID vazio não é id da AppyPay", () => {
  assert.equal(legacyAppypayId("00000000-0000-0000-0000-000000000000"), null);
  assert.equal(legacyAppypayId(null), null);
  assert.equal(legacyAppypayId(" 7E2143AB-CA4D-47CD-89F1-E88F1F2DDFB6 "), "7e2143ab-ca4d-47cd-89f1-e88f1f2ddfb6");
});

test("título: mesmo valor, o mais antigo, sem outra referência por pagar", () => {
  const open = [
    { ixcId: "30", amountKz: 15000, dueDate: "2026-12-10", hasPending: false },
    { ixcId: "20", amountKz: 15000, dueDate: "2026-11-10", hasPending: true },
    { ixcId: "10", amountKz: 9000, dueDate: "2026-10-10", hasPending: false },
  ];
  const pending = pickTitle(open, 15000, "pending");
  assert.ok(pending.ok && pending.title.ixcId === "30" && pending.others === 0);
  const paid = pickTitle(open, 15000.4, "paid");
  assert.ok(paid.ok && paid.title.ixcId === "20" && paid.others === 1);
  assert.equal(pickTitle(open, 12000, "paid").ok, false);
  assert.equal(pickTitle([], 12000, "paid").ok, false);
  assert.equal(pickTitle([open[1]!], 15000, "pending").ok, false);
});

test("avisos já enviados: só os desta referência", () => {
  const created = new Date("2026-11-20T08:00:00Z");
  const r = stagesSent({ 7: new Date("2026-11-20T09:00:00Z"), 3: new Date("2026-10-25T09:00:00Z"), 1: null }, created);
  assert.deepEqual(r.map((x) => x.kind), ["stage_7"]);
});
