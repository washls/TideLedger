import { contextBridge, ipcRenderer } from 'electron'
contextBridge.exposeInMainWorld('tide', {
  onSync: (fn: (step: unknown) => void) => {
    const handler = (_event: unknown, step: unknown) => fn(step)
    ipcRenderer.on('sync:progress', handler)
    return () => ipcRenderer.off('sync:progress', handler)
  },
  invoke: (op: string, data?: unknown) => ipcRenderer.invoke('tide', op, data),
})
