import test from "node:test";
import assert from "node:assert/strict";
import { prefillCreditMemo } from "../integrations/netsuite-browser/credit-memo.mjs";

test("precarga un crédito nuevo, confirma el importe y nunca guarda el documento", async () => {
  globalThis.location = { href: "https://5616726.app.netsuite.com/app/accounting/transactions/custcred.nl?cf=163" };
  const header = {};
  const committed = [];
  let line;
  const record = {
    getLineCount: () => committed.length,
    setValue: ({ fieldId, value }) => { header[fieldId] = value; },
    getValue: ({ fieldId }) => header[fieldId],
    getText: ({ fieldId }) => header[fieldId],
    setText: ({ fieldId, text }) => { header[fieldId] = text; },
    selectNewLine: () => { line = { units: "PCS" }; },
    setCurrentSublistValue: ({ fieldId, value }) => { line[fieldId] = value; },
    getCurrentSublistText: ({ fieldId }) => line[fieldId],
    getCurrentSublistValue: ({ fieldId }) => fieldId === "amount" ? line.quantity * line.rate : line[fieldId],
    commitLine: () => committed.push(line),
    removeLine: ({ line }) => committed.splice(line, 1),
    save: () => assert.fail("Save debe ser manual"),
  };
  globalThis.window = { require: (_modules, receive) => receive({ get: () => record }) };
  try {
    const draft = { customerId: "123", location: "CAD LOCATIONS : 009-NJ", po: "RET-12", date: "2026-11-24",
      lines: [{ itemId: "22101", quantity: 3, description: "Prueba ficticia", rate: "1.79", expectedAmount: "5.37" }] };
    assert.deepEqual(await prefillCreditMemo(draft), { inserted: 1 });
    assert.deepEqual(header.trandate, new Date(2026, 10, 24));
    assert.equal(header.otherrefnum, "RET-12");
    assert.equal(committed[0].price, -1);
    assert.equal(committed[0].rate, 1.79);
    committed.length = 0;
    draft.lines[0].expectedAmount = "5.36";
    assert.match((await prefillCreditMemo(draft)).error, /0 de 1/);
    assert.equal(committed.length, 0);

    globalThis.location.href = "https://5616726.app.netsuite.com/app/accounting/transactions/custcred.nl?id=802&e=T";
    record.id = 802;
    header.tranid = "CM902";
    committed.push({ description: "Línea original" });
    draft.documentNumber = "CM903";
    assert.match((await prefillCreditMemo(draft, "802")).error, /no coincide/);
    assert.deepEqual(committed, [{ description: "Línea original" }]);

    draft.documentNumber = "CM902";
    draft.lines[0].expectedAmount = "5.37";
    assert.deepEqual(await prefillCreditMemo(draft, "802"), { inserted: 1 });
    assert.equal(committed.length, 1);
    assert.equal(committed[0].description, "Prueba ficticia");
  } finally {
    delete globalThis.window;
    delete globalThis.location;
  }
});
