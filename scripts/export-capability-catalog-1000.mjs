import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { CANONICAL_1000_CAPABILITIES } from '../bridge/agent/capabilities/catalog_400.mjs'
import { CAPABILITY_MODULES } from '../bridge/agent/capabilities/capability_schema.mjs'
const out=resolve('docs/capabilities'), entries=CANONICAL_1000_CAPABILITIES
if(entries.length!==1000||new Set(entries.map(x=>x.id)).size!==1000)throw new Error('Catálogo inválido')
const byId=new Map(CAPABILITY_MODULES.map(x=>[x.id,x]))
const json=JSON.stringify({version:1,total:entries.length,modules:CAPABILITY_MODULES,capabilities:entries},null,2)
const cols=['catalogNumber','id','name','description','moduleId','category','intent','priority','origin','permissionLevel','implementationStatus','validationStatus','specialistAgent','requiredTools','dependencies','configRequirements','blockerReason']
const cell=v=>'"'+(Array.isArray(v)?v.join('; '):String(v??'')).replaceAll('"','""')+'"'
const csv=[cols.join(','),...entries.map(x=>cols.map(k=>cell(x[k])).join(','))].join('\n')+'\n'
const moduleRows=CAPABILITY_MODULES.map(m=>'| '+m.id+'. '+m.name+' | '+m.range[0]+'–'+m.range[1]+' | '+entries.filter(x=>x.moduleId===m.id).length+' | '+(m.priority||'P2')+' |')
const rows=entries.map(x=>'| '+x.catalogNumber+' | '+x.name.replaceAll('|','\\|')+' | '+x.moduleId+'. '+(byId.get(x.moduleId)?.name||x.category)+' | '+x.implementationStatus+'/'+x.validationStatus+' | '+(x.priority||'P2')+' |')
const md=['# JARVIS 4.0 — Catálogo de 1000 capacidades','','Total: **1000**. Os registros 001–400 preservam o catálogo anterior. Os registros 401–1000 são backlog planejado e não representam funções já implementadas.','','## Resumo por módulo','','| Módulo | Faixa | Total | Prioridade |','|---|---:|---:|---|',...moduleRows,'','## Capacidades','','| Nº | Capacidade | Módulo | Status | Prioridade |','|---:|---|---|---|---|',...rows,''].join('\n')
await Promise.all([writeFile(resolve(out,'CAPABILITY_CATALOG_1000.json'),json+'\n','utf8'),writeFile(resolve(out,'CAPABILITY_CATALOG_1000.csv'),csv,'utf8'),writeFile(resolve(out,'CAPABILITY_CATALOG_1000.md'),md,'utf8')])
console.log(JSON.stringify({total:entries.length,modules:CAPABILITY_MODULES.length}))
