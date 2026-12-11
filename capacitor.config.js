/** @type {import('@capacitor/cli').CapacitorConfig} */
const config = {
  appId: 'com.foliotide.app',
  appName: 'FolioTide',
  webDir: 'dist',
  bundledWebRuntime: false,
  server: {
    androidScheme: 'https',
  },
  android: {
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
};

export default config;
