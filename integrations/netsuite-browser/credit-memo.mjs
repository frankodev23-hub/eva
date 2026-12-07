// Runs in the page's own world. Never invokes Save or posts the memo.
export async function prefillCreditMemo(draft, recordId = null) {
  const url = new URL(location.href);
  if (url.pathname !== "/app/accounting/transactions/custcred.nl" ||
      (recordId ? url.searchParams.get("id") !== recordId || url.searchParams.get("e") !== "T" : url.searchParams.has("id"))) {
    return { error: "NetSuite no abrió el formulario solicitado." };
  }
  if (typeof window.require !== "function") return { error: "La API de edición de NetSuite no está disponible en este formulario." };
  const currentRecord = await new Promise((resolve) => {
    const timeout = setTimeout(() => resolve(null), 6000);
    window.require(["N/currentRecord"], (module) => { clearTimeout(timeout); resolve(module); });
  });
  const record = currentRecord?.get();
  if (!record || (recordId ? String(record.id) !== recordId : record.id || record.getLineCount({ sublistId: "item" }) !== 0)) {
    return { error: "El formulario de la nota de crédito no coincide con la solicitud." };
  }
  if (recordId && String(record.getValue({ fieldId: "tranid" })).trim().toUpperCase() !== draft.documentNumber) {
    return { error: "El número del crédito abierto no coincide con el crédito de EVA." };
  }
  let inserted = 0;
  try {
    if (String(record.getValue({ fieldId: "entity" })) !== draft.customerId) {
      record.setValue({ fieldId: "entity", value: Number(draft.customerId), forceSyncSourcing: true });
    }
    const normalize = (value) => String(value ?? "").trim().replace(/\s*:\s*/g, ":").toLowerCase();
    if (normalize(record.getText({ fieldId: "location" })) !== normalize(draft.location)) {
      record.setText({ fieldId: "location", text: draft.location, forceSyncSourcing: true });
    }
    if (String(record.getValue({ fieldId: "entity" })) !== draft.customerId ||
        normalize(record.getText({ fieldId: "location" })) !== normalize(draft.location)) {
      return { error: "Revisa el cliente y la locación en la pestaña de NetSuite." };
    }
    if (draft.date) {
      const [year, month, day] = draft.date.split("-").map(Number);
      record.setValue({ fieldId: "trandate", value: new Date(year, month - 1, day), forceSyncSourcing: true });
      const actual = record.getValue({ fieldId: "trandate" });
      if (!(actual instanceof Date) || actual.getFullYear() !== year || actual.getMonth() !== month - 1 || actual.getDate() !== day) {
        return { error: "NetSuite no conservó la fecha. Revisa el encabezado." };
      }
    }
    record.setValue({ fieldId: "otherrefnum", value: draft.po });
    if (String(record.getValue({ fieldId: "otherrefnum" })) !== draft.po) {
      return { error: "NetSuite no conservó PO #. Revisa el encabezado." };
    }
    if (recordId) {
      for (let line = record.getLineCount({ sublistId: "item" }) - 1; line >= 0; line--) {
        record.removeLine({ sublistId: "item", line });
      }
    }
    for (const line of draft.lines) {
      record.selectNewLine({ sublistId: "item" });
      const set = (fieldId, value) => record.setCurrentSublistValue({ sublistId: "item", fieldId, value, forceSyncSourcing: true });
      const get = (fieldId) => record.getCurrentSublistValue({ sublistId: "item", fieldId });
      set("item", Number(line.itemId));
      if (normalize(record.getCurrentSublistText({ sublistId: "item", fieldId: "units" })) !== "pcs") {
        record.setCurrentSublistText({ sublistId: "item", fieldId: "units", text: "PCS", forceSyncSourcing: true });
      }
      set("quantity", line.quantity);
      set("description", line.description);
      set("price", -1);
      set("rate", Number(line.rate));
      if (String(get("item")) !== line.itemId || Number(get("quantity")) !== line.quantity ||
          normalize(record.getCurrentSublistText({ sublistId: "item", fieldId: "units" })) !== "pcs" ||
          String(get("price")) !== "-1" || get("description") !== line.description ||
          Math.round(Number(get("rate")) * 100) !== Math.round(Number(line.rate) * 100) ||
          Math.round(Number(get("amount")) * 100) !== Math.round(Number(line.expectedAmount) * 100)) {
        throw new Error("La línea no coincide con EVA.");
      }
      record.commitLine({ sublistId: "item" });
      inserted++;
    }
    return { inserted };
  } catch {
    return { error: `Se cargaron ${inserted} de ${draft.lines.length} líneas. Revisa o cancela el formulario abierto en NetSuite.` };
  }
}

export function readCreditItem(itemId) {
  const url = new URL(location.href);
  if (url.pathname !== "/app/common/item/item.nl" || url.searchParams.get("id") !== itemId || url.searchParams.get("e") === "T") {
    return { error: "NetSuite no mostró la ficha del artículo solicitado." };
  }
  const field = (...ids) => {
    for (const id of ids) {
      const control = document.getElementById(id);
      const value = control?.value || document.getElementById(id + "_fs")?.textContent ||
        document.getElementById(id + "_fs_lbl")?.parentElement?.nextElementSibling?.textContent;
      if (value?.trim()) return value.trim();
    }
    return "";
  };
  const item = {
    code: field("itemid"), displayName: field("displayname"),
    saleUnit: field("saleunit") || field("unitstype"), description: field("salesdescription"),
  };
  return item.code && item.displayName && item.saleUnit ? item
    : { error: "No se pudieron verificar los campos de la ficha. Usa los datos visibles del artículo." };
}
