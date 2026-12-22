'use strict'

const {Reader} = require('./arrangement-reader')
const colors = ['#79d4b1', '#84bff3', '#b9a3fa', '#f5a8bc', '#f1c179', '#bace77']
const clamp = (n, min, max) => Math.min(max, Math.max(min, n))
const pct = n => (n * 100) + '%'
const dragRetryMs = 100
const dragMaxAge = 500

function add(parent, tag, className = '', label = '') {
  const el = document.createElement(tag)
  el.className = className
  el.textContent = label
  parent.appendChild(el)
  return el
}

function button(parent, label, action) {
  const el = add(parent, 'button', 'btn btn-sm', label)
  el.type = 'button'
  el.onclick = action
  return el
}

class Arrangement {
  constructor(parent, send, source, state = {}) {
    this.element = add(parent, 'section', 'ar-score')
    this.element.hidden = true
    this.send = send
    this.openSource = source
    this.closeSource = () => {}
    this.follow = true
    this.cycle = 0
    this.height = Number.isFinite(state.height) ? clamp(state.height, 55, 500) : 180
    const heading = add(this.element, 'div', 'ar-heading')
    this.title = add(heading, 'strong')
    this.live = add(heading, 'span', 'ar-live')
    const tools = add(this.element, 'div', 'ar-tools')
    button(tools, 'Fit tracks', () => {
      this.height = clamp(this.scroll.scrollHeight + this.scroll.offsetHeight - this.scroll.clientHeight, 55, 500)
      this.size()
    })
    button(tools, 'Full', () => this.setRange(0, this.score.length))
    this.detailZoom = button(tools, 'Zoom selection', () => {
      const span = this.selectedSpan()
      if (span) this.setRange(span.start, span.end)
      else this.zoom(.5)
    })
    button(tools, '−', () => this.zoom(2))
    button(tools, '+', () => this.zoom(.5))
    button(tools, '←', () => this.pan(-.5))
    button(tools, '→', () => this.pan(.5))
    this.followButton = button(tools, 'Follow', () => {
      this.follow = !this.follow
      this.update(this.cycle)
    })
    const resize = add(tools,'label','ar-size-label','Grid height')
    this.sizeInput = add(resize,'input','ar-size')
    this.sizeInput.type = 'range'
    this.sizeInput.min = '55'
    this.sizeInput.max = '500'
    this.sizeInput.value = String(this.height)
    this.sizeInput.oninput = () => {
      this.height = Number(this.sizeInput.value)
      this.size()
    }
    this.range = add(tools, 'span', 'ar-range')
    this.scroll = add(this.element, 'div', 'ar-scroll')
    this.size()
    this.scroll.tabIndex = 0
    this.scroll.setAttribute('aria-label', 'Arrangement grid')
    this.scroll.addEventListener('keydown', event => this.key(event))
    const ruler = add(this.scroll, 'div', 'ar-ruler')
    add(ruler, 'span', '', 'Cycle')
    this.axis = add(ruler, 'div', 'ar-axis')
    this.rows = add(this.scroll, 'div', 'ar-rows')
    this.cues = add(this.scroll, 'div', 'ar-cues')
    const foot = add(this.element, 'div', 'ar-footer')
    this.detail = add(foot, 'span', 'ar-selection')
    this.occurrences = add(foot, 'div', 'ar-occurrences')
    button(foot, 'Previous', () => this.step(-1))
    button(foot, 'Next', () => this.step(1))
    this.sourceButton = button(foot, 'Source', () => {
      const source = this.selectedSpan()?.source
      if (source) this.openSource(source)
    })
    this.seekButton = button(foot, 'Seek', () => {
      if (!this.seekButton.disabled) this.send([this.selection.cycle])
    })
    this.lanes = []
  }

  size() {
    this.scroll.style.maxHeight = Math.min(this.height, Math.max(55, window.innerHeight * .38)) + 'px'
    this.sizeInput.value = String(this.height)
  }

