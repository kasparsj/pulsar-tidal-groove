const delay = ms => new Promise(resolve => require('timers').setTimeout(resolve,ms))

function spec(title,run) {
  describe(title,() => it('runs in Pulsar',() => {
    jasmine.useRealClock()
    let done = false, failure
    const workspace = atom.views.getView(atom.workspace)
    document.body.appendChild(workspace)
    run(workspace).catch(e => {failure=e}).finally(()=>{done=true})
    waitsFor(()=>done,title,45000)
    runs(()=>{
      if (failure) throw failure
      expect(done).toBe(true)
    })
  }))
}
module.exports = {delay,spec}
