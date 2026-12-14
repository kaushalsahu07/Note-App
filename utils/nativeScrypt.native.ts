import Constants, { ExecutionEnvironment } from 'expo-constants';
import { TurboModuleRegistry } from 'react-native';
import type { ScryptOptions } from './nativeScrypt';

export async function nativeScrypt(password: string, salt: Uint8Array, { N, r, p, dkLen }: ScryptOptions): Promise<Uint8Array | undefined> {
  if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient) return undefined;

  // Quick Crypto's imports require both modules. Check the installed binary
  // before evaluating those imports, since Metro can report their errors as fatal.
  if (!TurboModuleRegistry.get('NitroModules') || !TurboModuleRegistry.get('QuickBase64')) return undefined;

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- Expo Go must skip native module initialization
    const { scrypt }: typeof import('react-native-quick-crypto') = require('react-native-quick-crypto');
    return await new Promise<Uint8Array | undefined>((resolve, reject) => {
      scrypt(password, salt, dkLen, { N, r, p, maxmem: 64 * 1024 * 1024 }, (error, key) => {
        if (error) reject(error);
        else resolve(key);
      });
    });
  } catch {
    return undefined;
  }
}
