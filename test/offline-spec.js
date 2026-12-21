'use strict'
const assert = require('assert').strict
const fs = require('fs')
const path = require('path')
const delay = ms => new Promise(resolve => require('timers').setTimeout(resolve, ms))

describe('Groove offline package', () => it('activates unpacked artifact without sibling packages', () => {
  jasmine.useRealClock()
  let done = false
  let failure
  async function check() {
    assert(fs.existsSync(path.join(process.env.HOME, '.groove-disposable')))
    const root = process.env.GROOVE_PACKAGE
    const pkg = atom.packages.loadPackage(root)
    assert.equal(pkg.name, 'pulsar-tidal-groove')
    assert.equal(fs.realpathSync(pkg.path), fs.realpathSync(root))
    for (const name of ['tidalcycles', 'tidal-timeline', 'pulsar-tidal-clock']) {
      assert(!atom.packages.getLoadedPackage(name))
      assert(!fs.existsSync(path.join(process.env.ATOM_HOME, 'packages', name)))
    }
    await atom.packages.activatePackage(pkg.name)
    const main = pkg.mainModule
    const workspace = atom.views.getView(atom.workspace)
    document.body.appendChild(workspace)
    assert.equal(main.panel.isVisible(), false)
    const dispatch = name => atom.commands.dispatch(workspace, 'pulsar-tidal-groove:' + name)
    const grooveMenu = () => atom.menu.template.find(item => item.label === 'Packages')
      ?.submenu.find(item => item.label === 'Tidal Groove')
    const items = grooveMenu().submenu.filter(item => item.command)
    const commands = atom.commands.findCommands({target: workspace})
      .map(command => command.name).filter(name => name.startsWith('pulsar-tidal-groove:'))
    assert.deepEqual(items.map(item => item.command).sort(), commands.sort())
    assert(atom.commands.dispatch(workspace, items.find(item => item.label === 'Show Panel').command))
    assert(main.panel.isVisible())
    assert(main.panel.getItem().querySelector('[role="status"]').textContent.includes('Offline'))
    assert(dispatch('diagnostics'))
    assert(atom.notifications.getNotifications().some(n => n.getMessage() === 'Groove'))
    assert(dispatch('hide'))
    assert.equal(main.panel.isVisible(), false)
    assert(dispatch('toggle'))
    assert(main.panel.isVisible())
    assert.equal(main.serialize().visible, true)
    await delay(50)
    await atom.packages.deactivatePackage(pkg.name)
    assert(!grooveMenu())
    assert.equal(main.panel, null)
    assert.equal(main.commands, null)
    assert(!workspace.querySelector('[aria-label="Groove"]'))
    console.log('PASS unpacked Groove package offline activation, commands, diagnostics and teardown')
  }
  check().catch(e => { failure = e }).finally(() => { done = true })
  waitsFor(() => done, 'offline Groove activation', 15000)
  runs(() => { if (failure) throw failure; expect(done).toBe(true) })
}))
