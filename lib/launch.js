'use strict'
const fs = require('fs')
const path = require('path')
const os = require('os')
const {randomBytes} = require('crypto')
const {setTimeout:delay} = require('timers/promises')
const {performance} = require('perf_hooks')
const {TextDecoder} = require('util')
const {promisify} = require('util')
const exec = promisify(require('child_process').execFile)

function current() {
  const pkg = atom.packages.getActivePackage('tidalcycles')
  if (pkg?.metadata.version !== '4.3.0' ||
      atom.config.get('tidalcycles.interpreter') !== 'default') return
  const ghci = pkg.mainModule?.repl?.ghci
  const child = ghci?.process
  if (child?.stdin?.writable &&
      Number.isSafeInteger(child.pid) && child.pid > 1 &&
      child.exitCode === null && child.signalCode === null && !child.killed)
    return {ghci,child,exe:pkg.mainModule?.ghc?.interactivePath}
}

function stillCurrent({ghci,child,assertReserved}) {
  assertReserved?.()
  const now = current()
  if (now?.ghci !== ghci || now.child !== child) throw Error('Tidal session changed')
}

async function processRows(pids) {
  const options={encoding:'utf8',timeout:1000,env:{...process.env,LC_ALL:'C'}}
  const [detail,exes]=await Promise.all([
    exec('/bin/ps',['-ww','-p',pids.join(','),'-o','pid=,ppid=,lstart=,command='],options),
    exec('/bin/ps',['-ww','-p',pids.join(','),'-o','pid=,comm='],options)
  ])
  const executables=new Map()
  for (const line of exes.stdout.trim().split('\n')) {
    const m=line.trim().match(/^(\d+)\s+(.+)$/)
    if (!m || executables.has(Number(m[1]))) throw Error('Unverified interpreter executable')
    executables.set(Number(m[1]),m[2])
  }
  const rows=new Map()
  for (const line of detail.stdout.trim().split('\n')) {
    const m=line.trim().match(/^(\d+)\s+(\d+)\s+([A-Za-z]{3}\s+[A-Za-z]{3}\s+\d+\s+\d\d:\d\d:\d\d\s+\d{4})\s+(.+)$/)
    if (!m || rows.has(Number(m[1])) || !executables.has(Number(m[1]))) throw Error('Unverified interpreter process')
    rows.set(Number(m[1]),{parent:Number(m[2]),started:m[3],executable:executables.get(Number(m[1])),command:m[4]})
  }
  if (rows.size!==pids.length || pids.some(pid=>!rows.has(pid))) throw Error('Interpreter process disappeared')
  return rows
}

function interactive(row) {
  const words=row.command.split(/\s+/)
  return path.isAbsolute(words[0]) && path.basename(words[0])==='ghc-9.6.7' &&
    row.executable===words[0] && words.slice(1).includes('--interactive')
}

async function carrier(target) {
  stillCurrent(target)
  const pid=target.child.pid
  const row=(await processRows([pid])).get(pid)
  stillCurrent(target)
  if (row.parent!==process.pid) throw Error('Unverified renderer GHCi child')
  if (!interactive(row)) {
    const configured=target.exe?.replaceAll('"','')
    if (!configured || !path.isAbsolute(configured) || path.basename(configured)!=='ghci' ||
        row.command!==configured || row.executable!==configured) throw Error('Unverified GHCi supervisor')
  }
  return row
}

async function verifyProcess(target,pid,expectedCarrier,expectedInterpreter) {
  stillCurrent(target)
  const carrierPid=target.child.pid
  const rows=await processRows(pid===carrierPid?[pid]:[carrierPid,pid])
  const outer=rows.get(carrierPid),inner=rows.get(pid)
  if (outer.parent!==process.pid ||
      JSON.stringify(outer)!==JSON.stringify(expectedCarrier) ||
      !interactive(inner) ||
      (pid!==carrierPid && inner.parent!==carrierPid) ||
      (pid===carrierPid && !interactive(outer)) ||
      (pid!==carrierPid && interactive(outer)) ||
      (expectedInterpreter && JSON.stringify(inner)!==JSON.stringify(expectedInterpreter)))
    throw Error('Unverified or replaced GHCi process (requires GHC 9.6.7)')
  stillCurrent(target)
  return inner
}

function privateRoot(root) {
  const s = fs.lstatSync(root)
  if (!s.isDirectory() || s.uid !== process.getuid() || (s.mode & 0o7777) !== 0o700 ||
      fs.realpathSync.native(root) !== root) throw Error('Unsafe Groove directory')
  return s
}

const supportedPairs = new Set([
  'tdl-1.10.1-77a62669 tdl-cr-1.10.1-51f917de',
  'tdl-1.10.3-8cd927fe tdl-cr-1.10.2-ae81ecd8'
])
const noncePattern = /^[a-f0-9]{32}$/
const same = (a,b) => a.dev===b.dev && a.ino===b.ino

