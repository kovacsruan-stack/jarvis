import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('jarvisDesktop', Object.freeze({
  isDesktop: true,
  showPanel() {
    ipcRenderer.send('jarvis:panel:show');
  },
  hidePanel() {
    ipcRenderer.send('jarvis:panel:hide');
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
}));