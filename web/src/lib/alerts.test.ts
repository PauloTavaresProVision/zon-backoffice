import assert from "node:assert/strict";
import { test } from "node:test";
import { alertDue } from "./alerts";

test("um alerta por problema em cada intervalo", () => {
  const now = new Date("2026-11-23T10:00:00Z");
  assert.equal(alertDue(null, now, 60), true);
  assert.equal(alertDue("2026-11-23T09:30:00Z", now, 60), false);
  assert.equal(alertDue("2026-11-23T09:00:00Z", now, 60), true);
  assert.equal(alertDue("lixo", now, 60), true);
});
