// desktop/preload.cjs
// CommonJS preload script required by Electron when webPreferences.sandbox = true.
const { contextBridge, ipcRenderer } = require('electron');

const subscriptions = new Set();

contextBridge.exposeInMainWorld('jarvisDesktop', Object.freeze({
  isDesktop: true,
  showPanel() {
    ipcRenderer.send('jarvis:panel:show');
  },
  hidePanel() {
    ipcRenderer.send('jarvis:panel:hide');
  },
  getPanelVisibility() {
    return ipcRenderer.invoke('jarvis:panel:visibility');
  },
  onPanelVisibility(callback) {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, visible) => callback(Boolean(visible));
    ipcRenderer.on('jarvis:panel:visibility', listener);
    subscriptions.add(listener);
    return () => {
      ipcRenderer.removeListener('jarvis:panel:visibility', listener);
      subscriptions.delete(listener);
    };
  },
  setHologram(state, message = '') {
    ipcRenderer.send('jarvis:hologram:state', {
      state: String(state),
      message: String(message).slice(0, 160),
    });
  },
  hideHologram() {
    ipcRenderer.send('jarvis:hologram:hide');
  },
  sendVoiceCommand(command) {
    ipcRenderer.send('jarvis:voice:send', command);
  },
  getVoiceStatus() {
    return ipcRenderer.invoke('jarvis:voice:status');
  },
  onVoiceEvent(callback) {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('jarvis:voice:event', listener);
    subscriptions.add(listener);
    return () => {
      ipcRenderer.removeListener('jarvis:voice:event', listener);
      subscriptions.delete(listener);
    };
  },
}));
