import assert from "node:assert/strict";
import {test} from "node:test";
import {activeBillingResources,billingResourceOptions} from "../app/billing-resource-options.ts";

test("billing keeps active drivers from the logistics catalog across locations", () => {
  const driver = (name, location, active = true) => ({kind:"driver",name,location,label:name,active});
  const entries = activeBillingResources([
    driver("Luis", "009-NJ"), driver("Rafaelito", "009-NJ"), driver("Francisco", "009-NJ"),
    driver("JonCarlos", "009-NJ"), driver("Ana", "011-NC"), driver("Luis inactivo", "009-NJ", false),
    driver("Esteban", null),
    {kind:"vehicle",name:"Van NJ",label:"nj",location:"009-NJ",active:true},
    {kind:"vehicle",name:"Van NC",label:"nc",location:"011-NC",active:true},
    {kind:"vehicle",name:"Van general",label:"general",location:null,active:true},
  ]);
  const ordered = (location) => billingResourceOptions(entries,"driver",[location]).map(d=>d.label);
  assert.deepEqual(ordered("CAD LOCATIONS : 009-NJ"),["Francisco","JonCarlos","Luis","Rafaelito","Ana","Esteban"]);
  assert.deepEqual(ordered("CAD LOCATIONS : 011-NC"),["Ana","Francisco","JonCarlos","Luis","Rafaelito","Esteban"]);
  assert.deepEqual(billingResourceOptions(entries,"vehicle",["CAD LOCATIONS : 009-NJ"]).map(v=>v.label),["nj","general"]);
});
