const {contextBridge, ipcRenderer} = require('electron')

contextBridge.exposeInMainWorld('workbenchDesktop', {
  loadScene: () => ipcRenderer.invoke('studio:load-scene'),
  saveScene: (scene) => ipcRenderer.invoke('studio:save-scene', scene),
  saveExport: (output) =>
    ipcRenderer.invoke('studio:save-export', output),
  sceneClosed: (scene) =>
    ipcRenderer.invoke('studio:scene-closed', scene),
  finishQuit: () => ipcRenderer.send('studio:finish-quit'),
  onCommand(listener) {
    const receive = (_event, command) => listener(command)
    ipcRenderer.on('studio:command', receive)
    return () => ipcRenderer.removeListener('studio:command', receive)
  },
})
