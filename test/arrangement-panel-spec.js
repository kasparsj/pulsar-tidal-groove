'use strict'
const assert = require('assert').strict
const {spec,delay} = require('./panel')
const Panel = require('../lib/arrangement-panel')

spec('Arrangement panel supports unequal phrases, local transport and keyboard inspection',async workspace=>{
  const source={file:'written.txt',line:1,hash:'a'.repeat(64)}
  const score={version:1,title:'Study',length:19,lanes:[
    {id:'d1',label:'Line A',spans:[
      {start:0,end:7,band:'A',phrase:'Opening',kind:'pattern',id:'one',label:'Motif',source},
      {start:7,end:12,band:'B',phrase:'Bridge',kind:'pattern',id:'two',label:'Variation',source},
      {start:12,end:19,band:'C',phrase:'Closing',kind:'pattern',id:'one',label:'Motif'}
    ]},
    {id:'d2',label:'Line B',spans:[
      {start:0,end:7,band:'A',phrase:'Opening',kind:'rest'},
      {start:7,end:12,band:'B',phrase:'Bridge',kind:'unknown'},
      {start:12,end:19,band:'C',phrase:'Closing',kind:'section'}
    ]}
  ],cues:[{at:12,label:'Change'}]}
  const frame=['session',Date.now(),6.2,[20,35],false,[
    [1,[],[.25],[.5],[1,1,false],'score'],
    [2,[],[],[],[1,1,false],'score']
  ],[['Opening',0,0],['Bridge',20,35]],'1:1',[],['Study',19,true,['Line A','Line B'],['X','Y']],1,[7,5]]
  const panel=new Panel(()=>null,()=>({sourceLine:()=> 'authored expression'}),{}, {}, {authorize(){}})
  panel.reader.ready=true
  panel.reader.selection={controls:true,capabilityEpoch:'1'}
  panel.reader.generation='1:1'
  panel.reader.checkFresh=()=>{}
  workspace.appendChild(panel.element)
  const sent=[]
  panel.reader.send=values=>{sent.push(values);return true}
  try {
    panel.receive(frame,score,{local:8.2,min:7,max:11})
    const a=panel.arrangement
    assert.equal(a.cycle,8.2)
    assert(a.title.textContent.includes('Loop 7–12'))
    a.sizeInput.value='88'
    a.sizeInput.oninput()
    assert.equal(panel.serialize().height,88)
    a.select('d1',0,true)
    assert.equal(a.element.querySelectorAll('.ar-occurrence').length,1)
    assert.equal(a.element.querySelectorAll('.ar-span').length,6)
    a.select('d1',0,true)
    assert(a.seekButton.disabled)
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Home',bubbles:true}))
    assert.equal(a.selection.cycle,8)
    assert.equal(document.activeElement.dataset.start,'7')
    a.seekButton.click()
    assert.deepEqual(sent,[[8]])
    a.sourceButton.click()
    assert(panel.source.textContent.includes('authored expression'))
    a.select('d1',12,true)
    assert(panel.source.hidden)
    a.cueMarkers[0].click()
    assert.equal(a.selection.cycle,12)
    assert(a.seekButton.disabled)
    assert.equal(panel.reader.detailRows[0].hits.querySelectorAll('.written').length,1)
    assert.equal(panel.reader.detailRows[0].hits.querySelectorAll('.played').length,1)
    assert.equal(panel.anchorSelect.value,'')
    assert(!panel.dot.hidden)
    panel.anchorSelect.value='1'
    panel.anchorSelect.onchange()
    assert.deepEqual(sent.at(-1),[20,35])
    frame[4]=true
    panel.receive(frame,score,{local:8.2,min:7,max:11})
    assert.equal(panel.anchorSelect.value,'1')
    frame[3]=[21,35]
    panel.receive(frame,score,{local:8.2,min:7,max:11})
    assert.equal(panel.anchorSelect.value,'')
    frame[3]=[20,35]
    frame[4]=false
    panel.receive(frame,score,{local:8.2,min:7,max:11})
    assert.equal(panel.anchorSelect.value,'')
    panel.anchorSelect.value='1'
    panel.anchorSelect.onchange()
    assert.deepEqual(sent.slice(-2),[[20,35],[20,35]])
    panel.seek.value=''
    panel.receive(frame,score,{local:8.2,min:7,max:11})
    assert.equal(panel.seek.value,'')
    panel.seek.value='1'
    panel.receive(frame,score,{local:8.2,min:7,max:11})
    assert.equal(panel.seek.value,'1')

    // Model an occupied single-command slot and exercise the real pointer
    // callbacks, including a final coordinate delivered only at pointerup.
    const reader=panel.reader
    reader.ready=true
    reader.selection={controls:true,capabilityEpoch:'1'}
    reader.generation='1:1'
    const dragAttempts=[]
    let occupied=true
    reader.send=values=>{
      dragAttempts.push(values)
      reader.busy=occupied
      return !occupied
    }
    const pad=panel.pad
    pad.getBoundingClientRect=()=>({left:0,bottom:127,width:127,height:127})
    pad.setPointerCapture=()=>{}
    const pointer=(x,y)=>({button:0,pointerId:1,clientX:x,clientY:y})
    pad.onpointerdown(pointer(10,20))
    pad.onpointermove(pointer(30,40))
    pad.onpointerup(pointer(50,60))
    assert.deepEqual(dragAttempts,[[10,107]])
    await delay(0)
    assert(panel.commandStatus.textContent.includes('busy'))
    occupied=false
    await delay(150)
    assert.deepEqual(dragAttempts,[[10,107],[50,67]])
    assert(!panel.pendingDrag)

    occupied=true
    pad.onpointerdown(pointer(10,20))
    pad.onpointerup(pointer(30,40))
    // Reset supersedes queued XY and exposes the busy rejection.
    panel.content.querySelectorAll('button').forEach(button=>{
      if(button.textContent==='Reset controls') button.click()
    })
    await delay(0)
    assert.deepEqual(dragAttempts.at(-1),[])
    assert(panel.commandStatus.textContent.includes('Try again'))
    const resetCount=dragAttempts.length
    occupied=false
    await delay(150)
    assert.equal(dragAttempts.length,resetCount)

    // Bound a retry to the score generation and selection which produced it.
    occupied=true
    pad.onpointerdown(pointer(10,20))
    pad.onpointerup(pointer(20,30))
    reader.generation='1:2'
    frame[7]='1:2'
    panel.receive(frame,score,{local:8.2,min:7,max:11})
    occupied=false
    const generationCount=dragAttempts.length
    await delay(150)
    assert.equal(dragAttempts.length,generationCount)
    assert(panel.commandStatus.textContent.includes('cancelled'))

    // Reject a queued coordinate if the send refresh detects a replacement.
    occupied=true
    pad.onpointerdown(pointer(10,20))
    pad.onpointerup(pointer(20,30))
    reader.send=values=>{
      dragAttempts.push(values)
      reader.selection={controls:true,capabilityEpoch:'1'}
      reader.busy=false
      return false
    }
    await delay(150)
    assert(panel.commandStatus.textContent.includes('rejected'))
    assert(!panel.pendingDrag)
    assert.equal(panel.dragTimer,null)

    reader.send=values=>{dragAttempts.push(values);reader.busy=true;return false}
    pad.onpointerdown(pointer(10,20))
    pad.onpointerup(pointer(20,30))
    await delay(650)
    assert(panel.commandStatus.textContent.includes('stayed busy'))
    assert(!panel.pendingDrag)

    pad.onpointerdown(pointer(10,20))
    pad.onpointerup(pointer(20,30))
    panel.receive(null)
    assert(!panel.pendingDrag)
    panel.receive(frame,score,{local:8.2,min:7,max:11})
    panel.reader.ready=true
    panel.pad.onpointerdown(pointer(10,20))
    panel.pad.onpointerup(pointer(20,30))
    panel.show(false)
    assert(!panel.pendingDrag)
    assert.equal(panel.dragTimer,null)
    frame[5][0][4]=[-1,-1,true]
    frame[5][1][4]=[-1,-1,false]
    panel.receive(frame,score,{local:19,min:0,max:19})
    assert.equal(panel.reader.detailRows[0].position.textContent,'Stopped')
    assert(!panel.reader.detailRows[0].position.classList.contains('protected'))
    assert(panel.dot.hidden)
    assert.equal(panel.anchorSelect.value,'')
    panel.receive(null)
    assert(a.element.hidden && panel.details.hidden && panel.source.hidden)
    assert.equal(panel.source.textContent,'')
    assert(!panel.element.querySelector('.tidal-timeline'))
  } finally {
    panel.dispose()
    panel.element.remove()
  }
})

