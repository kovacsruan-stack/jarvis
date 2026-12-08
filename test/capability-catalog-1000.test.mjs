import test from 'node:test'
import assert from 'node:assert/strict'
import { CapabilityRegistry, populateCapabilityRegistry, CANONICAL_1000_CAPABILITIES, CAPABILITY_MODULES } from '../bridge/agent/index.mjs'
test('catalog 1000 preserves 400 legacy entries and adds 600 planned capabilities', () => {
 const registry=new CapabilityRegistry()
 assert.equal(populateCapabilityRegistry(registry),1000)
 assert.equal(CANONICAL_1000_CAPABILITIES.length,1000)
 assert.equal(CAPABILITY_MODULES.length,40)
 for(let n=1;n<=1000;n+=1){const x=registry.getByNumber(n);assert.ok(x,'Capacidade #'+n+' ausente');assert.equal(x.id,'cap_'+String(n).padStart(3,'0'))}
 const added=CANONICAL_1000_CAPABILITIES.filter(x=>x.catalogNumber>=401)
 assert.equal(added.length,600)
 assert.ok(added.every(x=>x.implementationStatus==='PLANNED'&&x.validationStatus==='NOT_TESTED'&&x.requiredTools.length===0))
 assert.equal(added.filter(x=>x.priority==='P0').length,120)
 assert.ok(added.filter(x=>x.priority==='P0').every(x=>x.origin==='alexa_ecosystem'))
 assert.equal(registry.list({moduleId:40,limit:100}).total,30)
 assert.equal(registry.list({limit:1000}).items.length,1000)
})
