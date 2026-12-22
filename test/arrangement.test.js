'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('fs')
const os=require('os')
const path=require('path')
const {decode,Reader}=require('../lib/arrangement-reader')
const {performance}=require('node:perf_hooks')
const launch=require('../lib/launch')

const token='p-42-'+'a'.repeat(32)
function fixture(stamp=Date.now(),loop=[7,5]) {
  const cycle=8.5
  return [token,stamp,cycle,[0,127,20],false,
    [[1,[[0,7,'Opening'],[7,12,'Center'],[12,19,'End']],[],[0.5],[1,1,false],'score'],
     [2,[[2,7,'Opening'],[7,12,'Center'],[12,17,'End']],[0],[0],[2,2,false],'score']],
    [['One',0,0],['Two',127,0],['Three',0,127]],'1:1',
    [[[0,7,0],[7,12,1],[12,19,2]],[[2,7,1],[7,12,2],[12,17,0]]],
    ['Asymmetric',19,true,['Low','High'],['X','Y','Blend']],1,loop]
}
function parse(frame,provider) {
  return decode(JSON.stringify(frame),token,frame[1],provider)
}
test('explicit loop maps absolute transport onto shared window, per-lane anchors differ',()=>{
  const f=fixture()
  assert.deepEqual(parse(f).position,{local:10.5,min:7,max:11})
  f[2]=10
  assert.equal(parse(f).position.local,7)
  f[2]=-1
  assert.equal(parse(f).position.local,11)
  f[2]=8.5
  f[11]=null
  assert.equal(parse(f).position.local,8.5)
  f[4]=true
  f[5][0][4][1]=0
  assert.equal(parse(f).frame[5][0][4][1],0)
  f[5][0][5]='off'
  f[5][0][3]=[]
  f[5][0][4]=[-1,-1,false]
  assert.match(parse(f).score.lanes[0].label,/Off/)
})
test('rejects invalid anchors, loop ranges, structure, mixed positions and malformed data',()=>{
  for (const change of [
    f=>f[5][0][4][0]=2, f=>f[5][0][4][1]=0,
    f=>f[11]=[0,7], f=>f[11]=[7,0], f=>f[9][2]=false,
    f=>f[8][0][1][0]=8, f=>f[8][0][1][2]=99,
    f=>f[5][0][5]='off', f=>f[5][0][3]=[1], f=>f[10]=2,
    f=>f[3].push(20),f=>f[5].reverse()
  ]) {
    const f=fixture(); change(f)
    assert.throws(()=>parse(f))
  }
})
test('finite score supports endpoint and no repeat',()=>{
  const f=fixture(undefined,null)
  f[9][2]=false
  f[2]=19
  for(const row of f[5]) { row[2]=[]; row[3]=[]; row[4]=[-1,-1,false] }
  assert.deepEqual(parse(f).position,{local:19,min:0,max:19})
})
test('provider enrichment is checked against live lane boundaries',()=>{
  const f=fixture()
  const provider={score:()=>parse(f).score}
  assert.equal(parse(f,provider).score.title,'Asymmetric')
  provider.score=()=>{
    const score=parse(f).score
    score.lanes[0].spans[0].start=1
    return score
  }
  assert.throws(()=>parse(f,provider))
  provider.score=frame=>{
    const score=parse(frame).score
    frame[5][0][3]=[0.1,0.2]
    frame[3]=[99,99]
    return score
  }
  const isolated=parse(f,provider)
  assert.deepEqual(isolated.frame[5][0][3],[0.5])
  assert.deepEqual(isolated.frame[3],[0,127,20])
})
test('hits are silent in gaps and after staggered ends, including stopped voices',()=>{
  const f=fixture(undefined,null)
  f[2]=18
  f[5][0][4]=[2,2,false]
  f[5][1][4]=[-1,-1,false]
  assert.throws(()=>parse(f))
  f[5][1][3]=[]
  assert.throws(()=>parse(f))
  f[5][1][2]=[]
  assert.doesNotThrow(()=>parse(f))
  f[2]=1
  f[5][0][4]=[0,0,false]
  f[5][1][5]='off'
  f[5][1][2]=[0.5]
  assert.throws(()=>parse(f))
  f[2]=3
  assert.doesNotThrow(()=>parse(f))
})

