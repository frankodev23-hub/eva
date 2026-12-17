import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {readFileSync,readdirSync} from 'node:fs';
test('Business and Employee sources preserve UTF-8 labels',()=>{
 const decoder=new TextDecoder('utf-8',{fatal:true});
 for(const p of readdirSync('app',{recursive:true}).filter(p=>/\.(tsx?|css)$/.test(p))){
  const s=decoder.decode(readFileSync('app/'+p));
  assert.doesNotMatch(s,/�|Ã[¡©­³º±]|(?:Cat\?logo|Tel\?fono|Veh\?culo|C\?digo|\w+ci\?n\b|sesi\?n\b|revisi\?n\b)/iu,p);
 }
});