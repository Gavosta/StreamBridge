const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('streamBridgeNative', {
  platform: process.platform,
  isDesktopExe: true,
  getOtaStatus: () => ipcRenderer.invoke('ota:get-status'),
  applyGitHubOta: (bundleUrl, version) =>
    ipcRenderer.invoke('ota:apply-github-bundle', { bundleUrl, version }),
});
