import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.rushpoint.game',
  appName: 'RUSHPOINT',
  webDir: 'dist/client',
  server: {
    // Use http://localhost so LAN ws://<host-phone-ip>:3000/ws is not blocked as Mixed Content
    // while still remaining a Secure Context in Android WebView (Web Audio, WebGL2, Web Crypto work).
    androidScheme: 'http',
    cleartext: true,
  },
  android: {
    allowMixedContent: true,
    backgroundColor: '#0E2238',
    captureInput: true,
    loggingBehavior: 'none',
  },
};

export default config;
