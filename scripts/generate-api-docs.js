#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {COMMANDS,FIELDS,LIMITS,COLORS,ICONS,PROBES,EFFORTS,MODES,SCREENSHOT_SCALES,KEY_PATTERN,SERVICE_PATTERN} = require('../extension/protocol');
const { LEDGER_STATE } = require('../driver/acceptance-ledger');
const properties = {
  id:{type:'string',maxLength:LIMITS.maxIdLength,pattern:'^[A-Za-z0-9][A-Za-z0-9_.:-]*$',description:'Unique request ID; generated when omitted. Accepted IDs are durably reserved before dispatch and never automatically expired. Use a caller-generated ID for mutations; inspect ambiguous outcomes, never retry under another ID.'},
  container:{type:'string',minLength:1,maxLength:LIMITS.maxContainerLength,description:'Exact, unambiguous Firefox contextual-identity name.'},
  tabId:{type:'integer',minimum:0},
  url:{type:'string',format:'uri',maxLength:8192,description:'Only https://chatgpt.com or http://driver:8080, without URL credentials.'},
  color:{type:'string',enum:COLORS}, icon:{type:'string',enum:ICONS},
  active:{type:'boolean',default:true},clear:{type:'boolean',default:true},
  selector:{type:'string',minLength:1,maxLength:LIMITS.maxSelectorLength,description:'Standard CSS selector; actions require exactly one match.'},
  text:{type:'string',maxLength:LIMITS.maxTextLength},
  maxLength:{type:'integer',minimum:1,maximum:LIMITS.maxReadTextLength,default:LIMITS.maxReadTextLength},
  probe:{type:'string',enum:PROBES,description:'Packaged diagnostics only. No arbitrary JavaScript evaluation.'},
  effort:{type:'string',enum:EFFORTS},
  mode:{type:'string',enum:MODES,description:'Explicit Chat or Work mode; no model or effort selection.'},
  scale:{type:'number',enum:SCREENSHOT_SCALES,default:1,description:'Native viewport JPEG scale for the explicit named tab; no user gesture or tab activation.'},
  service:{type:'string',pattern:SERVICE_PATTERN,description:'Exact service name; omit for read-only approval inspection.'},
  key:{type:'string',maxLength:64,pattern:KEY_PATTERN,description:'Named key or modified letter/digit; synthetic DOM events only.'},
  x:{type:'number',minimum:0,maximum:32767,description:'Viewport CSS-pixel x coordinate.'},
  y:{type:'number',minimum:0,maximum:32767,description:'Viewport CSS-pixel y coordinate.'},
  inspectionId:{type:'string',pattern:'^[a-f0-9]{32}$',description:'Single-use inspection ID returned by tabs.inspectAt, valid for 30 seconds in the same document.'},
  keys:{type:'array',minItems:1,maxItems:16,items:{type:'string',maxLength:64,pattern:KEY_PATTERN}},
  condition:{type:'string',enum:['present','visible','absent','hidden']},
  deltaX:{type:'integer',minimum:-100000,maximum:100000,default:0},
  deltaY:{type:'integer',minimum:-100000,maximum:100000,default:0},
  timeoutMs:{type:'integer',minimum:100,maximum:LIMITS.maxTimeoutMs,default:15000}
};
const schemas=COMMANDS.map(cmd=>{
  const keys=['id','timeoutMs',...(cmd==='containers.list'?[]:['container']),...FIELDS[cmd]];
  const required=['cmd',...(cmd==='containers.list'?[]:['container'])];
  for(const key of ['tabId','url','text','probe','effort','mode','key','x','y','inspectionId']) if(FIELDS[cmd].includes(key)) required.push(key);
  if(['tabs.click','tabs.type','tabs.query','tabs.queryAll','tabs.waitFor','tabs.scrollIntoView','tabs.hover','tabs.focus','tabs.screenshotElement','tabs.extractImage'].includes(cmd)) required.push('selector');
  if(cmd==='tabs.waitFor') required.push('condition');
  if(cmd==='tabs.keySequence') required.push('keys');
  const schema={type:'object',additionalProperties:false,properties:{cmd:{const:cmd},...Object.fromEntries(keys.map(k=>[k,properties[k]]))},required};
  if(cmd==='tabs.eval') schema.allOf=[{if:{properties:{probe:{const:'elements'}}},then:{required:['selector']}}];
  return schema;
});
const reply={description:'Command result or structured error. A timeout/disconnect after dispatch has an unknown browser outcome; inspect the page before issuing another mutation.',content:{'application/json':{schema:{oneOf:[
  {type:'object',required:['id','ok','result'],properties:{id:{type:'string'},ok:{const:true},result:{}}},
  {type:'object',required:['id','ok','error'],properties:{id:{type:['string','null']},ok:{const:false},error:{type:'object',required:['code','message'],properties:{code:{type:'string'},message:{type:'string'}}}}}
]}}}};
const spec={openapi:'3.1.0',info:{title:'Kasm Firefox Agent Driver',version:'0.1.0',description:'Server-to-server API for named Firefox containers. WebSocket, fixtures and health endpoints are private and are not part of this routed API. All commands require a separate API key. Browser Origin headers are refused.'},
  servers:[{url:'/agent-driver/v1'}],security:[{DriverKey:[]}],
  components:{securitySchemes:{DriverKey:{type:'apiKey',in:'header',name:'X-API-Key'}},schemas:{Command:{oneOf:schemas}}},
  paths:{'/status':{get:{summary:'Read driver readiness diagnostics',responses:{200:{"description":"Authenticated bridge state, extension version, pending count and ledger capacity. HTTP 200 means diagnostics were read, not command readiness.","content":{"application/json":{"schema":{"type":"object","required":["ok","result"],"properties":{"ok":{"const":true},"result":{"type":"object","required":["protocolVersion","bridge","pendingCommands","ledger"],"properties":{"protocolVersion":{"type":"integer"},"bridge":{"type":"object","required":["state","extensionVersion"],"properties":{"state":{"type":"string"},"extensionVersion":{"type":["string","null"]}}},"pendingCommands":{"type":"integer","minimum":0},"ledger":{"type":"object","required":["state","used","capacity"],"properties":{"state":{"enum":Object.values(LEDGER_STATE)},"used":{"type":["integer","null"],"minimum":0,"description":"Highest reserved sequence (null if unavailable); includes reads."},"capacity":{"type":"integer","minimum":1}}}}}}}}}},401:{description:'Invalid or missing API key'}}}},
  '/commands':{post:{summary:'Execute one browser command',requestBody:{required:true,content:{'application/json':{schema:{$ref:'#/components/schemas/Command'},example:{id:'ensure-1',cmd:'containers.ensure',container:'ChatGPT 1',color:'blue',icon:'fingerprint'}}}},responses:Object.fromEntries([200,400,401,403,409,413,415,422,429,502,503,504].map(n=>[n,reply]))}},
  '/openapi.json':{get:{summary:'Read this API definition',responses:{200:{description:'OpenAPI 3.1 document'}}}}}};
const target=path.join(__dirname,'..','docs','openapi.json');
const content=JSON.stringify(spec,null,2)+'\n';
if(process.argv.includes('--check')) {
  if(!fs.existsSync(target)||fs.readFileSync(target,'utf8')!==content) {console.error('API definition is out of date. Run node scripts/generate-api-docs.js.');process.exit(1);}
  console.log('API definition matches the shared command contract.');
} else fs.writeFileSync(target,content);