async function immediateInterpreters(pid) {
  const {stdout}=await exec('/bin/ps',['-axww','-o','pid=,ppid=,ucomm=,command='],{encoding:'utf8',timeout:1000,env:{...process.env,LC_ALL:'C'}})
  return stdout.split('\n').map(line=>line.trim().match(/^(\d+)\s+(\d+)\s+(\S+)\s+(.+)$/))
    .filter(row=>row && Number(row[2])===pid && /^ghc(?:-\d+(?:\.\d+)*)?$/.test(row[3]) && row[4].split(/\s+/).includes('--interactive'))
    .map(row=>Number(row[1]))
}

async function resolveInterpreter(target) {
  const carrierRow=await carrier(target)
  const carrierPid=target.child.pid
  let pid=carrierPid
  if (!interactive(carrierRow)) {
    const children=await immediateInterpreters(carrierPid)
    if (children.length!==1) throw Error('Ambiguous GHCi supervisor')
    pid=children[0]
  }
  const interpreterRow=await verifyProcess(target,pid,carrierRow)
  return {...target,pid,carrierRow,interpreterRow}
}

async function verifyIdentity(binding) {
  await verifyProcess(binding,binding.pid,binding.carrierRow,binding.interpreterRow)
  if (binding.pid!==binding.child.pid) {
    const children=await immediateInterpreters(binding.child.pid)
    if (children.length!==1 || children[0]!==binding.pid) throw Error('Ambiguous GHCi supervisor')
    stillCurrent(binding)
  }
  const dirs=[binding.parent,binding.entry,binding.root]
  for (let i=0;i<dirs.length;i++) if (!same(privateRoot(dirs[i]),binding.stats[i])) throw Error('Groove directory replaced')
  verifyBoot(binding)
}

function readPrivateSlot(root,name,maxBytes) {
  const {O_RDONLY,O_NOFOLLOW,O_NONBLOCK}=fs.constants
  for (let attempt=0;attempt<3;attempt++) {
    const fd=fs.openSync(path.join(root,name),O_RDONLY|O_NOFOLLOW|O_NONBLOCK)
    try {
      const stat=fs.fstatSync(fd,{bigint:true})
      if (!stat.isFile() || stat.uid!==BigInt(process.getuid()) || (stat.mode&0o7777n)!==0o600n ||
          stat.size<=0n || stat.size>BigInt(maxBytes)) throw Error('Unsafe Groove handshake')
      // Atomic replacement unlinks the old inode while its descriptor remains
      // open. Never consume a zero-link inode, but retry the exact slot.
      if (stat.nlink===0n) continue
      if (stat.nlink!==1n) throw Error('Unsafe Groove handshake')
      const data=Buffer.alloc(Number(stat.size)+1)
      const n=fs.readSync(fd,data,0,data.length,0)
      const after=fs.fstatSync(fd,{bigint:true})
      if (after.nlink===0n) continue
      if (after.nlink!==1n || after.dev!==stat.dev || after.ino!==stat.ino ||
          after.size!==stat.size || after.uid!==stat.uid || after.mode!==stat.mode || after.mtimeNs!==stat.mtimeNs || n!==Number(stat.size)) throw Error('Groove handshake changed')
      return {value:new TextDecoder('utf-8',{fatal:true}).decode(data.subarray(0,n)),stat}
    } finally { fs.closeSync(fd) }
  }
  throw Error('Groove slot repeatedly replaced')
}

function readSlot(root,name,maxBytes) {
  return readPrivateSlot(root,name,maxBytes).value
}

function verifyBoot(binding) {
  const marker=path.join(binding.entry,'boot')
  if (!same(fs.lstatSync(marker),binding.marker) || readSlot(binding.entry,'boot',256)!==binding.bootReport ||
      !same(fs.lstatSync(marker),binding.marker)) throw Error('Groove boot replaced')
}

function atomicWrite(binding,name,value,exclusive=false) {
  verifyDirectories(binding)
  if (!same(fs.lstatSync(path.join(binding.entry,'boot')),binding.marker)) throw Error('Groove boot replaced')
  // A new exclusive slot is linked only after its content is complete.
  const tmp=path.join(binding.root,'client-'+randomBytes(16).toString('hex'))
  const target=path.join(binding.root,name)
  fs.writeFileSync(tmp,value,{flag:'wx',mode:0o600})
  try {
    verifyDirectories(binding)
    if (!same(fs.lstatSync(path.join(binding.entry,'boot')),binding.marker)) throw Error('Groove boot replaced')
    if (exclusive) {
      fs.linkSync(tmp,target)
    } else {
      fs.renameSync(tmp,target)
    }
  } finally {
    try { verifyDirectories(binding); fs.unlinkSync(tmp) } catch (error) { if (error.code!=='ENOENT') throw error }
  }
}

function verifyDirectories(binding) {
  for (const [i,dir] of [binding.parent,binding.entry,binding.root].entries()) {
    if (!same(privateRoot(dir),binding.stats[i])) throw Error('Groove directory replaced')
  }
}

