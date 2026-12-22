'use strict'
const fs = require('fs')
const path = require('path')
const {performance} = require('perf_hooks')
const {randomUUID} = require('crypto')
const launch = require('./launch')
const ttl = 1000
const cap = 512000
const tuple = (v, n) => Array.isArray(v) && v.length === n
const label = v => typeof v === 'string' && v.length > 0 && v.length <= 256 && !/[\x00-\x1f]/.test(v)
const integer = (v, min, max) => Number.isSafeInteger(v) && v >= min && v <= max
const midi = v => integer(v, 0, 127)
const steps = v => Array.isArray(v) && v.length <= 2048 && v.every(n => Number.isFinite(n) && n >= 0 && n < 1)
const check = ok => { if (!ok) throw Error('Invalid arrangement') }

function transport(frame) {
  const [,length,repeating] = frame[9]
  const [origin,width] = frame[11] || [0,length]
  const cycle = frame[2]
  return {local:repeating ? origin + ((cycle % width) + width) % width : cycle,
    min:origin,max:repeating ? origin+width-1 : length}
}

function decode(raw, token, now, provider) {
  check(typeof raw === 'string' && Buffer.byteLength(raw) <= cap)
  const frame = JSON.parse(raw)
  check(tuple(frame,12) && frame[10] === 1)
  const [session,stamp,cycle,controls,xy,rows,anchors,generation,runs,descriptor,,loop] = frame
  if (!integer(stamp,1,now) || now-stamp>=ttl) throw Error('Invalid arrangement publication time')
  check(session === token &&
    Number.isFinite(cycle) && Math.abs(cycle) <= 1e9 && typeof xy === 'boolean' &&
    typeof generation === 'string' && generation.length <= 64 && /^(0|[1-9]\d*):(0|[1-9]\d*)$/.test(generation))
  check(tuple(descriptor,5))
  const [title,length,repeating,lanes,labels] = descriptor
  check(label(title) && integer(length,1,100000) && typeof repeating === 'boolean' &&
    Array.isArray(lanes) && integer(lanes.length,1,64) && lanes.every(label) &&
    Array.isArray(labels) && integer(labels.length,2,128) && labels.every(label) &&
    labels[0] === 'X' && labels[1] === 'Y' && tuple(controls,labels.length) && controls.every(midi))
  check(Array.isArray(anchors) && integer(anchors.length,1,1024) && anchors.every(a=>tuple(a,3) && label(a[0]) && midi(a[1]) && midi(a[2])) &&
    new Set(anchors.map(a=>a.slice(1).join(','))).size === anchors.length)
  check(loop === null || (repeating && tuple(loop,2) && integer(loop[0],0,length-1) && integer(loop[1],1,length-loop[0])))
  check(tuple(rows,lanes.length) && tuple(runs,lanes.length))
  const position = transport(frame)
  const index = n => integer(n,-1,anchors.length-1)
  let count = 0
  const grid = rows.map((row,i)=>{
    check(tuple(row,6))
    const [number,windows,written,played,anchor,status] = row
    check(number===i+1 && Array.isArray(windows) && Array.isArray(runs[i]) &&
      steps(written) && steps(played) && tuple(anchor,3) && index(anchor[0]) && index(anchor[1]) &&
      typeof anchor[2] === 'boolean' && ['score','off','override','native'].includes(status))
    let previous = 0, next = 0, scheduled = -1
    const spans = []
    for (const window of windows) {
      check(tuple(window,3))
      const [start,end,band] = window
      check(integer(start,previous,length-1) && integer(end,start+1,length) && label(band))
      previous = end
      let cursor = start
      while (cursor < end) {
        const run = runs[i][next++]
        check(tuple(run,3) && run[0] === cursor && integer(run[1],cursor+1,end) &&
          integer(run[2],0,anchors.length-1) && ++count <= 4096)
        const [a,b,k] = run
        if (a <= position.local && position.local < b) scheduled = k
        spans.push({start:a,end:b,band,phrase:anchors[k][0],kind:'unknown'})
        cursor = b
      }
    }
    check(next === runs[i].length && (loop === null || windows.some(([a,b])=>a===loop[0] && b===a+loop[1])))
    check(scheduled!==-1 || (!written.length && (status==='native' || !played.length)))
    check(status==='native' ? anchor[0]===-1 && anchor[1]===-1 && !anchor[2] :
      status === 'off' ? anchor[0]===-1 && anchor[1]===-1 && !played.length :
      anchor[0]===scheduled && (scheduled===-1 ? anchor[1]===-1 : anchor[1]>=0 && (xy || anchor[1]===scheduled)))
    return {id:'d'+number,label:(status==='off'?'Off · ':status==='override'?'Edit set · ':status==='native'?'Native · ':'')+lanes[i],spans}
  })
  const defaultScore = {version:1,title,length,lanes:grid,cues:[]}
  const score = provider?.score ? provider.score(JSON.parse(raw)) : defaultScore
  validateScore(score,defaultScore)
  check(!repeating || score.cues.length===0)
  return {frame,score,position,structure:JSON.stringify([descriptor,anchors,runs,loop,rows.map(r=>[r[0],r[1],r[5]])])}
}