spec('Async XY verification cancels superseded coordinates and discrete reset wins',async workspace=>{
  const panel=new Panel(()=>null,()=>null)
  workspace.appendChild(panel.element)
  const reader=panel.reader
  reader.ready=true
  reader.selection={controls:true,capabilityEpoch:'1'}
  reader.generation='1:1'
  const score={version:1,title:'Synthetic',length:13,lanes:[{id:'d1',label:'Lane',spans:[
    {start:0,end:13,band:'Whole',phrase:'Base',kind:'unknown'}
  ]}],cues:[]}
  const frame=['session',Date.now(),1,[20,35],false,[[1,[],[0],[0],[0,0,false],'score']],
    [['Base',0,0]],'1:1',[],['Synthetic',13,true,['Lane'],['X','Y']],1,null]
  const attempts=[],submitted=[]
  let release
  reader.send=async values=>{
    attempts.push(values)
    reader.sending=true
    const epoch=reader.sendEpoch
    await new Promise(resolve=>{release=resolve})
    reader.sending=false
    if(epoch!==reader.sendEpoch) return false
    submitted.push(values)
    return true
  }
  try {
    panel.receive(frame,score,{local:1,min:0,max:12})
    const pad=panel.pad
    pad.getBoundingClientRect=()=>({left:0,bottom:127,width:127,height:127})
    pad.setPointerCapture=()=>{}
    const pointer=(x,y)=>({button:0,pointerId:1,clientX:x,clientY:y})
    pad.onpointerdown(pointer(10,20))
    pad.onpointermove(pointer(30,40))
    pad.onpointerup(pointer(50,60))
    assert.deepEqual(attempts,[[10,107]])
    release()
    await delay(150)
    assert.deepEqual(attempts,[[10,107],[50,67]])
    assert.deepEqual(submitted,[])
    release()
    await delay(0)
    assert.deepEqual(submitted,[[50,67]])
    // A wholly new gesture can arrive before the first gesture's canceled
    // verification has settled. Only the latest new pointerup is submitted.
    pad.onpointerdown(pointer(14,24))
    pad.onpointerup(pointer(20,30))
    pad.onpointerdown({...pointer(60,70),pointerId:2})
    pad.onpointerup({...pointer(75,85),pointerId:2})
    release()
    await delay(150)
    assert.deepEqual(attempts.at(-1),[75,42],'new gesture resumed after cancelled verification')
    assert.deepEqual(submitted,[[50,67]],'cancelled old gesture never submitted')
    release()
    await delay(0)
    assert.deepEqual(submitted,[[50,67],[75,42]],'latest new pointerup submitted')
    pad.onpointerdown(pointer(14,24))
    pad.onpointerup(pointer(20,30))
    const reset=panel.sendDiscrete([])
    release()
    await delay(0)
    assert.deepEqual(attempts.at(-1),[])
    release()
    assert(await reset)
    assert.deepEqual(submitted,[[50,67],[75,42],[]])
    assert(!panel.pendingDrag)
  } finally { panel.dispose(); panel.element.remove() }
})

