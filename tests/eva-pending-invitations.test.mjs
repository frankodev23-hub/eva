import assert from "node:assert/strict";
import test from "node:test";
import { readPendingInvitations } from "../app/pending-invitations.ts";

test("an empty invitation list succeeds without retrying", async () => {
  let calls = 0;
  const result = await readPendingInvitations(async () => {
    calls++;
    return { data: [], error: null, status: 200 };
  }, new AbortController().signal);
  assert.deepEqual(result, { status: "ready", rows: [] });
  assert.equal(calls, 1);
});

test("a temporary failure retries the read once", async () => {
  let calls = 0;
  const invitation = { company_id: "company", company_name: "Empresa", expires_at: "2027-01-01" };
  const load = async () => ++calls === 1
    ? { data: null, error: "temporary failure", status: 503 }
    : { data: [invitation], error: null, status: 200 };
  assert.deepEqual(await readPendingInvitations(load, new AbortController().signal), { status: "ready", rows: [invitation] });
  assert.equal(calls, 2);
  calls = 0;
  assert.deepEqual(await readPendingInvitations(async () => {
    calls++;
    return { data: null, error: "temporary failure", status: 502 };
  }, new AbortController().signal), { status: "unavailable" });
  assert.equal(calls, 2);
});

test("authorization, database errors and rate limits never retry automatically", async () => {
  for (const [status, outcome] of [[401, "unauthorized"], [403, "unauthorized"], [400, "failed"], [429, "unavailable"]]) {
    let calls = 0;
    const result = await readPendingInvitations(async () => {
      calls++;
      return { data: null, error: "request rejected", status };
    }, new AbortController().signal);
    assert.equal(result.status, outcome);
    assert.equal(calls, 1);
  }
});

test("leaving the account cancels retries and discards the result", async () => {
  const controller = new AbortController();
  let calls = 0;
  const loading = readPendingInvitations(async () => {
    calls++;
    return { data: null, error: "network", status: 0 };
  }, controller.signal);
  setTimeout(() => controller.abort(), 20);
  await assert.rejects(loading, { name: "AbortError" });
  assert.equal(calls, 1);
});
