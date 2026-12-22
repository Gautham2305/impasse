// One MCP call as account B through the second client (start tools/mcp-second-client.mjs first).
//   node tools/mcp-b-call.mjs impasse-scope-status '{"scopeId":"scope:..."}'
import { existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
const D='.harness/mcp-b', sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
async function rq(body){ const n=`b-${Date.now()}-${Math.random().toString(36).slice(2,6)}`; writeFileSync(`${D}/${n}.req.json`,JSON.stringify(body)); const f=`${D}/${n}.res.json`; for(let i=0;i<300;i++){ if(existsSync(f)){const o=JSON.parse(readFileSync(f,'utf8')); rmSync(f); return o;} await sleep(200);} throw new Error('no answer'); }
const names=(await rq({method:'tools/list',params:{}})).response.result.tools.map(t=>t.name);
const [,,tool,flag,extra]=process.argv;
// PowerShell 5.1 strips quotes inside arguments, so JSON can come from a file.
const args=flag==='--file'?readFileSync(extra,'utf8'):flag==='--proposal'?JSON.stringify({proposalId:extra}):flag; const name=names.find(n=>n.includes(tool));
const o=await rq({method:'tools/call',params:{name,arguments:JSON.parse(args??'{}')}});
console.log(JSON.stringify({tools:names.length,sentAt:o.sentAt,receivedAt:o.receivedAt}));
console.log((o.response?.result?.content??[]).map(c=>c.text).join('')||JSON.stringify(o).slice(0,500));