  setScore(score) {
    const old = this.score
    this.score = score
    this.element.hidden = !score
    if (!score) {
      this.selection = null
      this.rows.replaceChildren()
      this.lanes = []
      return
    }
    const focused = this.scroll.contains(document.activeElement)
    if (!old || old.length !== score.length || old.title !== score.title) {
      this.start = 0
      this.end = score.length
      this.selection = {id:score.lanes[0].id, cycle:0}
    } else if (!score.lanes.some(lane => lane.id === this.selection?.id)) {
      this.selection = {id:score.lanes[0].id, cycle:0}
    }
    if(this.selection?.cue && !score.cues.some(cue=>cue.at===this.selection.cycle))
      this.selection = {id:this.selection.id,cycle:this.selection.cycle}
    this.title.textContent = score.title + (score.revision ? ' · Written score ' + score.revision : '')
    this.lanes = score.lanes
    this.rows.replaceChildren()
    const bands = [...new Set(score.lanes.flatMap(lane => lane.spans.map(span => span.band)))]
    this.elements = score.lanes.map(lane => {
      const row = add(this.rows, 'div', 'ar-lane')
      add(row, 'span', 'ar-label', lane.label)
      const track = add(row, 'div', 'ar-track')
      const blocks = lane.spans.map(span => {
        const el = button(track, span.label ? span.phrase + ' · ' + span.label : span.phrase,
          () => this.select(lane.id, span.start, true))
        el.className = 'ar-span ar-' + span.kind
        el.dataset.start = String(span.start)
        el.title = [span.band,span.phrase,span.notation || span.label,span.start + '–' + span.end].filter(Boolean).join(' · ')
        el.style.setProperty('--tone', colors[bands.indexOf(span.band)%colors.length])
        el.tabIndex = -1
        return el
      })
      const cursor = add(track, 'div', 'ar-cursor')
      return {blocks, cursor}
    })
    this.cues.replaceChildren()
    this.cueMarkers = score.cues.map(cue => {
      const el = button(this.cues,cue.at+' · '+cue.label,()=>{
        this.selection = {id:this.selection?.id || this.lanes[0].id,cycle:cue.at,cue:true}
        this.follow = false
        this.closeSource()
        this.paint()
        el.focus({preventScroll:true})
      })
      el.title = cue.label + ' · ' + cue.at
      return el
    })
    this.cues.hidden = !score.cues.length
    this.paint()
    if (focused && this.selection) this.select(this.selection.id,this.selection.cycle,true)
  }

  setRange(start,end) {
    if (!this.score) return
    const width = clamp(end-start,1,this.score.length)
    this.start = clamp(start,0,this.score.length-width)
    this.end = this.start+width
    this.paint()
  }

  zoom(factor) {
    const width = clamp((this.end-this.start)*factor,1,this.score.length)
    const center = this.selection?.cycle ?? this.cycle
    this.setRange(center-width/2,center+width/2)
  }

  pan(fraction) {
    this.follow = false
    const delta = (this.end-this.start)*fraction
    this.setRange(this.start+delta,this.end+delta)
  }

  selectedSpan() {
    const lane = this.lanes.find(lane => lane.id===this.selection?.id)
    return this.selection?.cue ? undefined :
      lane?.spans.find(span => span.start<=this.selection.cycle && this.selection.cycle<span.end)
  }

  select(id, cycle, focus = false) {
    if (!this.score || !this.lanes.some(lane => lane.id===id)) return
    this.closeSource()
    this.selection = {id, cycle:clamp(cycle,0,this.score.length)}
    this.follow = false
    const width = this.end-this.start
    if (cycle<this.start || cycle>=this.end && this.end!==this.score.length)
      this.setRange(cycle-width/2,cycle+width/2)
    else this.paint()
    if (focus) {
      const laneIndex = this.lanes.findIndex(lane => lane.id===id)
      const blockIndex = this.lanes[laneIndex].spans.indexOf(this.selectedSpan())
      const target = this.elements[laneIndex].blocks[blockIndex]
      if (target && !target.hidden) {
        target.focus({preventScroll:true})
        const row = target.closest('.ar-lane')
        const top = row.offsetTop, bottom = top + row.offsetHeight
        if (top < this.scroll.scrollTop + 24) this.scroll.scrollTop = Math.max(0,top-24)
        else if (bottom > this.scroll.scrollTop + this.scroll.clientHeight)
          this.scroll.scrollTop = bottom-this.scroll.clientHeight
      } else this.scroll.focus({preventScroll:true})
    }
  }