// Trusted provider may enrich the map, but the live run boundaries are fixed.
function validateScore(score, base) {
  check(score && score.version===1 && score.title===base.title && score.length===base.length &&
    tuple(score.lanes,base.lanes.length) && Array.isArray(score.cues) && score.cues.length<=128 &&
    (score.seconds===undefined || Number.isFinite(score.seconds) && score.seconds>0 && score.seconds<=3600) &&
    (score.revision===undefined || label(score.revision)))
  for (const [i,lane] of score.lanes.entries()) {
    const expected = base.lanes[i]
    check(lane && lane.id===expected.id && label(lane.label) && tuple(lane.spans,expected.spans.length))
    for (const [j,span] of lane.spans.entries()) {
      const expectedSpan = expected.spans[j]
      check(span && span.start===expectedSpan.start && span.end===expectedSpan.end &&
        span.band===expectedSpan.band && label(span.phrase) &&
        ['unknown','pattern','rest','section'].includes(span.kind) &&
        (span.kind!=='pattern' || label(span.id) && label(span.label)) &&
        (span.label===undefined || label(span.label)) &&
        (span.notation===undefined || label(span.notation)))
      if (span.source!==undefined) {
        const source = span.source
        check(source && label(source.file) && integer(source.line,1,1e9) && /^[a-f0-9]{64}$/.test(source.hash))
      }
    }
  }
  for (const cue of score.cues) check(cue && integer(cue.at,0,score.length) && label(cue.label))
}

const resultCap = 512
const commandTimeout = 1500
const fileIdentity = stat => `${stat.dev}:${stat.ino}`

function readResult(root) {
  const {value,stat}=launch.readPrivateSlot(root,'command-result',resultCap)
  const [token,generation,dev,ino,status,...extra]=value.split(' ')
  check(!extra.length && ['submitted','busy','rejected','uncertain'].includes(status))
  return {token,generation,dev,ino,status,identity:fileIdentity(stat)}
}

class Reader {
  constructor(getSelection,getProvider,onFrame,onCommand=()=>{},ops=launch) {
    this.getSelection=getSelection
    this.getProvider=getProvider
    this.onFrame=onFrame
    this.onCommand=onCommand
    this.ops=ops
    this.ready=false
    this.running=false
    this.busy=false
    this.sendEpoch=0
  }

  resume() {
    if (this.disposed || this.timer) return
    this.running=true
    this.refresh()
    this.timer=setInterval(()=>this.refresh(),100)
  }

  suspend() {
    this.running=false
    clearInterval(this.timer)
    this.timer=null
    this.withdraw()
    this.cancelPending('Command outcome unknown because the panel was hidden.')
  }

  dispose() {
    this.disposed=true
    this.suspend()
    this.closeRetired()
  }

  closeRetired() {
    if (this.retiredFD!==undefined) fs.closeSync(this.retiredFD)
    this.retiredFD=undefined
  }

  cancelPending(message) {
    const pending=this.pending
    if (!pending) return
    this.pending=null
    this.closeRetired()
    this.retiredFD=pending.fd
    if (message) this.onCommand('uncertain',message,pending)
  }

  cancelVerification() { this.sendEpoch++ }

  withdraw(cancelPending=true) {
    this.cancelVerification()
    if (this.ready) {
      this.ready=false
      this.onFrame(null)
    }
    if (this.observation) this.onCommand('uncertain','Submitted command was not confirmed before arrangement withdrawal.',this.observation)
    this.observation=null
    if (cancelPending) this.cancelPending('Command outcome unknown because the arrangement was withdrawn.')
  }

