'use strict'
const assert = require('assert').strict
const path = require('path')
const dgram = require('dgram')
const {spec,delay} = require('./panel')

spec('Machine in the installed TidalCycles package', async workspace => {
  const parent = process.env.TIDAL_WORKSPACE_ROOT
  const scoreFile = path.join(parent,'homo_deus/audio/TidalCycles/chaoslab14/grooves/03-machine.tidal')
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
    groove=require('../lib/main')
    groove.activate()
    groove.registerArrangement(require(path.join(parent,'homo_deus/audio/TidalCycles/chaoslab14/tools/arrangement.js')))
    groove.panel.show()
    await groove.association.connect()
    await waitFor(()=>groove.association.binding)
    const view=atom.views.getView(editor)
    const evalRow=row=>{
      editor.setCursorBufferPosition([row,0])
      atom.commands.dispatch(view,'tidalcycles:eval-multi-line')
    }
    const rows=editor.getText().split('\n')
    evalRow(rows.findIndex(line=>line==='instrument 2'))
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
    const hatsRow=rows.findIndex((line,index)=>index>rows.findIndex(line=>line.startsWith('section "Call"')) && line.includes('Hats      "hh*8"'))
    assert(hatsRow>0)
    editor.setTextInBufferRange([[hatsRow,0],[hatsRow,rows[hatsRow].length]],rows[hatsRow].replace('"hh*8"','"hh*5"'))
    evalRow(rows.findIndex(line=>line.startsWith('section "Call"')))
    send('putStrLn "section-paragraph-complete"')
    await waitFor(()=>out.includes('section-paragraph-complete'))
    assert(!/error:|Exception|Untracked stream/.test(err),err)
    send('m <- CC.readMVar (sPMapMV tidal)')
    send('putStrLn ("HITS:" ++ show (P.onsetsG M.empty 33 (psPattern (m M.! "2"))))')
    await waitFor(()=>out.includes('HITS:[]'))
    evalRow(rows.findIndex(line=>line==='instrument 2'))
    send('m <- CC.readMVar (sPMapMV tidal)')
    send('putStrLn ("REJOIN:" ++ show (length (P.onsetsG M.empty 33 (psPattern (m M.! "2")))))')
    await waitFor(()=>out.includes('REJOIN:5'))
    await waitFor(()=>groove.ui.arrangement.score?.lanes[1].label==='Hats')
    assert.equal(groove.ui.reader.mode.textContent,'Repeating')
    assert(!groove.ui.dot.hidden)
    assert(!/error:|Exception|Untracked stream/.test(err),err)
    await waitFor(()=>packets>0)
    console.log('PASS actual Pulsar paragraph evaluation: native silence persists, instrument rejoins, loopback OSC observed')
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