  step(direction) {
    const lane = this.lanes.find(lane => lane.id===this.selection?.id)
    if (!lane) return
    const spans = lane.spans
    const next = direction>0 ? spans.find(span=>span.start>this.selection.cycle)
      : spans.filter(span=>span.start<this.selection.cycle).at(-1)
    if(next) this.select(lane.id,next.start,true)
  }

  key(event) {
    if (!this.selection || !this.score) return
    const index = this.lanes.findIndex(lane=>lane.id===this.selection.id)
    switch (event.key) {
      case 'Home': this.select(this.selection.id,clamp(Math.floor(this.cycle),0,this.score.length),true); break
      case 'End': this.select(this.selection.id,this.score.length,true); break
      case 'ArrowLeft': this.step(-1); break
      case 'ArrowRight': this.step(1); break
      case 'ArrowUp': this.select(this.lanes[Math.max(0,index-1)].id,this.selection.cycle,true); break
      case 'ArrowDown': this.select(this.lanes[Math.min(index+1,this.lanes.length-1)].id,this.selection.cycle,true); break
      default: return
    }
    event.preventDefault()
    event.stopPropagation()
  }

  update(cycle, transport = this.transport) {
    if (!this.score) return
    this.cycle = cycle
    this.transport = transport
    if (this.follow && (cycle<this.start || cycle>=this.end)) {
      const width = this.end-this.start
      this.setRange(cycle-width/4,cycle+width*.75)
    } else this.paintCursor()
    this.live.textContent = 'LIVE ' + cycle.toFixed(2)
    this.followButton.classList.toggle('selected',this.follow)
    this.followButton.setAttribute('aria-pressed',String(this.follow))
    this.seekState()
  }

  seekState() {
    const cycle = this.selection?.cycle
    this.seekButton.disabled = this.controlsAvailable===false || this.selection?.cue===true || !Number.isInteger(cycle) || !this.transport ||
      cycle<this.transport.min || cycle>this.transport.max
    this.seekButton.textContent = Number.isFinite(cycle) ? 'Seek ' + cycle : 'Seek'
  }

  paintCursor() {
    const width = this.end-this.start
    for (const {cursor} of this.elements || []) {
      cursor.hidden = this.cycle<this.start || this.cycle>this.end
      cursor.style.left = pct((this.cycle-this.start)/width)
    }
  }

  paint() {
    if (!this.score) return
    const width = this.end-this.start
    this.range.textContent = Math.round(this.start)+'–'+Math.round(this.end)+' / '+this.score.length+' cycles'
    this.axis.replaceChildren()
    const tick = Math.max(1,Math.pow(2,Math.ceil(Math.log2(width/8))))
    for(let n=Math.ceil(this.start/tick)*tick;n<=this.end;n+=tick) {
      const marker = add(this.axis,'span','ar-tick',String(n))
      marker.style.left = pct((n-this.start)/width)
    }
    const picked = this.selectedSpan()
    this.lanes.forEach((lane,i) => {
      lane.spans.forEach((span,j)=>{
        const el = this.elements[i].blocks[j]
        el.hidden = span.end<=this.start || span.start>=this.end
        el.style.left = pct((Math.max(span.start,this.start)-this.start)/width)
        el.style.width = pct(Math.max(0,Math.min(span.end,this.end)-Math.max(span.start,this.start))/width)
        const active = lane.id===this.selection?.id && span===picked
        el.classList.toggle('ar-picked',active)
        el.classList.toggle('ar-occurrence',!active && lane.id===this.selection?.id && !!picked?.id && span.id===picked.id)
        el.tabIndex = active ? 0 : -1
      })
    })
    this.score.cues.forEach((cue,i)=>{
      const el = this.cueMarkers[i]
      el.hidden = cue.at<this.start || cue.at>this.end
      el.classList.toggle('selected',this.selection?.cue===true && this.selection.cycle===cue.at)
    })
    const lane = this.lanes.find(l=>l.id===this.selection?.id)
    this.detail.textContent = this.selection?.cue ? this.score.cues.find(cue=>cue.at===this.selection.cycle)?.label || '' : picked ? [lane.label,picked.band,picked.phrase,picked.notation || picked.label,picked.start+'–'+picked.end].filter(Boolean).join(' · ') :
      (lane ? lane.label+' · Cycle '+this.selection.cycle : '')
    this.sourceButton.disabled = !picked?.source
    this.occurrences.replaceChildren()
    if (picked?.id) {
      const matches = lane.spans.filter(span=>span.id===picked.id)
      for (const span of matches) button(this.occurrences,String(span.start),()=>this.select(lane.id,span.start,true))
    }
    this.seekState()
    this.paintCursor()
  }
}

