import * as Crypto from 'expo-crypto';
import { scryptAsync } from '@noble/hashes/scrypt';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';
import { nativeScrypt } from './nativeScrypt';

const options = { N: 32768, r: 8, p: 1, dkLen: 32 };
const digest = (text: string) => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, text);

async function derive(password: string, salt: Uint8Array) {
  const key = await nativeScrypt(password, salt, options) ?? await scryptAsync(password, salt, options);
  try {
    return bytesToHex(key);
  } finally {
    key.fill(0);
  }
}

export async function hashPassword(password: string): Promise<string> {
  const salt = Crypto.getRandomBytes(16);
  return 'pw:v2:' + bytesToHex(salt) + ':' + await derive(password, salt);
}

export async function verifyPassword(input: string, stored?: string): Promise<boolean> {
  if (!stored) return false;
  if (stored.startsWith('pw:v2:')) {
    const match = /^pw:v2:([a-f0-9]{32}):([a-f0-9]{64})$/.exec(stored);
    return !!match && await derive(input, hexToBytes(match[1])) === match[2];
  }
  // Never accept a stored verifier itself as a plaintext password.
  if (!/^[a-f0-9]{64}$/i.test(stored)) return input === stored;
  if (await digest(input) === stored) return true;
  const first = await digest('note_salt_v1:' + input + ':protect');
  return await digest('note_salt_v2:' + first) === stored;
}