function leasedFixture(t) {
  const parent=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'groove-reader-')))
  const entry=path.join(parent,'42'),boot='b'.repeat(32),challenge='c'.repeat(32)
  fs.mkdirSync(entry,{mode:0o700})
  const root=path.join(entry,boot)
  fs.mkdirSync(root,{mode:0o700})
  const put=(name,data)=>fs.writeFileSync(path.join(root,name),data,{mode:0o600})
  const bootReport=boot+' tdl-1.10.3-8cd927fe tdl-cr-1.10.2-ae81ecd8 link-v1'
  const marker=path.join(entry,'boot')
  fs.writeFileSync(marker,bootReport,{mode:0o600})
  const selection={parent,entry,root,stats:[parent,entry,root].map(p=>fs.lstatSync(p)),
    marker:fs.lstatSync(marker),bootReport,boot,challenge,token,pid:42,counter:0,ackedCounter:0,
    ackAt:performance.now(),capabilityEpoch:'1',controls:true}
  put('selection',[boot,challenge,token,'0','controls','1'].join(' '))
  const renew=()=>{
    selection.counter++
    selection.ackedCounter=selection.counter
    selection.ackAt=performance.now()
    put('selection',[boot,challenge,token,selection.counter,selection.controls?'controls':'observe',selection.capabilityEpoch].join(' '))
  }
  const ops={...launch,authorize:launch.verifyLease,verifyIdentity:async s=>launch.verifyLease(s)}
  const slot=path.join(root,'arrangement-command')
  const result=(status,gen='1:1')=>{
    const stat=fs.lstatSync(slot,{bigint:true})
    fs.unlinkSync(slot)
    put('result.tmp',[token,gen,String(stat.dev),String(stat.ino),status].join(' '))
    fs.renameSync(path.join(root,'result.tmp'),path.join(root,'command-result'))
  }
  const makeReader=(provider,onFrame=()=>{},onCommand=()=>{})=>{
    const reader=new Reader(()=>selection,()=>provider,onFrame,onCommand,ops)
    t.after(()=>reader.dispose())
    return reader
  }
  t.after(()=>fs.rmSync(parent,{recursive:true}))
  return {root,put,selection,renew,ops,slot,result,makeReader}
}
test('reader fences commands and correlates terminal status across generation, busy slot and suspension',async t=>{
  const f=leasedFixture(t)
  let frame=fixture(Date.now()-10)
  const publish=()=>f.put('arrangement.json',JSON.stringify(frame))
  const status=[]
  const reader=f.makeReader(null,()=>{},(s,message)=>status.push([s,message]))
  publish()
  reader.resume()
  assert(reader.ready)
  assert(await reader.send([7]))
  assert.equal(fs.readFileSync(f.slot,'utf8'),'("'+token+'","1:1",[7])')
  assert(!(await reader.send([8])))
  assert(reader.busy)
  assert(!(await reader.send([10,20])))
  assert(reader.busy)
  // Publisher result must match command inode and generation.
  f.put('command-result',[token,'1:1','0','0','submitted'].join(' '))
  reader.refresh()
  assert(reader.pending)
  f.result('busy')
  reader.refresh()
  assert(!reader.pending)
  assert.equal(status.at(-1)[0],'busy')
  assert(!(await reader.send([12])))
  assert(!reader.busy)
  frame[7]='1:2'; frame[1]++; publish()
  assert(!(await reader.send([7])))
  assert(await reader.send([8]))
  f.result('submitted','1:2')
  frame[2]=5
  frame[1]++; publish()
  reader.refresh()
  assert.equal(status.at(-1)[0],'submitted')
  frame[2]=5.3; frame[1]++; publish()
  reader.refresh()
  assert.equal(status.at(-1)[0],'submitted')
  frame[2]=5.8; frame[1]++; publish()
  reader.refresh()
  assert.equal(status.at(-1)[0],'submitted')
  frame[2]=6.9; frame[1]++; publish()
  reader.refresh()
  // Loop [7,12), transport 6.9 displays 8.9.
  assert.equal(status.at(-1)[0],'observed')
  frame[11]=null; frame[2]=8.9; frame[1]++; publish()
  reader.refresh()
  assert(!reader.ready)
  frame[7]='1:3'; frame[1]++; publish()
  reader.refresh()
  assert(reader.ready)
  reader.suspend()
  assert(!(await reader.send([7])))
  reader.dispose()
  assert(!(await reader.send([])))
})
test('slow provider or renderer cannot publish expired frames or commands',async t=>{
  const f=leasedFixture(t)
  const pause=()=>Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,1100)
  let frame=fixture()
  const publish=()=>f.put('arrangement.json',JSON.stringify(frame))
  let slow=true,slowDisplay=false
  const provider={score:frame=>{
    if(slow) pause()
    return parse(frame).score
  }}
  const reader=f.makeReader(provider,frame=>{if(frame && slowDisplay) pause()})
  publish()
  reader.resume()
  assert(!reader.ready)
  slow=false;f.renew();frame=fixture();publish()
  reader.refresh()
  assert(reader.ready)
  slow=true
  reader.refresh()
  assert(!reader.ready)
  slow=false;f.renew();frame=fixture();publish()
  reader.refresh()
  assert(reader.ready)
  slowDisplay=true
  assert(!(await reader.send([8])))
  assert(!reader.ready)
  assert(!reader.busy)
  assert(!fs.existsSync(f.slot))
})
test('verification delayed across withdrawal and observe-only capability rejects without slot creation',async t=>{
  const f=leasedFixture(t)
  f.put('arrangement.json',JSON.stringify(fixture()))
  let resolve
  f.ops.verifyIdentity=()=>new Promise(r=>{resolve=r})
  const reader=f.makeReader(null)
  reader.resume()
  const send=reader.send([8])
  reader.suspend()
  resolve()
  assert(!(await send))
  assert(!fs.existsSync(f.slot))
  f.renew()
  f.put('arrangement.json',JSON.stringify(fixture(Date.now())))
  reader.resume()
  f.ops.verifyIdentity=()=>new Promise(r=>setTimeout(r,80))
  assert(!(await reader.send([45,90],{deadline:performance.now()+30})))
  assert(!fs.existsSync(f.slot))
  reader.suspend()
  f.ops.verifyIdentity=async s=>launch.verifyLease(s)
  f.selection.controls=false
  f.selection.capabilityEpoch='2'
  f.renew()
  f.put('arrangement.json',JSON.stringify(fixture(Date.now())))
  reader.resume()
  assert(!(await reader.send([8])))
  assert(!fs.existsSync(f.slot))
})
test('oversized, malformed, future and expired frames reject',()=>{
  const f=fixture()
  assert.throws(()=>decode(' '.repeat(512001),token,Date.now()))
  assert.throws(()=>decode('{',token,Date.now()))
  assert.throws(()=>decode(JSON.stringify(f),token,f[1]-1))
  assert.throws(()=>decode(JSON.stringify(f),token,f[1]+1000))
})
test('late correlated result stays uncertain and seek awaits observed result',async t=>{
  const f=leasedFixture(t)
  let frame=fixture(Date.now()-10)
  const publish=()=>f.put('arrangement.json',JSON.stringify(frame))
  const status=[]
  const reader=f.makeReader(null,()=>{},s=>status.push(s))
  publish()
  reader.resume()
  assert(await reader.send([7]))
  reader.pending.deadline=performance.now()-1
  f.result('submitted')
  reader.refresh()
  assert.equal(status.at(-1),'uncertain')
  assert(!reader.pending)
  assert(reader.retiredFD!==undefined)
  assert(await reader.send([7]))
  assert.equal(reader.retiredFD,undefined)
  f.result('submitted')
  reader.refresh()
  assert.equal(status.at(-1),'submitted')
  assert(!(await reader.send([8])))
  assert(reader.busy)
  frame[2]=5; frame[1]++; publish()
  reader.refresh()
  assert.equal(status.at(-1),'observed')
  assert(await reader.send([8]))
})
test('private slot retries atomic replacement after an old descriptor becomes unlinked',t=>{
  const f=leasedFixture(t)
  const slot=path.join(f.root,'selection')
  const originalOpen=fs.openSync,originalStat=fs.fstatSync
  let opened,replaced=false
  const body=fs.readFileSync(slot)
  fs.openSync=function(name,...args) {
    const fd=originalOpen.call(fs,name,...args)
    if(name===slot && !replaced) opened=fd
    return fd
  }
  fs.fstatSync=function(fd,...args) {
    if(fd===opened && !replaced) {
      replaced=true
      const temporary=path.join(f.root,'selection.tmp')
      fs.writeFileSync(temporary,body,{mode:0o600})
      fs.renameSync(temporary,slot)
      assert.equal(originalStat.call(fs,fd).nlink,0)
    }
    return originalStat.call(fs,fd,...args)
  }
  try {
    assert.doesNotThrow(()=>launch.verifyLease(f.selection))
    assert(replaced)
  } finally { fs.openSync=originalOpen;fs.fstatSync=originalStat }
})
test('frame published during the file open uses actual observation time and rejects truly future time',t=>{
  const f=leasedFixture(t)
  const frame=fixture(Date.now()-10)
  const filename=path.join(f.root,'arrangement.json')
  f.put('arrangement.json',JSON.stringify(frame))
  const reader=f.makeReader(null)
  const originalOpen=fs.openSync
  let replaced=false
  fs.openSync=function(name,...args) {
    if(name===filename && !replaced) {
      replaced=true
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,15)
      frame[1]=Date.now()
      f.put('arrangement.tmp',JSON.stringify(frame))
      fs.renameSync(path.join(f.root,'arrangement.tmp'),filename)
    }
    return originalOpen.call(fs,name,...args)
  }
  try {
    reader.resume()
    assert(replaced)
    assert(reader.ready)
  } finally { fs.openSync=originalOpen }
  frame[1]=Date.now()+1000
  f.put('arrangement.json',JSON.stringify(frame))
  reader.refresh()
  assert(!reader.ready)
  assert.equal(reader.lastError,'Invalid arrangement publication time')
})
test('published example represents loop as origin and width in every lane',()=>{
  const example=require('../examples/score.json')
  assert.deepEqual(example.loop,[3,5])
  const [origin,width]=example.loop
  assert(origin>=0 && width>0 && origin+width<=example.length)
  assert(example.lanes.every(lane=>lane.windows.some(([start,end])=>start===origin && end===origin+width)))
})