spec('Command feedback follows its score and connection while preserving uncertainty',async workspace=>{
  const panel=new Panel(()=>null,()=>null)
  workspace.appendChild(panel.element)
  const reader=panel.reader
  const score={version:1,title:'Synthetic',length:13,lanes:[{id:'d1',label:'Lane',spans:[
    {start:0,end:13,band:'Whole',phrase:'Base',kind:'unknown'}
  ]}],cues:[]}
  const frame=['session',Date.now(),1,[20,35],false,[[1,[],[0],[0],[0,0,false],'score']],
    [['Base',0,0]],'1:1',[],['Synthetic',13,true,['Lane'],['X','Y']],1,null]
  const receive=()=>panel.receive(frame,score,{local:1,min:0,max:12})
  try {
    reader.ready=true
    reader.selection={controls:true,capabilityEpoch:'1'}
    reader.generation='1:1'
    receive()
    const first={selection:reader.selection,generation:reader.generation}
    reader.onCommand('observed','Requested state observed in live data.',first)
    assert(!panel.commandStatus.hidden)
    reader.generation=frame[7]='1:2'
    receive()
    assert(panel.commandStatus.hidden,'completed status clears on a new generation')
    reader.onCommand('rejected','Publisher rejected the command.',first)
    assert(panel.commandStatus.hidden,'late terminal status from old generation stays hidden')
    const second={selection:reader.selection,generation:reader.generation}
    reader.onCommand('observed','Requested state observed in live data.',second)
    reader.selection={controls:true,capabilityEpoch:'1'}
    receive()
    assert(panel.commandStatus.hidden,'completed status clears on a new binding')
    const third={selection:reader.selection,generation:reader.generation}
    reader.observation={...third,values:[20,35]}
    reader.onCommand('submitted','Submitted · waiting for live feedback.',third)
    reader.withdraw()
    assert(panel.commandStatus.textContent.includes('Previous arrangement'))
    assert(panel.commandStatus.textContent.includes('not confirmed'))
    reader.ready=true
    reader.selection={controls:true,capabilityEpoch:'1'}
    receive()
    assert(panel.commandStatus.textContent.includes('Previous arrangement'))
    const current={selection:reader.selection,generation:reader.generation}
    reader.onCommand('observed','Requested state observed in live data.',current)
    assert.equal(panel.commandStatus.textContent,'Requested state observed in live data.')
    reader.withdraw()
    assert(panel.commandStatus.hidden,'completed status clears on withdrawal')
  } finally { panel.dispose(); panel.element.remove() }
})

