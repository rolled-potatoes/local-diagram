const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  ready: () => ipcRenderer.send('editor-ready'),
  command: (name, id) => ipcRenderer.send('document-command', name, id),
  onRequest: (listener) => ipcRenderer.on('editor-request', async (_event, id, name, args) => {
    try {
      ipcRenderer.send('editor-response', id, { value: await listener(name, ...args) });
    } catch (error) {
      ipcRenderer.send('editor-response', id, { error: String(error.message || error) });
    }
  }),
});
