const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('streamBridgeNative', {
  platform: process.platform,
  isDesktopExe: true,
  getOtaStatus: () => ipcRenderer.invoke('ota:get-status'),
  applyGitHubOta: (bundleUrl, version) =>
    ipcRenderer.invoke('ota:apply-github-bundle', { bundleUrl, version }),
  rollbackOta: () => ipcRenderer.invoke('ota:rollback'),
  openExternal: (url) => ipcRenderer.invoke('shell:open-external', url),
  loadPersistentVault: () => ipcRenderer.invoke('vault:load'),
  savePersistentVault: (data) => ipcRenderer.invoke('vault:save', { data }),
});
