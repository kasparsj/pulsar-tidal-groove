'use strict'
const Association = require('./association')
const Panel = require('./arrangement-panel')

const autoConnectKey='pulsar-tidal-groove.autoConnect'

module.exports = {
  activate(state = {}) {
    if (this.panel) return
    this.ui=new Panel(()=>this.association?.binding,()=>this.arrangementProvider,state,{
      connect:()=>this.association.connect(),
      disconnect:()=>this.association.disconnect()
    })
    this.association = new Association(message => {
      this.ui.setConnectionStatus(message)
      if (!this.association?.binding) this.ui.reader.refresh()
    })
    const panel = this.panel = atom.workspace.addBottomPanel({item: this.ui.element, visible: false})
    this.visibility=panel.onDidChangeVisible(visible=>this.ui.show(visible))
    this.commands = atom.commands.add('atom-workspace', {
      'pulsar-tidal-groove:connect': () => this.association.connect(),
      'pulsar-tidal-groove:disconnect': () => this.association.disconnect(),
      'pulsar-tidal-groove:show': () => panel.show(),
      'pulsar-tidal-groove:hide': () => panel.hide(),
      'pulsar-tidal-groove:toggle': () => panel.isVisible() ? panel.hide() : panel.show(),
      'pulsar-tidal-groove:toggle-arrangement-detail': () => {
        if (!panel.isVisible()) { panel.show(); this.ui.details.open=true }
        else this.ui.details.open=!this.ui.details.open
      },
      'pulsar-tidal-groove:diagnostics': () => atom.notifications.addInfo('Groove', {description: this.diagnostics()})
    })
    this.autoConnect=atom.config.observe(autoConnectKey,enabled=>this.association.configure(enabled))
    if (state.visible) panel.show()
  },
  registerArrangement(provider) {
    if (!provider || typeof provider.score!=='function' && typeof provider.score!=='undefined' ||
        typeof provider.sourceLine!=='function' && typeof provider.sourceLine!=='undefined')
      throw Error('Invalid arrangement provider')
    if (this.association?.connecting || this.association?.controller || this.association?.binding) throw Error('Register arrangement before Groove connection')
    this.arrangementProvider=provider
  },
  diagnostics() {
    return this.ui?.status.textContent || 'Offline · No publisher connected'
  },
  serialize() {
    return {...this.ui?.serialize(),visible: this.panel?.isVisible() || false}
  },
  deactivate() {
    this.autoConnect?.dispose()
    this.visibility?.dispose()
    this.commands?.dispose()
    this.association?.dispose()
    this.ui?.dispose()
    this.panel?.destroy()
    this.association = this.ui = this.commands = this.panel = this.arrangementProvider = null
  }
}
