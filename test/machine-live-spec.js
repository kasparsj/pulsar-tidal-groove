'use strict'
const assert = require('assert').strict
const path = require('path')
const fs = require('fs')
const dgram = require('dgram')
const {spec,delay} = require('./panel')

spec('Machine in the installed TidalCycles package', async workspace => {
  const parent = process.env.TIDAL_WORKSPACE_ROOT
  const scoreDir = path.join(parent,'homo_deus/audio/TidalCycles/chaoslab14/grooves')
  const scoreFile = path.join(scoreDir,'03-machine.tidal')
  const performanceFile = path.join(scoreDir,'performance.tidal')
  const sourceBytes = fs.readFileSync(scoreFile)
  const performanceBytes = fs.readFileSync(performanceFile)
  const capture = dgram.createSocket('udp4')
  await new Promise(resolve => capture.bind(0,'127.0.0.1',resolve))
  process.env.TIDAL_BOOT_CAPTURE_PORT = String(capture.address().port)
  let packets=0
  capture.on('message',()=>packets++)
  let child, groove
  try {
    atom.config.set('tidalcycles.ghciPath',process.env.GROOVE_GHCI)
    atom.config.set('tidalcycles.ghciWorkingDirectory',path.join(parent,'tidal-groove'))
    atom.config.set('tidalcycles.bootTidalPath',path.join(parent,'TidalCycles/BootTidal.hs'))
    atom.config.set('tidalcycles.superDirt.autostart',false)
    atom.config.set('tidalcycles.oscEval.enable',false)
    atom.config.set('tidalcycles.eventHighlighting.enable',false)
    atom.config.set('tidalcycles.autocomplete',false)
    const tidalPackage = path.join(process.env.PULSAR_HOME,'packages','tidalcycles')
    const pkg = atom.packages.loadPackage(tidalPackage)
    console.log('Loaded TidalCycles package')
    const editor = await atom.workspace.open(scoreFile)
    console.log('Opened Machine score')
    await atom.packages.activatePackage(pkg.name)
    console.log('Activated TidalCycles package')
    assert.equal(editor.getGrammar().scopeName,'source.tidalcycles')
    if (!pkg.mainModule.repl.ghci) atom.commands.dispatch(workspace,'tidalcycles:boot')
    child=pkg.mainModule.repl.ghci.process
    assert(child)
    let out='',err=''
    child.stdout.on('data',d=>out+=d)
    child.stderr.on('data',d=>err+=d)
    const send = line => child.stdin.write(line+'\n')
    async function waitFor(fn,timeout=15000) {
      const end=Date.now()+timeout
      while (!fn()) {
        if (Date.now()>end || child.exitCode!==null) throw Error(out.slice(-2500)+'\n'+err.slice(-2500))
        await delay(50)
      }
    }
    await waitFor(()=>out.includes('tidal>'),25000)
    send('import qualified Control.Concurrent as CC')
    send('import qualified Data.Map.Strict as M')
    send('m <- CC.readMVar (sPMapMV tidal)')
    send('putStrLn ("BOOT_TRACKS:" ++ show (M.keys m))')
    await waitFor(()=>out.includes('BOOT_TRACKS:[]'))
    // Native stream exists before any composition. This native silence at
    // d16 must survive passive candidate loading.
    send('d16 silence')
    send('m <- CC.readMVar (sPMapMV tidal)')
    send('putStrLn ("NATIVE_BEFORE_OPEN:" ++ show (M.keys m))')
    await waitFor(()=>out.includes('NATIVE_BEFORE_OPEN:["16"]'))
    const evalRow=(target,row)=>{
      assert(row>=0,'Missing artist paragraph')
      atom.workspace.paneForItem(target).activateItem(target)
      target.setCursorBufferPosition([row,0])
      atom.commands.dispatch(atom.views.getView(target),'tidalcycles:eval-multi-line')
    }
    const performance = await atom.workspace.open(performanceFile)
    assert.equal(performance.getGrammar().scopeName,'source.tidalcycles')
    const performanceRows=performance.getText().split('\n')
    // Real Cmd–Enter path, evaluating the authored load paragraph, not a
    // private test loader: the installed editor package must handle :cmd.
    evalRow(performance,performanceRows.findIndex(line=>line.startsWith(':cmd openScore ')))
    send('m <- CC.readMVar (sPMapMV tidal)')
    send('putStrLn ("OPEN_TRACKS:" ++ show (M.keys m))')
    await waitFor(()=>out.includes('OPEN_TRACKS:["16"]'))
    assert(!/error:|Exception/.test(err),err)
    evalRow(performance,performanceRows.findIndex(line=>line==='setcps (128/60/4)'))
    groove=require('../lib/main')
    groove.activate()
    groove.registerArrangement(require(path.join(parent,'homo_deus/audio/TidalCycles/chaoslab14/tools/arrangement.js')))
    groove.panel.show()
    await groove.association.connect()
    await waitFor(()=>groove.association.binding)
    const rows=editor.getText().split('\n')
    const instrumentRow=rows.findIndex(line=>line.trim()==='instrument 2')
    const sectionRow=rows.findIndex(line=>line.trim()==='section "Call"')
    assert.equal(rows[instrumentRow-1],'inMovement machineMovement $')
    assert.equal(rows[sectionRow-1],'inMovement machineMovement $')
    evalRow(editor,instrumentRow)
    send('putStrLn "instrument-paragraph-complete"')
    await waitFor(()=>out.includes('instrument-paragraph-complete'))
    await waitFor(()=>groove.ui.arrangement.score?.title==='Machine')
    assert.equal(groove.ui.arrangement.score.lanes[1].label,'Hats')
    assert(!/error:|Exception/.test(err),err)
    const live = await atom.workspace.open()
    live.setGrammar(editor.getGrammar())
    live.setText('d2 $ s "hh*4"\n\nd2 silence\n')
    const liveView=atom.views.getView(live)
    live.setCursorBufferPosition([0,0])
    atom.commands.dispatch(liveView,'tidalcycles:eval-multi-line')
    send('m <- CC.readMVar (sPMapMV tidal)')
    send('putStrLn ("TAKEOVER:" ++ show (length (P.onsetsG M.empty 33 (psPattern (m M.! "2")))))')
    await waitFor(()=>out.includes('TAKEOVER:4'))
    await waitFor(()=>groove.ui.arrangement.score?.lanes[1].label==='Native · Hats')
    assert.equal(groove.ui.reader.detailRows[1].position.textContent,'Native')
    assert.equal(groove.ui.reader.mode.textContent,'Native')
    assert(groove.ui.dot.hidden)
    live.setCursorBufferPosition([2,0])
    atom.commands.dispatch(liveView,'tidalcycles:eval-multi-line')
    send('putStrLn "native-paragraph-complete"')
    await waitFor(()=>out.includes('native-paragraph-complete'))
    atom.workspace.paneForItem(editor).activateItem(editor)
    const hatsRow=rows.findIndex((line,index)=>index>sectionRow && line.includes('Hats      "hh*8"'))
    assert(hatsRow>0)
    editor.setTextInBufferRange([[hatsRow,0],[hatsRow,rows[hatsRow].length]],rows[hatsRow].replace('"hh*8"','"hh*5"'))
    evalRow(editor,hatsRow)
    send('putStrLn "section-paragraph-complete"')
    await waitFor(()=>out.includes('section-paragraph-complete'))
    assert(!/error:|Exception|Untracked stream/.test(err),err)
    send('m <- CC.readMVar (sPMapMV tidal)')
    send('putStrLn ("HITS:" ++ show (P.onsetsG M.empty 33 (psPattern (m M.! "2"))))')
    await waitFor(()=>out.includes('HITS:[]'))
    evalRow(editor,instrumentRow)
    send('m <- CC.readMVar (sPMapMV tidal)')
    send('putStrLn ("REJOIN:" ++ show (length (P.onsetsG M.empty 33 (psPattern (m M.! "2")))))')
    await waitFor(()=>out.includes('REJOIN:5'))
    await waitFor(()=>groove.ui.arrangement.score?.lanes[1].label==='Hats')
    assert.equal(groove.ui.reader.mode.textContent,'Repeating')
    assert(!groove.ui.dot.hidden)
    assert(!/error:|Exception|Untracked stream/.test(err),err)
    const parentRow=performanceRows.findIndex(line=>line==='section "Emergence" (at 0 emergence)')
    evalRow(performance,parentRow)
    send('putStrLn "parent-paragraph-complete"')
    await waitFor(()=>out.includes('parent-paragraph-complete'))
    send('m <- CC.readMVar (sPMapMV tidal)')
    send('putStrLn ("PARENT_TRACKS:" ++ show (M.size m==11 && M.member "16" m))')
    await waitFor(()=>out.includes('PARENT_TRACKS:True'))
    try {
      await waitFor(()=>groove.ui.arrangement.score?.title==='Journey')
    } catch (error) {
      console.error('Groove reader:',groove.ui.reader.lastError,groove.diagnostics())
      try {
        const {root,token}=groove.association.binding
        const raw=fs.readFileSync(path.join(root,'arrangement.json'),'utf8')
        const frame=JSON.parse(raw)
        console.error('Publisher descriptor and windows:',JSON.stringify([frame[2],frame[7],frame[9],frame[5].map(row=>[row[0],row[1],row[4],row[5]])]))
        require('../lib/arrangement-reader').decode(raw,token,Date.now(),groove.arrangementProvider)
      } catch (frameError) {
        console.error('Direct publisher read/decode:',frameError.stack)
      }
      throw error
    }
    const journey=groove.ui.arrangement.score
    assert.equal(journey.length,512)
    assert.deepEqual(journey.lanes.map(l=>l.spans.find(span=>span.band==='Machine').start),[318,322,313,326,328,315,331,336,340,344])
    assert.deepEqual(journey.lanes.map(l=>l.spans.at(-1).end),[480,480,480,480,480,480,480,512,480,480])
    assert.equal(journey.lanes[7].spans.find(span=>span.band==='Dissolution').start,468)
    send('seekCycle 352')
    send('m <- CC.readMVar (sPMapMV tidal)')
    send('putStrLn ("JOURNEY_EDIT:" ++ show (length (P.onsetsG M.empty 353 (psPattern (m M.! "2")))) ++ ":" ++ show (M.member "16" m))')
    await waitFor(()=>out.includes('JOURNEY_EDIT:5:True'))
    await waitFor(()=>groove.ui.reader.mode.textContent==='Scheduled')
    assert(!/error:|Exception|Untracked stream/.test(err),err)
    await waitFor(()=>packets>0)
    // In-memory editor changes must not save the worktree score.
    assert.deepEqual(fs.readFileSync(scoreFile),sourceBytes)
    assert.deepEqual(fs.readFileSync(performanceFile),performanceBytes)
    console.log('PASS actual Pulsar paragraph evaluation: passive :cmd load, lexical section/instrument, native silence/rejoin, bare parent schedule, loopback OSC observed')
  } finally {
    if(groove) {
      const association=groove.association
      groove.deactivate()
      await association.pending
    }
    if(child) {
      child.stdin.end()
      await delay(300)
      if(child.exitCode===null) child.kill()
    }
    await new Promise(resolve=>capture.close(resolve))
  }
})
