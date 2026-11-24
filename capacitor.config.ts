import type { CapacitorConfig } from '@capacitor/cli';
const config: CapacitorConfig = {
  appId: 'app.fieldpulse.inspector', appName: 'FieldPulse', webDir: 'dist',
  server: { androidScheme: 'https' },
  android: { backgroundColor: '#0E1114' },
  ios: { backgroundColor: '#0E1114', contentInset: 'automatic' }
};
export default config;
