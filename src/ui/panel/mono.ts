import { Platform } from 'react-native';

// Android has no Menlo and would fall back to a proportional font.
export const MONO = Platform.select({ ios: 'Menlo', default: 'monospace' });
