import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.nepalibiblequiz.pro',
  appName: 'Nepali Bible Quiz App',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  plugins: {
    AdMob: {
      // Official Google Test Android App ID used in development/QA.
      // Replace with production AdMob App ID in android/app/src/main/AndroidManifest.xml before release.
      appId: process.env.ADMOB_APP_ID || 'ca-app-pub-3940256099942544~3347511713',
      testingDevices: [],
      initializeForTesting: (process.env.ADS_TEST_MODE || 'true') !== 'false',
    },
  },
};

export default config;
