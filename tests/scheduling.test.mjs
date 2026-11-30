import { test } from "node:test";
import assert from "node:assert/strict";
import { schedulingIntent } from "../app/scheduling.ts";

test("agenda una llamada con la hora dicha y aplica un valor predeterminado sin hora", () => {
  const now = new Date(2026, 10, 30, 12, 22);
  assert.equal(schedulingIntent("Llamar al cliente a la una de la tarde.", now).due.getHours(), 13);
  const global = schedulingIntent("EVA, llama al cliente Dani Smith Market.", now);
  assert.equal(global.customer, "Dani Smith Market");
  assert.equal(global.due.getMinutes(), 30);
  assert.equal(schedulingIntent("Llamar al cliente de Bravo Supermarket Patterson", now).customer,
    "Bravo Supermarket Patterson");
  assert.equal(schedulingIntent("El cliente abre a las 8 a. m.", now), null);
});

test("distingue variantes de fecha, AM y fechas explícitas inválidas", () => {
  const now = new Date(2026, 10, 30, 7, 15);
  assert.equal(schedulingIntent("Llamar al cliente a las ocho de la mañana.", now).due.getDate(), 30);
  assert.equal(schedulingIntent("Llamar al cliente mañana a las ocho de la mañana.", now).due.getDate(), 1);
  assert.equal(schedulingIntent("Agenda una cita con Dani Smith Market el 5 de diciembre a las dos de la tarde", now).customer, "Dani Smith Market");
  assert.equal(schedulingIntent("Llamar a Dani mañana a las 25:00", now).due, null);
  assert.equal(schedulingIntent("Llamar a Dani el 30 de febrero", now).due, null);
});