test('dynamic grants fence stale frames and delayed verification without replacing the lease',async t=>{
  const f=leasedFixture(t)
  let frame=fixture(Date.now()-20)
  const publish=gen=>{
    frame[7]=gen
    frame[1]++
    f.put('arrangement.json',JSON.stringify(frame))
  }
  const grant=(mode,epoch,counter=f.selection.ackedCounter)=>f.put('selection',
    [f.selection.boot,f.selection.challenge,token,counter,mode,epoch].join(' '))
  const reader=f.makeReader(null)
  publish('1:1')
  reader.resume()
  assert(reader.controlsAvailable)
  let release
  f.ops.verifyIdentity=()=>new Promise(resolve=>{release=resolve})
  const delayed=reader.send([45,90])
  grant('observe','2')
  reader.refresh()
  assert(reader.ready)
  assert(!reader.controlsAvailable)
  publish('2:1')
  reader.refresh()
  assert(reader.ready)
  for(const values of [[45,90],[],[8]]) assert(!(await reader.send(values)))
  grant('controls','3')
  reader.refresh()
  assert(reader.ready)
  assert(!reader.controlsAvailable,'fresh off grant cannot authorize old frame')
  publish('3:1')
  reader.refresh()
  assert(reader.controlsAvailable)
  release()
  assert(!(await delayed),'verification from prior epoch cannot submit')
  assert(!fs.existsSync(f.slot))
  f.ops.verifyIdentity=async s=>launch.verifyLease(s)
  assert(await reader.send([45,90]))
  grant('observe','4')
  reader.refresh()
  f.result('rejected','3:1')
  publish('4:1')
  reader.refresh()
  assert(!reader.pending)
  assert(reader.ready)
  assert(!reader.controlsAvailable)
  grant('controls','5')
  publish('5:1')
  reader.refresh()
  assert.equal(reader.selection,f.selection)
  assert(reader.controlsAvailable)
  assert(await reader.send([]))
  f.result('rejected','5:1')
  reader.refresh()
  assert(await reader.send([8]))
})

