const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('bench', {
  settings: () => ipcRenderer.invoke('settings'),
  connect: config => ipcRenderer.invoke('connect', config),
  selectModel: id => ipcRenderer.invoke('selectModel', id),
  disconnect: id => ipcRenderer.invoke('disconnect', id),
  ask: (prompt, target) => ipcRenderer.invoke('ask', { prompt, target }),
  cancel: () => ipcRenderer.send('cancel')
})
