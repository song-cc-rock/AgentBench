const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('bench', {
  settings: () => ipcRenderer.invoke('settings'),
  connect: config => ipcRenderer.invoke('connect', config),
  disconnect: () => ipcRenderer.invoke('disconnect'),
  ask: prompt => ipcRenderer.invoke('ask', prompt),
  cancel: () => ipcRenderer.send('cancel')
})