test('grant freshness, monotonic epoch, mode consistency and frame regression fail closed',async t=>{
  const f=leasedFixture(t)
  const s=f.selection
  const body=(counter,mode,epoch)=>[s.boot,s.challenge,token,counter,mode,epoch].join(' ')
  s.sentAt=new Map([[1,performance.now()]])
  s.counter=1
  f.put('selection',body(1,'observe','2'))
  launch.verifyLease(s)
  assert.equal(s.ackedCounter,1)
  assert.equal(s.controls,false)
  assert.equal(s.capabilityEpoch,'2')
  for(const invalid of [
    body(0,'controls','3'),body(2,'controls','3'),body(1,'controls','1'),
    body(1,'controls','2'),body(1,'controls','03'),body(1,'unknown','3'),
    body(1,'controls','3')+' extra'
  ]) {
    f.put('selection',invalid)
    assert.throws(()=>launch.verifyLease(s))
    assert.equal(s.controls,false)
    assert.equal(s.capabilityEpoch,'2')
  }
  f.put('selection',body(1,'controls','4'))
  launch.verifyLease(s)
  assert.equal(s.controls,true)
  const frame=fixture(Date.now()-10)
  const publish=gen=>{
    frame[7]=gen; frame[1]++
    f.put('arrangement.json',JSON.stringify(frame))
  }
  publish('4:1')
  const reader=f.makeReader(null)
  reader.resume()
  assert(reader.controlsAvailable)
  publish('3:99')
  reader.refresh()
  assert(!reader.ready)
  publish('4:2')
  reader.refresh()
  assert(reader.controlsAvailable)
  s.ackAt=performance.now()-1001
  reader.refresh()
  assert(!reader.controlsAvailable)
  assert(!(await reader.send([])))
})