  checkFresh(stamp,deadline) {
    const wall=Date.now()
    if (wall < this.lastWall) {
      this.last=Math.max(this.last,this.lastWall)
      this.lastWall=wall
      throw Error('Arrangement clock changed')
    }
    this.lastWall=wall
    if (!(wall>=stamp && wall-stamp<ttl && performance.now()<deadline)) throw Error('Arrangement frame expired')
  }

  get controlsAvailable() {
    return this.ready && this.selection?.controls===true &&
      this.generation?.split(':')[0]===this.selection.capabilityEpoch
  }

  observe(frame,position) {
    const awaiting=this.observation
    if (!awaiting || awaiting.selection!==this.selection || awaiting.generation!==this.generation) return
    if (!this.controlsAvailable) {
      this.observation=null
      this.onCommand('uncertain','Submitted command was not confirmed before control availability changed.',awaiting)
      return
    }
    const values=awaiting.values
    if (performance.now()>=awaiting.deadline) {
      this.observation=null
      this.onCommand('uncertain','Submitted command was not confirmed by a live sample.',awaiting)
      return
    }
    if (frame[1]<=awaiting.beforeStamp) return
    const matched=values.length===0 ? !frame[4] : values.length===2 ?
      frame[4] && frame[3][0]===values[0] && frame[3][1]===values[1] :
      Math.floor(position.local)===values[0]
    if (matched) {
      this.observation=null
      this.onCommand('observed','Requested state observed in live data.',awaiting)
    }
  }

  pollResult() {
    const pending=this.pending
    if (!pending) return
    if (this.selection!==pending.selection) {
      this.cancelPending('Command outcome unknown because the arrangement changed.')
      return
    }
    if (performance.now()>=pending.deadline) {
      this.cancelPending('No terminal command result. Outcome unknown.')
      return
    }
    let status
    try {
      const result=readResult(pending.selection.root)
      if (result.identity!==pending.previousResult && result.token===pending.selection.token &&
        result.generation===pending.generation && result.dev===pending.dev && result.ino===pending.ino)
        status=result.status
    } catch {}
    if (performance.now()>=pending.deadline) {
      this.cancelPending('No terminal command result. Outcome unknown.')
      return
    }
    if (!status) return
    this.pending=null
    fs.closeSync(pending.fd)
    if (status==='submitted') {
      if (this.ready && this.generation===pending.generation) {
        this.observation={...pending,deadline:performance.now()+commandTimeout}
        this.onCommand('submitted','Submitted · waiting for live feedback.',pending)
      } else this.onCommand('uncertain','Submitted, but the original arrangement is no longer visible.',pending)
    } else {
      this.observation=null
      this.onCommand(status,status==='busy'?'Scheduler action slot busy. Command rejected.':
        status==='uncertain'?'Command outcome uncertain.':'Publisher rejected the command.',pending)
    }
  }

  refresh() {
    if (!this.running || this.disposed) return
    try {
      const selection=this.getSelection()
      check(selection)
      if (selection!==this.selection) {
        this.withdraw()
        this.closeRetired()
        this.selection=selection
        this.last=0
        this.lastWall=0
        this.generation=null
      }
      const before=Date.now()
      if (before < this.lastWall) {
        this.last=Math.max(this.last,this.lastWall)
        this.lastWall=before
        throw Error('Arrangement clock changed')
      }
      this.ops.authorize(selection)
      this.pollResult()
      const raw=launch.readPrivateSlot(selection.root,'arrangement.json',cap).value
      // The publisher can replace a frame between starting and completing the
      // read. Use the actual observation time, then bound all later work.
      const now=Date.now(), mono=performance.now()
      if (now<before || now<this.lastWall) {
        this.last=Math.max(this.last,this.lastWall,before)
        this.lastWall=now
        throw Error('Arrangement clock changed')
      }
      this.lastWall=now
      const {frame,score,position,structure}=decode(raw,selection.token,now,this.getProvider())
      this.ops.authorize(selection)
      const stamp=frame[1], generation=frame[7]
      const deadline=stamp===this.last ? this.deadline : mono+ttl-(now-stamp)
      this.checkFresh(stamp,deadline)
      if (stamp===this.last) {
        check(this.ready && raw===this.raw)
      } else {
        check(stamp>this.last)
        if (generation===this.generation) check(structure===this.structure)
        else if (this.generation!==null) {
          const [epoch,serial]=generation.split(':').map(BigInt)
          const [previousEpoch,previousSerial]=this.generation.split(':').map(BigInt)
          check(epoch>previousEpoch || epoch===previousEpoch && serial>previousSerial)
          if (this.observation) this.onCommand('uncertain','Submitted, but the score generation changed.',this.observation)
          this.observation=null
          this.sendEpoch++
        }
        this.last=stamp
        this.deadline=deadline
        this.raw=raw
        this.generation=generation
        this.structure=structure
        this.seekMin=position.min
        this.seekMax=position.max
        this.ready=true
      }
      // A render can span a valid grant update. Keep the same fresh score and
      // repaint its controls when availability changes. A monotonic grant can
      // match this fixed frame epoch only once; it cannot toggle indefinitely.
      let available
      do {
        available=this.controlsAvailable
        this.onFrame(frame,score,position)
        this.ops.authorize(selection)
        this.checkFresh(stamp,deadline)
      } while (available!==this.controlsAvailable)
      this.observe(frame,position)
      this.lastError=null
    } catch (error) {
      this.lastError=error?.code==='ENOENT' ? 'No current arrangement frame' :
        ['Invalid arrangement publication time','Arrangement frame expired','Arrangement clock changed','Groove slot repeatedly replaced'].includes(error?.message) ?
        error.message : 'Arrangement frame invalid or lease unverified'
      let leased=false
      try {
        this.ops.authorize(this.selection)
        leased=this.getSelection()===this.selection
      } catch {}
      this.withdraw(!leased)
    }
  }

