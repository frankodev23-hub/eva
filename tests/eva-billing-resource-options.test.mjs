import assert from "node:assert/strict";
import {test} from "node:test";
import {activeBillingResources,billingResourceOptions,billingLocationKey,groupBillingDrivers} from "../app/billing-resource-options.ts";

test("location keys normalize prefixes, spaces, case and typographic hyphens without merging site IDs",()=>{
  assert.equal(billingLocationKey(" CAD LOCATIONS : 009 ‑ Nj "), "009-nj");
  assert.notEqual(billingLocationKey("109-NJ"),billingLocationKey("009-NJ"));
  assert.equal(billingLocationKey(null),"");
});

test("NJ drivers move together when NC is selected, keeping real locations and hiding empty groups",()=>{
  const nj=["Luis","Francisco","JonCarlos","Rafaelito"].map(label=>({
    label,display_name:label,kind:"driver",territory:"CAD LOCATIONS : 009-NJ",
  }));
  for(const [selection,priority] of [["011-NC",1],["009 - nj",0]]){
    const groups=groupBillingDrivers([...nj,nj[0]],selection);
    assert.deepEqual(groups.map(g=>g.priority),[priority]);
    assert.equal(groups[0].drivers.length,4);
    assert.ok(groups[0].drivers.every(d=>d.territory==="CAD LOCATIONS : 009-NJ"));
  }
  const mixed=groupBillingDrivers([...nj,{...nj[0],label:"NC",territory:"011-NC"},
    {...nj[0],label:"unassigned",territory:null}],"011-NC");
  assert.deepEqual(mixed.map(g=>[g.priority,g.drivers.length]),[[0,1],[1,4],[2,1]]);
});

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
