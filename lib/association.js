'use strict'
const launch = require('./launch')

const key = Symbol.for('pulsar-tidal-groove.associations.v1')
const records = globalThis[key] || (globalThis[key] = new WeakMap())

class Association {
  constructor(report, ops=launch) {
    this.report=report
    this.ops=ops
    this.controller=null
    this.request=0
  }

  configure(enabled) {
    clearInterval(this.autoTimer)
    this.autoTimer=null
    this.autoChild=null
    this.autoAttempts=0
    this.autoSuppressed=null
    if (enabled===true) {
      this.autoTimer=setInterval(()=>this.autoTick(),500)
      this.autoTick()
    }
  }

  autoTick() {
    if (this.disposed) return
    const child=this.ops.current()?.child
    if (child!==this.autoChild) {
      this.autoChild=child
      this.autoAttempts=0
    }
    if (!child || this.autoSuppressed===child || this.controller || this.connecting || this.autoAttempts>=30) return
    this.autoAttempts++
    this.connect()
  }

  async connect() {
    if (this.disposed || this.controller || this.connecting) return
    const request=++this.request
    this.connecting=true
    await this.pending
    if (this.disposed || request!==this.request) return
    const target=this.ops.current()
    if (!target) {
      this.connecting=false
      this.report('Offline · No compatible interpreter')
      return
    }
    const previous=records.get(target.child)
    if (previous?.controller.signal.aborted && previous.done) {
      // A prior activation may still be releasing an already-aborted lease.
      // Join only that reservation, never acquire over a live owner.
      this.report('Connecting · Waiting for previous Groove release')
      let timer
      try {
        await Promise.race([previous.done,new Promise(resolve=>{timer=setTimeout(resolve,2000)})])
      } catch {} finally { clearTimeout(timer) }
      if (this.disposed || request!==this.request) return
      if (this.ops.current()?.child!==target.child) {
        this.connecting=false
        this.report('Offline · Tidal session changed')
        return
      }
    }
    this.connecting=false
    if (records.has(target.child)) { this.report('Busy · Groove connection reserved'); return }
    const controller=this.controller=new AbortController()
    const record={controller}
    records.set(target.child,record)
    const active=()=>this.controller===controller && !controller.signal.aborted
    const monitor=async()=>{
      try {
        this.report('Connecting · Verifying publisher')
        record.binding=await this.ops.attach(target,controller.signal)
        if (!active()) return
        this.binding=record.binding
        let reportedControls=record.binding.controls
        const reportConnected=()=>this.report(`Connected · GHCi ${record.binding.pid}${record.binding.controls ? "" : " · Controls unavailable"}`)
        reportConnected()
        while (active()) {
          await new Promise(resolve=>{ record.timer=setTimeout(resolve,250); record.resume=resolve })
          if (!active()) break
          await this.ops.renew(record.binding,controller.signal)
          if (active() && record.binding.controls!==reportedControls) {
            reportedControls=record.binding.controls
            reportConnected()
          }
        }
      } catch (error) {
        if (active()) {
          this.binding=null
          // The failure is visible immediately. A subsequent Connect may join
          // this monitor's pending release instead of being silently ignored.
          controller.abort()
          this.controller=null
          const reason=error.code==='ENOENT' ? 'No publisher' : error.code==='EEXIST' ? 'Publisher busy' :
            /expired|stale/i.test(error.message) ? 'Publisher stale' : /replaced|ambiguous|conflict/i.test(error.message) ? 'Publisher conflict' :
            'Publisher unverified or lease lost'
          this.report(`Offline · ${reason}`)
        }
      } finally {
        if (record.binding) {
          this.ops.release(record.binding)
          await this.ops.waitReleased(record.binding)
        }
        if (records.get(target.child)===record) records.delete(target.child)
        if (active()) this.controller=null
      }
    }
    this.record=record
    this.pending=record.done=monitor()
  }

  disconnect() {
    this.autoSuppressed=this.ops.current()?.child
    this.request++
    this.connecting=false
    this.controller?.abort()
    this.controller=null
    if (this.binding) this.ops.release(this.binding)
    this.binding=null
    clearTimeout(this.record?.timer)
    this.record?.resume?.()
    this.report('Offline · No publisher connected')
  }

  dispose() {
    this.disposed=true
    clearInterval(this.autoTimer)
    this.autoTimer=null
    this.disconnect()
  }
}

module.exports=Association