class Panel {
  constructor(getSelection,getProvider,state = {},actions = {},ops) {
    this.getProvider = getProvider
    this.element = document.createElement('section')
    this.element.className = 'pulsar-tidal-groove native-key-bindings'
    this.element.setAttribute('aria-label','Groove')
    const header=add(this.element,'header','ar-package-heading')
    add(header,'strong','','Groove')
    this.connectionStatus='Offline · No publisher connected'
    this.status=add(header,'span','ar-status',this.connectionStatus)
    this.status.setAttribute('role','status')
    button(header,'Connect',()=>actions.connect?.())
    button(header,'Disconnect',()=>actions.disconnect?.())
    this.arrangement = new Arrangement(this.element,values=>this.sendDiscrete(values),
      source=>this.sourceLine(source),state)
    this.source = add(this.element,'pre','ar-source')
    this.source.hidden = true
    this.arrangement.closeSource=()=>{this.openedSource=null;this.source.hidden=true;this.source.textContent=''}
    this.commandStatus = add(this.element,'div','ar-command-status')
    this.commandStatus.setAttribute('role','status')
    this.commandStatus.hidden = true
    this.details = add(this.element,'details','ar-details')
    add(this.details,'summary','','Live detail · Written and performed')
    this.title = add(this.details,'div','ar-detail-title')
    this.content = add(this.details,'div','ar-detail-content')
    this.details.hidden = true
    this.details.open = state.detailsOpen===true
    this.dragVersion=0
    this.reader = new Reader(getSelection,getProvider,(frame,score,transport)=>this.receive(frame,score,transport),
      (status,message,origin)=>this.feedback(message,status,origin),ops)
    this.resizer = ()=>this.arrangement.size()
    window.addEventListener('resize',this.resizer)
  }

  show(visible) {
    if (visible) { this.reader.resume(); this.updateStatus() }
    else {
      this.cancelDrag('XY drag cancelled because the panel was hidden.')
      this.reader.suspend()
      this.receive(null)
    }
  }

  dispose() {
    this.show(false)
    this.reader.dispose()
    window.removeEventListener('resize',this.resizer)
  }

  serialize() { return {height:this.arrangement.height,detailsOpen:this.details.open} }

  setConnectionStatus(message) {
    this.connectionStatus=message
    this.updateStatus()
  }

  updateStatus() {
    const waiting=this.connectionStatus.startsWith('Connected') && this.reader.running && !this.reader.ready
    const connected=this.connectionStatus.startsWith('Connected')
    const status=connected ? this.connectionStatus.replace(' · Controls unavailable','') : this.connectionStatus
    const unavailable=connected && (this.reader.running ? !this.reader.controlsAvailable : this.connectionStatus.endsWith(' · Controls unavailable'))
    this.status.textContent=status+(unavailable ? ' · Controls unavailable' : '')+
      (waiting ? (this.hadScore ? ' · Score withdrawn or stale' : ' · Waiting for score') : '')
    if (!this.connectionStatus.startsWith('Connected')) this.hadScore=false
  }


  feedback(message,status,origin) {
    if (status) {
      this.commandFeedback={message,status,selection:origin.selection,generation:origin.generation}
      this.localFeedback=''
    } else this.localFeedback=message
    this.renderFeedback()
  }

  renderFeedback() {
    const feedback=this.commandFeedback
    let command=''
    if (feedback) {
      const current=this.visibleBinding
      if (!current || feedback.selection!==current.selection || feedback.generation!==current.generation)
        feedback.previous=true
      if (!feedback.previous) command=feedback.message
      else if (['pending','submitted','uncertain'].includes(feedback.status))
        command='Previous arrangement · '+feedback.message
      else this.commandFeedback=null
    }
    const message=[command,this.localFeedback].filter(Boolean).join(' · ')
    this.commandStatus.textContent=message
    this.commandStatus.hidden=!message
  }

  updateFeedbackBinding(binding) {
    const previous=this.visibleBinding
    if (previous?.selection!==binding?.selection || previous?.generation!==binding?.generation)
      this.localFeedback=''
    this.visibleBinding=binding
    this.renderFeedback()
  }

