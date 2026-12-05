const config = {
  appId: 'com.gavosta.streambridge',
  appName: 'StreamBridge',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    cleartext: true,
    allowNavigation: [
      'app.plex.tv',
      'plex.tv',
      'music.amazon.com',
      'www.amazon.com',
      '*.plex.direct',
    ],
  },
  android: {
    backgroundColor: '#090A0D',
    allowMixedContent: true,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
};

export default config;
