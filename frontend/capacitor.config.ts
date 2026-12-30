import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'ai.openjarvis.mobile',
  appName: 'OpenJarvis',
  webDir: 'dist-mobile',
  backgroundColor: '#0a0a0b',
  android: {
    // The paired OpenJarvis server is reached over plain HTTP on the home
    // network (http://192.168.x.x:8000) while the app itself is served from
    // https://localhost, so WebView must accept that mix.
    allowMixedContent: true,
  },
};

export default config;
