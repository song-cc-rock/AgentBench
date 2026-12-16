const { contextBridge, ipcRenderer } = require('electron')

function listen(channel, callback) {
  const listener = (_, value) => callback(value)
  ipcRenderer.on(channel, listener)
  return () => { ipcRenderer.off(channel, listener) }
}

contextBridge.exposeInMainWorld('bench', {
  settings: () => ipcRenderer.invoke('settings'),
  browser: action => ipcRenderer.invoke('browser', action),
  connect: config => ipcRenderer.invoke('connect', config),
  selectModel: id => ipcRenderer.invoke('selectModel', id),
  disconnect: id => ipcRenderer.invoke('disconnect', id),
  ask: (prompt, target) => ipcRenderer.invoke('ask', { prompt, target }),
  progress: callback => listen('agent-progress', callback),
  request: callback => listen('agent-request', callback),
  decide: (id, value) => ipcRenderer.send('agent-decision', { id, value }),
  saveReport: entry => ipcRenderer.invoke('saveReport', entry),
  cancel: () => ipcRenderer.send('cancel')
})