  cancelDrag(message) {
    if ((this.pendingDrag || this.dragFlight) && message) this.feedback(message)
    this.dragVersion++
    if (this.dragFlight) this.reader.cancelVerification()
    clearTimeout(this.dragTimer)
    this.dragTimer = null
    this.pendingDrag = null
    this.drag = null
  }

  sameBinding(binding) {
    return this.reader.controlsAvailable && binding.selection===this.reader.selection &&
      binding.generation===this.reader.generation
  }

  async sendDiscrete(values) {
    this.cancelDrag()
    const version=this.dragVersion
    const binding={selection:this.reader.selection,generation:this.reader.generation}
    if (this.dragFlight) await this.dragFlight
    if (version!==this.dragVersion || !this.sameBinding(binding)) return false
    const sent=await this.reader.send(values)
    if (version===this.dragVersion && !sent)
      this.feedback(this.reader.busy ? 'Command slot busy. Try again.' : 'Command rejected. Check live connection and bounds.')
    return sent
  }

  queueDrag(event) {
    const binding = this.drag
    if (!binding || event.pointerId!==binding.pointerId) return
    if (!this.sameBinding(binding)) {
      this.cancelDrag('XY drag cancelled because the arrangement changed.')
      return
    }
    const rect = this.pad.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    this.pendingDrag = {
      binding, expires:performance.now()+dragMaxAge,
      values:[clamp(Math.round(127*(event.clientX-rect.left)/rect.width),0,127),
        clamp(Math.round(127*(rect.bottom-event.clientY)/rect.height),0,127)]
    }
    // A pending drag has a single timer. Subsequent motion updates the
    // pending coordinates, including the final pointerup coordinates.
    if (this.dragFlight && this.reader.sending && !this.reader.pending) {
      this.inFlightDrag.superseded=true
      this.reader.cancelVerification()
    }
    if (!this.dragTimer && !this.dragFlight) this.flushDrag()
  }

  async flushDrag() {
    clearTimeout(this.dragTimer)
    this.dragTimer = null
    if (this.dragFlight) return
    const pending = this.pendingDrag
    this.pendingDrag = null
    if (!pending) return
    const current = this.sameBinding(pending.binding)
    if (!current || performance.now()>=pending.expires) {
      this.cancelDrag()
      this.feedback(current ? 'XY command slot stayed busy. Try again.' : 'XY drag cancelled because the arrangement changed.')
      return
    }
    const version=this.dragVersion
    this.inFlightDrag=pending
    const flight=this.dragFlight=Promise.resolve(this.reader.send(pending.values,{deadline:pending.expires}))
    const sent=await flight
    if (this.dragFlight===flight) { this.dragFlight=null; this.inFlightDrag=null }
    if (version!==this.dragVersion) {
      // A new gesture may have queued its latest position while the cancelled
      // flight was still settling. Discrete actions leave no pending drag.
      if (this.pendingDrag && !this.dragFlight && !this.dragTimer)
        this.dragTimer=setTimeout(()=>this.flushDrag(),dragRetryMs)
      return
    }
    if (!sent) {
      if (pending.superseded && this.pendingDrag && this.sameBinding(pending.binding)) {
        this.feedback('Verifying latest XY position.')
      } else if (this.reader.busy && this.sameBinding(pending.binding)) {
        // Preserve the newest pointer position received during verification.
        if (!this.pendingDrag) this.pendingDrag=pending
        this.feedback('Command slot busy. Waiting to send latest XY position.')
      } else {
        this.cancelDrag()
        this.feedback('XY command rejected. Check live connection.')
        return
      }
    }
    if (this.pendingDrag) this.dragTimer=setTimeout(()=>this.flushDrag(),dragRetryMs)
  }

  sourceLine(source) {
    this.openedSource=source
    this.source.hidden=false
    this.verifySource()
  }

