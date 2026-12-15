import assert from "node:assert/strict";
import { test } from "node:test";
import { accountPreferences, contrast, paletteTokens } from "../app/account-preferences.ts";
import { agingBucket } from "../app/receivables-portfolio.ts";

test("chosen palettes pass AA on foreground and against the workspace in both themes",()=>{
  for(const palette of ["neutral","executive","violet","pink","#ffffff","#000000","#ffea00","#29293a","#aaaaaa"]){
    for(const dark of [false,true]){
      const {primary,foreground}=paletteTokens(palette,dark);
      assert.ok(contrast(primary,foreground)>=4.5,palette);
      assert.ok(contrast(primary,dark?"#262626":"#f5f5f5")>=4.5,palette);
    }
  }
  const storage={getItem:()=>JSON.stringify({palette:"violet"})};
  assert.equal(accountPreferences({palette:"#a62d68"},"u",storage).palette,"#a62d68");
  assert.equal(accountPreferences(null,"u",storage).palette,"violet");
});

test("overdue aging classifies every boundary without including reference-day invoices",()=>{
  const ref="2026-12-14";
  const due=days=>new Date(Date.parse(ref)-days*86_400_000).toISOString().slice(0,10);
  const boundaries=[[0,"current"],[1,"days15"],[15,"days15"],[16,"days30"],[30,"days30"],
    [31,"days60"],[60,"days60"],[61,"days90"],[90,"days90"],[91,"days120"],[120,"days120"],[121,"days121"]];
  for(const [days,bucket] of boundaries)assert.equal(agingBucket(due(days),ref),bucket);
  assert.equal(agingBucket("",ref),"unknown");
});