function readGrant(binding) {
  const text=readSlot(binding.root,'selection',256)
  const [boot,challenge,token,counter,controls,capabilityEpoch,...extra]=text.split(' ')
  if (extra.length || boot!==binding.boot || challenge!==binding.challenge ||
      !new RegExp(`^p-${binding.pid}-[a-f0-9]{32}$`).test(token) || !/^(0|[1-9]\d*)$/.test(counter) ||
      !['controls','observe'].includes(controls) || !/^(0|[1-9]\d{0,30})$/.test(capabilityEpoch) ||
      !Number.isSafeInteger(Number(counter))) throw Error('Wrong Groove lease grant')
  return {token,counter:Number(counter),controls:controls==='controls',capabilityEpoch}
}

async function attach(target,signal) {
  const binding=await resolveInterpreter(target)
  const parent=path.join(fs.realpathSync.native(os.homedir()),'.pulsar-tidal-groove')
  const entry=path.join(parent,String(binding.pid))
  const parentStat=privateRoot(parent)
  const entryStat=privateRoot(entry)
  const marker=fs.lstatSync(path.join(entry,'boot'))
  const bootReport=readSlot(entry,'boot',256)
  const [boot,tidal,core,protocol,...extra]=bootReport.split(' ')
  if (extra.length || !noncePattern.test(boot) || !supportedPairs.has(`${tidal} ${core}`) ||
      protocol!=='link-v1') throw Error('Unverified Groove publisher packages')
  const root=path.join(entry,boot)
  Object.assign(binding,{parent,entry,root,stats:[parentStat,entryStat,privateRoot(root)],marker,bootReport,boot,
    challenge:randomBytes(16).toString('hex'),counter:0})
  await verifyIdentity(binding)
  if (signal.aborted) throw Error('Groove connection cancelled')
  const claimAt=performance.now()
  atomicWrite(binding,'claim',binding.challenge,true)
  const limit=claimAt+800
  try {
    while (performance.now()<limit) {
      await verifyIdentity(binding)
      if (signal.aborted || performance.now()>=limit) throw Error('Groove connection cancelled or expired')
      let grant
      try { grant=readGrant(binding) } catch (error) { if (error.code!=='ENOENT') throw error }
      if (grant) {
        if (grant.counter!==0) throw Error('Unexpected initial challenge response')
        Object.assign(binding,grant,{ackAt:claimAt,ackedCounter:0,sentAt:new Map()})
        return binding
      }
      await delay(50)
    }
    throw Error('Groove publisher did not grant a lease')
  } catch (error) {
    try {
      const grant=readGrant(binding)
      Object.assign(binding,grant)
      release(binding)
    } catch {}
    await waitReleased(binding)
    throw error
  }
}

async function renew(binding,signal) {
  await verifyIdentity(binding)
  if (signal.aborted || performance.now()-binding.ackAt>=1000) throw Error('Groove lease expired')
  acceptGrant(binding,readGrant(binding))
  binding.counter++
  binding.sentAt.set(binding.counter,performance.now())
  atomicWrite(binding,'heartbeat-'+binding.challenge,String(binding.counter))
}

async function waitReleased(binding) {
  const deadline=performance.now()+1200
  while (performance.now()<deadline) {
    try {
      verifyDirectories(binding)
      if (readSlot(binding.root,'claim',64)!==binding.challenge) return
    } catch { return }
    await delay(50)
  }
}

function release(binding) {
  try {
    verifyDirectories(binding)
    const grant=readGrant(binding)
    if (grant.token===binding.token) atomicWrite(binding,'release-'+binding.challenge,binding.token)
  } catch {}
}

function acceptGrant(binding,grant) {
  if (grant.token!==binding.token) throw Error('Groove lease changed')
  if (grant.counter>binding.counter || grant.counter<binding.ackedCounter) throw Error('Unexpected Groove renewal')
  if (BigInt(grant.capabilityEpoch)<BigInt(binding.capabilityEpoch) ||
      grant.capabilityEpoch===binding.capabilityEpoch && grant.controls!==binding.controls)
    throw Error('Groove capability regressed or inconsistent')
  if (grant.counter>binding.ackedCounter) {
    const sentAt=binding.sentAt.get(grant.counter)
    if (sentAt===undefined || performance.now()-sentAt>=1000) throw Error('Stale Groove renewal')
    binding.ackAt=sentAt
    binding.ackedCounter=grant.counter
    for (const sequence of binding.sentAt.keys()) if (sequence<=grant.counter) binding.sentAt.delete(sequence)
  }
  binding.capabilityEpoch=grant.capabilityEpoch
  binding.controls=grant.controls
}

function verifyLease(binding) {
  verifyDirectories(binding)
  verifyBoot(binding)
  if (performance.now()-binding.ackAt>=1000) throw Error('Groove lease expired')
  acceptGrant(binding,readGrant(binding))
}

function authorize(binding) {
  stillCurrent(binding)
  verifyLease(binding)
}

module.exports={current,attach,renew,release,verifyIdentity,readGrant,waitReleased,authorize,verifyDirectories,verifyLease,readPrivateSlot}