  async send(values,{deadline=Infinity}={}) {
    this.busy=false
    if (!this.running || !this.controlsAvailable || this.disposed || !Array.isArray(values)) return false
    if (this.sending || this.pending || values.length===1 && this.observation?.values.length===1) { this.busy=true; return false }
    if (!(values.length===0 || tuple(values,1) && integer(values[0],this.seekMin,this.seekMax) ||
        tuple(values,2) && values.every(midi))) return false
    values=[...values]
    const selection=this.selection, generation=this.generation, epoch=this.sendEpoch
    const stillCurrent=()=>this.running && this.ready && !this.disposed && this.selection===selection &&
      this.getSelection()===selection && this.generation===generation && this.sendEpoch===epoch &&
      this.controlsAvailable && performance.now()<deadline
    this.sending=true
    let fd,temporary
    try {
      if (!stillCurrent()) return false
      this.refresh()
      if (!stillCurrent()) return false
      await this.ops.verifyIdentity(selection)
      if (!stillCurrent() || this.pending || tuple(values,1) && !integer(values[0],this.seekMin,this.seekMax)) return false
      this.ops.authorize(selection)
      this.checkFresh(this.last,this.deadline)
      let previousResult
      try { previousResult=fileIdentity(fs.lstatSync(path.join(selection.root,'command-result'),{bigint:true})) } catch {}
      temporary=path.join(selection.root,'arrangement-command-'+selection.token+'-'+randomUUID())
      fd=fs.openSync(temporary,'wx',0o600)
      fs.writeFileSync(fd,JSON.stringify([selection.token,generation,values]).replace(/^\[/,'(').replace(/\]$/,')'))
      const stat=fs.fstatSync(fd,{bigint:true})
      this.ops.authorize(selection)
      this.checkFresh(this.last,this.deadline)
      if (!stillCurrent()) return false
      try { fs.linkSync(temporary,path.join(selection.root,'arrangement-command')) }
      catch (error) {
        this.busy=error.code==='EEXIST'
        if (this.busy) return false
        throw error
      }
      this.closeRetired()
      this.pending={fd,selection,generation,values:[...values],dev:String(stat.dev),ino:String(stat.ino),
        beforeStamp:this.last,deadline:performance.now()+commandTimeout,previousResult}
      fd=undefined
      if (this.observation?.values.length===1) this.onCommand('uncertain','Previous seek was submitted but not yet observed.',this.observation)
      this.observation=null
      this.onCommand('pending','Waiting for publisher result.',this.pending)
      return true
    } catch {
      this.busy=false
      this.withdraw()
      return false
    } finally {
      if (fd!==undefined) fs.closeSync(fd)
      if (temporary) {
        try {
          this.ops.verifyDirectories(selection)
          fs.unlinkSync(temporary)
        } catch {}
      }
      this.sending=false
    }
  }
}

module.exports={Reader,decode,transport}