test('valid grant change during rendering repaints the same frame and keeps observation through recovery',async t=>{
  const f=leasedFixture(t)
  const frame=fixture(Date.now()-20)
  const grant=(mode,epoch)=>f.put('selection',
    [f.selection.boot,f.selection.challenge,token,f.selection.ackedCounter,mode,epoch].join(' '))
  const publish=gen=>{
    frame[7]=gen; frame[1]++
    f.put('arrangement.json',JSON.stringify(frame))
  }
  let duringRender=()=>grant('observe','2')
  const painted=[]
  const reader=f.makeReader(null,value=>{
    painted.push(value ? [value[7],reader.controlsAvailable] : null)
    if (duringRender) {
      const change=duringRender
      duringRender=null
      change()
    }
  })
  publish('1:1')
  reader.resume()
  assert.deepEqual(painted,[['1:1',true],['1:1',false]])
  assert(reader.ready)
  assert.equal(reader.lastError,null)
  const deadline=reader.deadline
  reader.refresh()
  assert.equal(reader.deadline,deadline,'duplicate frame does not extend its freshness')
  assert.deepEqual(painted.at(-1),['1:1',false])
  assert(!(await reader.send([45,90])))
  publish('2:1')
  reader.refresh()
  assert.deepEqual(painted.at(-1),['2:1',false])
  // A fresh frame can precede its matching grant. Repaint on the late grant.
  duringRender=()=>grant('controls','3')
  publish('3:1')
  reader.refresh()
  assert.deepEqual(painted.slice(-2),[['3:1',false],['3:1',true]])
  assert.equal(reader.selection,f.selection)
  assert(!painted.includes(null))
  assert(await reader.send([]))
  f.result('rejected','3:1')
  reader.refresh()
  duringRender=()=>{f.selection.ackAt=performance.now()-1001}
  reader.refresh()
  assert.equal(painted.at(-1),null)
  assert(!reader.ready)
  assert(!(await reader.send([])))
})

test('native lanes have no score position and can play after their authored window',()=>{
  const f=fixture(undefined,null)
  f[2]=18
  f[5][0][4]=[2,2,false]
  f[5][1].splice(2,4,[],[0,.25],[-1,-1,false],'native')
  assert.match(parse(f).score.lanes[1].label,/Native/)
  f[5][1][3]=[]
  assert.match(parse(f).score.lanes[1].label,/Native/)
  f[5][1][2]=[0.5]
  assert.throws(()=>parse(f))
  f[5][1][2]=[]
  f[5][1][4]=[-1,-1,true]
  assert.throws(()=>parse(f))
  f[5][1][4]=[2,2,false]
  assert.throws(()=>parse(f))
})
