import { contextBridge, ipcRenderer } from 'electron';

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
  reportVoiceStage(stage, details = {}) {
    ipcRenderer.send('jarvis:voice:renderer-stage', {
      stage: String(stage).slice(0, 80),
      event: String(details.event || '').slice(0, 80),
      correlationId: String(details.correlationId || '').slice(0, 80),
      textLength: Number(details.textLength || 0),
    });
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
ipcRenderer.send('jarvis:voice:renderer-stage', { stage: 'preload_api_exposed' });