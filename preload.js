// preload.js (FIXED - Electron 28 compatible)
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  invoke: (channel, ...args) => {
    return ipcRenderer.invoke(channel, ...args);
  },
  on: (channel, callback) => {
    const subscription = (event, ...args) => {
      callback(...args);
    };
    ipcRenderer.on(channel, subscription);
    
    // Return unsubscribe function
    return () => {
      ipcRenderer.removeListener(channel, subscription);
    };
  }
});

console.log('Preload script loaded successfully');