spec('Link capability changes revoke all controls and queued XY without hiding the score',async workspace=>{
  const panel=new Panel(()=>null,()=>null)
  workspace.appendChild(panel.element)
  const reader=panel.reader
  const binding=reader.selection={controls:true,capabilityEpoch:'1'}
  reader.ready=true
  reader.running=true
  const score={version:1,title:'Synthetic',length:13,lanes:[{id:'d1',label:'Lane',spans:[
    {start:0,end:13,band:'Whole',phrase:'Base',kind:'unknown'}
  ]}],cues:[]}
  const frame=['session',Date.now(),1,[20,35],false,[[1,[],[0],[0],[0,0,false],'score']],
    [['Base',0,0]],'1:1',[],['Synthetic',13,true,['Lane'],['X','Y']],1,null]
  const receive=gen=>{
    reader.generation=frame[7]=gen
    panel.receive(frame,score,{local:1,min:0,max:12})
  }
  const disabled=expected=>{
    for(const control of [panel.pad,panel.anchorSelect,panel.resetButton,panel.seek,panel.detailSeek,panel.arrangement.seekButton])
      assert.equal(control.disabled,expected,control.textContent)
  }
  const sent=[]
  let occupied=true
  reader.send=values=>{sent.push(values);reader.busy=occupied;return !occupied}
  panel.setConnectionStatus('Connected · GHCi 42')
  try {
    receive('1:1')
    disabled(false)
    panel.pad.getBoundingClientRect=()=>({left:0,bottom:127,width:127,height:127})
    panel.pad.setPointerCapture=()=>{}
    panel.pad.onpointerdown({button:0,pointerId:1,clientX:10,clientY:20})
    panel.pad.onpointermove({pointerId:1,clientX:20,clientY:30})
    await delay(0)
    assert(panel.pendingDrag)
    binding.controls=false
    binding.capabilityEpoch='2'
    receive('1:1')
    disabled(true)
    assert(!panel.pendingDrag)
    assert(panel.status.textContent.includes('Controls unavailable'))
    assert(!panel.details.hidden)
    receive('2:1')
    disabled(true)
    binding.controls=true
    binding.capabilityEpoch='3'
    receive('2:1')
    disabled(true)
    occupied=false
    receive('3:1')
    disabled(false)
    assert(!panel.status.textContent.includes('Controls unavailable'))
    const count=sent.length
    await delay(150)
    assert.equal(sent.length,count)
    panel.resetButton.click()
    assert.deepEqual(sent.at(-1),[])
    assert.equal(reader.selection,binding)
  } finally { panel.dispose(); panel.element.remove() }
})
