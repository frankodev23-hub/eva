import test from 'node:test';
import assert from 'node:assert/strict';
import {canControl} from '../integrations/netsuite-browser/ev-control-origin.mjs';
import {readFileSync} from 'node:fs';
test('production scheduler controls restricted to exact origins and path',()=>{
 for(const origin of ['https://cadimport.netlify.app','https://cadimportinc.netlify.app','http://localhost:3000'])for(const type of ['eva-background-start','eva-background-pause','eva-background-mode','eva-background-history','eva-background-status'])assert.equal(canControl(origin,'/business/ev-import',type),true);
 for(const origin of ['https://evil.netlify.app','https://cadimport.netlify.app.evil.com','http://cadimport.netlify.app'])assert.equal(canControl(origin,'/business/ev-import','eva-background-start'),false);
 assert.equal(canControl('https://cadimport.netlify.app','/business','eva-background-start'),false);
 assert.equal(canControl('https://cadimport.netlify.app','/business/ev-import','eva-background-clear'),true);
});
test('manifest matches both production console origins',()=>{const m=JSON.parse(readFileSync(new URL('../integrations/netsuite-browser/manifest.json',import.meta.url)));assert.equal(m.version,'2.0.4.1');for(const origin of ['https://cadimport.netlify.app','https://cadimportinc.netlify.app'])assert.ok(m.externally_connectable.matches.includes(origin+'/*'));});
test('clear allowed only on approved console origins',()=>{for(const origin of ['https://cadimport.netlify.app','https://cadimportinc.netlify.app','http://localhost:3000']){assert.equal(canControl(origin,'/business/ev-import','eva-background-clear'),true);assert.equal(canControl(origin,'/business','eva-background-clear'),false);}assert.equal(canControl('https://evil.netlify.app','/business/ev-import','eva-background-clear'),false);});
