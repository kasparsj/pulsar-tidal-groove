'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const Association=require('../lib/association')
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))

test('late grant after disconnect cannot reactivate disposed binding',async t=>{
  const child={}
  let resolve
  const released=[],reports=[]
  const ops={current:()=>({child}),attach:()=>new Promise(r=>{resolve=r}),
    renew:async()=>{},release:binding=>released.push(binding),waitReleased:async()=>{}}
  const a=new Association(message=>reports.push(message),ops)
  t.after(()=>a.dispose())
  await a.connect()
  assert.equal(typeof resolve,'function')
  a.disconnect()
  const old={child,pid:1,token:'old'}
  resolve(old)
  await a.pending
  assert(!a.binding)
  assert.deepEqual(released,[old])
  assert(!reports.some(message=>message.startsWith('Connected')))
})

test('renderer reservation survives an in-flight attempt and another instance cannot attach',async t=>{
  const child={}
  const released=[],reports=[]
  let resolve
  let attempts=0
  const ops={current:()=>({child}),attach:()=>{attempts++;return new Promise(r=>{resolve=r})},
    renew:async()=>{},release:binding=>released.push(binding),waitReleased:async()=>{}}
  const a=new Association(()=>{},ops)
  const b=new Association(message=>reports.push(message),ops)
  t.after(()=>{a.dispose();b.dispose()})
  await a.connect()
  await b.connect()
  assert.equal(attempts,1)
  assert(reports.at(-1).includes('Busy'))
  a.disconnect()
  resolve({child,pid:1,token:'old'})
  await a.pending
  await b.connect()
  assert.equal(attempts,2)
  b.disconnect()
  resolve({child,pid:1,token:'new'})
  await b.pending
  assert.deepEqual(released.map(binding=>binding.token),['old','new'])
})

test('replacement child loses old lease and fresh connection proves new child',async t=>{
  let child={}
  const releases=[]
  const reports=[]
  const ops={current:()=>({child}),attach:async target=>({child:target.child,pid:1,token:target.child}),
    renew:async binding=>{if(binding.child!==child)throw Error('Tidal session changed')},
    release:binding=>releases.push(binding.token),waitReleased:async()=>{}}
  const a=new Association(message=>reports.push(message),ops)
  t.after(()=>a.dispose())
  await a.connect()
  await delay(0)
  const old=child
  assert.equal(a.binding.token,old)
  child={}
  await a.pending
  assert(!a.binding)
  assert(reports.at(-1).startsWith('Offline'))
  assert.deepEqual(releases,[old])
  await a.connect()
  await delay(0)
  assert.equal(a.binding.token,child)
  a.disconnect()
  await a.pending
})

test('new package instance joins only an aborted prior reservation before reconnecting',async t=>{
  const child={}
  let finishRelease,attempts=0
  const reports=[]
  const ops={current:()=>({child}),attach:async()=>({child,pid:1,token:++attempts}),
    renew:async()=>{},release:()=>{},waitReleased:()=>new Promise(r=>{finishRelease=r})}
  const a=new Association(()=>{},ops)
  const b=new Association(message=>reports.push(message),ops)
  t.after(()=>{a.dispose();b.dispose()})
  await a.connect()
  await delay(0)
  assert.equal(a.binding.token,1)
  a.dispose()
  const joining=b.connect()
  await delay(0)
  assert.equal(attempts,1)
  assert(reports.at(-1).includes('Waiting for previous Groove release'))
  finishRelease()
  await joining
  await delay(0)
  assert.equal(b.binding.token,2)
  b.dispose()
  await delay(0)
  finishRelease()
  await b.pending
})

test('manual Connect after process loss waits for prior lease release',async t=>{
  let child={}
  let attempts=0,finishRelease
  const reports=[]
  const ops={current:()=>({child}),attach:async target=>({child:target.child,pid:1,token:++attempts}),
    renew:async binding=>{if(binding.child!==child)throw Error('Tidal session changed')},
    release:()=>{},waitReleased:()=>new Promise(r=>{finishRelease=r})}
  const a=new Association(message=>reports.push(message),ops)
  t.after(()=>a.dispose())
  await a.connect()
  await delay(0)
  assert.equal(a.binding.token,1)
  child={}
  for(let i=0;i<30 && !reports.at(-1)?.startsWith('Offline');i++)await delay(20)
  assert(reports.at(-1).startsWith('Offline'))
  assert(!a.binding)
  assert.equal(typeof finishRelease,'function')
  const joining=a.connect()
  await delay(0)
  assert.equal(attempts,1)
  finishRelease()
  await joining
  await delay(0)
  assert.equal(a.binding.token,2)
  assert.equal(a.binding.child,child)
  a.disconnect()
  await delay(0)
  finishRelease()
  await a.pending
})

test('renewal reports changed controls on the same connection',async t=>{
  const child={},reports=[]
  let attachCount=0,controls=true
  const ops={current:()=>({child}),attach:async()=>({child,pid:1,token:++attachCount,controls}),
    renew:async b=>{b.controls=controls},release:()=>{},waitReleased:async()=>{}}
  const a=new Association(message=>reports.push(message),ops)
  t.after(()=>a.dispose())
  await a.connect()
  await delay(0)
  const binding=a.binding
  controls=false
  for(let i=0;i<30 && !reports.at(-1)?.includes('Controls unavailable');i++) await delay(20)
  assert(reports.at(-1).includes('Controls unavailable'))
  assert.equal(a.binding,binding)
  controls=true
  for(let i=0;i<30 && reports.at(-1)?.includes('Controls unavailable');i++) await delay(20)
  assert.equal(reports.at(-1),'Connected · GHCi 1')
  assert.equal(a.binding,binding)
  assert.equal(attachCount,1)
})