  verifySource() {
    const source=this.openedSource
    if (!source) return
    const current=this.arrangement.selectedSpan()?.source
    if (JSON.stringify(current)!==JSON.stringify(source) || !this.reader.ready) {
      this.arrangement.closeSource()
      return
    }
    const authorized=()=>{
      this.reader.ops.authorize(this.reader.selection)
      this.reader.checkFresh(this.reader.last,this.reader.deadline)
    }
    try { authorized() } catch { this.arrangement.closeSource(); return }
    let value
    try {
      value=this.getProvider()?.sourceLine(source)
      if (typeof value !== 'string') throw Error('Source unavailable')
    } catch {
      this.openedSource=null
      this.source.textContent='Source changed or unavailable.'
      this.arrangement.sourceButton.disabled=true
      return
    }
    // A lease loss is not evidence that the source itself changed.
    try { authorized() } catch { this.arrangement.closeSource(); return }
    this.source.textContent=source.file+' · '+source.line+'\n'+value
  }

  receive(frame,score,transport) {
    if (!frame) {
      this.updateFeedbackBinding(null)
      this.cancelDrag('XY drag cancelled because the arrangement disconnected.')
      this.arrangement.setScore(null)
      this.details.hidden = true
      this.content.replaceChildren()
      this.reader.detailRows=null
      this.detailSignature=null
      this.title.textContent=''
      this.arrangement.closeSource()
      this.signature = null
      this.element.classList.remove('ar-active')
      this.updateStatus()
      return
    }
    this.updateFeedbackBinding({selection:this.reader.selection,generation:frame[7]})
    const binding = this.pendingDrag?.binding || this.drag || this.inFlightDrag?.binding
    if (binding && !this.sameBinding(binding))
      this.cancelDrag('XY drag cancelled because the arrangement changed.')
    const signature = JSON.stringify(score)
    if (signature!==this.signature) {
      this.signature = signature
      this.arrangement.setScore(score)
      this.arrangement.closeSource()
    }
    this.hadScore=true
    this.updateStatus()
    this.element.classList.add('ar-active')
    this.arrangement.title.textContent = score.title + (score.revision ? ' · Written score '+score.revision : '') +
      (frame[11] ? ' · Loop '+frame[11][0]+'–'+(frame[11][0]+frame[11][1]) : '')
    this.arrangement.controlsAvailable=this.reader.controlsAvailable
    this.arrangement.update(transport.local,transport)
    this.details.hidden = false
    this.paintDetail(frame,transport)
    if (this.openedSource) this.verifySource()
  }

  buildDetail(frame) {
    const [,,,controls,,rows,anchors,,,descriptor] = frame
    this.content.replaceChildren()
    const grid = add(this.content,'div','ar-hit-grid')
    for (const label of ['Track','Cycle phase','Written → performed']) add(grid,'strong','ar-column',label)
    this.reader.detailRows = rows.map(([id],i)=>{
      add(grid,'span','ar-detail-name','d'+id+' '+descriptor[3][i])
      const hits = add(grid,'div','ar-hits')
      const cursor = add(hits,'span','ar-phase')
      const position = add(grid,'span','ar-position')
      return {hits,cursor,position}
    })
    const side = add(this.content,'div','ar-controls')
    this.reader.mode = add(side,'strong','ar-mode')
    this.pad = add(side,'button','ar-pad')
    this.pad.type = 'button'
    this.pad.setAttribute('aria-label','XY position')
    this.pad.onpointerdown = event=>{
      if (event.button!==0 || this.pad.disabled) return
      this.cancelDrag()
      this.drag = {pointerId:event.pointerId,selection:this.reader.selection,generation:this.reader.generation}
      this.pad.setPointerCapture(event.pointerId)
      this.queueDrag(event)
    }
    this.pad.onpointermove = event=>this.queueDrag(event)
    this.pad.onpointerup = event=>{
      if (this.drag?.pointerId!==event.pointerId) return
      this.queueDrag(event)
      this.drag = null
    }
    this.pad.onpointercancel = event=>{
      if (this.drag?.pointerId===event.pointerId) this.cancelDrag('XY drag cancelled.')
    }
    this.pad.onlostpointercapture = this.pad.onpointercancel
    this.pad.onkeydown = event=>{
      const delta = {ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,1],ArrowDown:[0,-1]}[event.key]
      if(!delta) return
      event.preventDefault()
      this.sendDiscrete(delta.map((v,i)=>clamp(this.cc[i]+v,0,127)))
    }
    for (const [label,x,y] of anchors) {
      const point = add(this.pad,'span','ar-anchor')
      point.style.left = pct(x/127)
      point.style.bottom = pct(y/127)
      point.title = label
    }
    this.dot = add(this.pad,'span','ar-dot')
    const select = this.anchorSelect = add(side,'select','input-select')
    select.setAttribute('aria-label','Select anchor')
    add(select,'option','','Choose anchor').value = ''
    anchors.forEach(([label],i)=>{add(select,'option','',label).value=String(i)})
    select.onchange=()=>{if(select.value!=='') this.sendDiscrete(anchors[Number(select.value)].slice(1))}
    this.resetButton=button(side,'Reset controls',()=>this.sendDiscrete([]))
    this.controlValues = add(side,'div','ar-control-values')
    this.seek = add(side,'input','input-number')
    this.seek.type = 'number'
    this.seek.step = '1'
    this.seek.setAttribute('aria-label','Seek to cycle')
    this.seekBounds = null
    this.detailSeek=button(side,'Seek',()=>{
      if (this.seek.value!=='' && this.seek.checkValidity()) this.sendDiscrete([Number(this.seek.value)])
      else {
        this.cancelDrag()
        this.feedback('Choose a cycle within the seek bounds.')
      }
    })
  }

  paintDetail(frame,transport) {
    const [,,cycle,controls,xy,rows,anchors,,,descriptor,,loop] = frame
    const signature=JSON.stringify([descriptor,anchors])
    if (signature!==this.detailSignature || !this.reader.detailRows) {
      this.detailSignature=signature
      this.buildDetail(frame)
    }
    this.reader.title=this.title
    const {local,min,max}=transport
    const context=loop ? 'Loop phase '+(local-loop[0]).toFixed(2)+' · Transport '+cycle.toFixed(2)
      : descriptor[2] ? 'Repeat '+(Math.floor(cycle/descriptor[1])+1) : 'Scheduled'
    this.title.textContent=descriptor[0]+' · '+context+' · '+local.toFixed(2)+' cycles · ○ Written   ● Performed'
    this.cc=controls
    const noScorePosition = rows.every(row=>row[4][0]===-1)
    const native = rows.some(row=>row[5]==='native')
    this.reader.mode.textContent=noScorePosition ? (native ? 'Native' : 'Stopped') : xy ? 'XY active' : loop ? 'Looping' : descriptor[2] ? 'Repeating' : 'Scheduled'
    const selected = anchors.findIndex(([,x,y])=>x===controls[0] && y===controls[1])
    // Scheduled feedback can coincide with an anchor. Keep the picker empty
    // until XY is active so that the same point can be chosen after reset.
    for (const control of [this.pad,this.anchorSelect,this.resetButton,this.seek,this.detailSeek])
      control.disabled=!this.arrangement.controlsAvailable
    this.anchorSelect.value = !noScorePosition && xy && selected>=0 ? String(selected) : ''
    this.dot.hidden = noScorePosition
    this.dot.style.left=pct(controls[0]/127)
    this.dot.style.bottom=pct(controls[1]/127)
    this.controlValues.textContent=descriptor[4].map((label,i)=>label+' '+controls[i]).join(' · ')
    if (!this.seekBounds || this.seekBounds.min!==min || this.seekBounds.max!==max) {
      this.seekBounds = {min,max}
      this.seek.min=min
      this.seek.max=max
      if (!this.seek.value || Number(this.seek.value)<min || Number(this.seek.value)>max) this.seek.value=min
    }
    rows.forEach((row,i)=>{
      const [, ,written,played,[scheduled,effective,held],status]=row
      const {hits,cursor,position}=this.reader.detailRows[i]
      const key=JSON.stringify([written,played])
      if(hits.dataset.steps!==key) {
        hits.dataset.steps=key
        hits.replaceChildren(cursor)
        for(const [name,steps] of [['written',written],['played',played]]) {
          for (const at of steps) add(hits,'span',name).style.left=pct(at)
        }
        hits.title='Written '+written.join(', ')+' · Performed '+played.join(', ')
      }
      cursor.style.left=pct(cycle-Math.floor(cycle))
      const label=n=>n<0?'Stopped':anchors[n][0]
      const protectedPosition = held && scheduled>=0
      position.classList.toggle('protected',protectedPosition)
      position.textContent=status==='off'?'Off':status==='native'?'Native':
        (status==='override'?'Edit set · ':'')+label(scheduled)+(scheduled!==effective?' → '+label(effective):'')+(protectedPosition?' · held':'')
    })
  }
}

module.exports = Panel
