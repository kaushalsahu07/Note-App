import { scryptAsync } from '@noble/hashes/scrypt';
import * as Crypto from 'expo-crypto';
import { nativeScrypt, type ScryptOptions } from './nativeScrypt';

// ─── Constants ───────────────────────────────────────────────────────
const E2EE_PREFIX = 'e2ee:v1:';
const E2EE_V2_PREFIX = 'e2ee:v2:';
const E2EE_V3_PREFIX = 'e2ee:v3:';
const SALT_LENGTH = 16;

// ─── Session key cache ───────────────────────────────────────────────
// The legacy v1 key is derived only when reading a v1 payload.
let _cachedKey: Uint8Array | null = null;
let _cachedPassphrase: string | null = null;
const keyCache = new Map<string, Crypto.AESEncryptionKey>();
let latestV3: { passphrase: string; salt: string } | null = null;

/** Clear the cached key (on logout / disable E2EE) */
export function clearSessionKey() {
  keyCache.clear();
  clearCloudKey();
  latestV3 = null;
  _cachedKey = null;
  _cachedPassphrase = null;
}

async function getKey(passphrase: string): Promise<Uint8Array> {
  if (_cachedPassphrase === passphrase && _cachedKey) return _cachedKey;
  const fixedSalt = fromHex(
    await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, 'e2ee-salt:' + passphrase)
  ).slice(0, SALT_LENGTH);
  const key = await deriveKeyFast(passphrase, fixedSalt);
  _cachedKey = key;
  _cachedPassphrase = passphrase;
  return key;
}

// ─── Helpers ─────────────────────────────────────────────────────────

/** Convert a Uint8Array to a hex string */
function toHex(bytes: Uint8Array): string {
  return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
}

/** Convert a hex string to a Uint8Array */
function fromHex(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < hex.length; i += 2) {
    bytes[i / 2] = parseInt(hex.substring(i, i + 2), 16);
  }
  return bytes;
}

/** Convert a UTF-8 string to Uint8Array */
function stringToBytes(str: string): Uint8Array {
  return new TextEncoder().encode(str);
}

/** Convert Uint8Array to UTF-8 string */
function bytesToString(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

/** Base64 encode in safe chunks to avoid stack overflow and O(N^2) string allocations */
function toBase64(bytes: Uint8Array): string {
  const CHUNK_SIZE = 0x8000;
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    const chunk = bytes.subarray(i, i + CHUNK_SIZE);
    chunks.push(String.fromCharCode.apply(null, chunk as unknown as number[]));
  }
  return btoa(chunks.join(''));
}

/** Base64 decode */
function fromBase64(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

// ─── Key Derivation ──────────────────────────────────────────────────

/**
 * Fast key derivation: 3 rounds of SHA-256.
 * Security is acceptable for local-device encryption because:
 * - Salt prevents rainbow tables
 * - Attacker needs physical device access
 * - Data is already protected by device lock screen
 */
async function deriveKeyFast(passphrase: string, salt: Uint8Array): Promise<Uint8Array> {
  let current = passphrase + ':' + toHex(salt);
  // 3 rounds — minimal overhead, still produces a strong 256-bit key
  for (let i = 0; i < 3; i++) {
    current = await Crypto.digestStringAsync(
      Crypto.CryptoDigestAlgorithm.SHA256,
      current
    );
  }
  return fromHex(current);
}

/**
 * Generate a keystream block by hashing key + IV + counter.
 * Used for CTR-mode encryption.
 */
async function generateKeystreamBlock(key: Uint8Array, iv: Uint8Array, counter: number): Promise<Uint8Array> {
  const input = toHex(key) + ':' + toHex(iv) + ':' + counter.toString();
  const hash = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    input
  );
  return fromHex(hash);
}

/**
 * Generate multiple keystream blocks in parallel batches.
 * This massively reduces the sequential await overhead for large data.
 * Instead of 1 await per 32 bytes, we do 1 await per BATCH_SIZE blocks.
 */
const PARALLEL_BATCH_SIZE = 64; // 64 blocks × 32 bytes = 2KB per batch

async function generateKeystreamBatch(
  key: Uint8Array,
  iv: Uint8Array,
  startCounter: number,
  count: number
): Promise<Uint8Array[]> {
  const promises: Promise<Uint8Array>[] = [];
  for (let i = 0; i < count; i++) {
    promises.push(generateKeystreamBlock(key, iv, startCounter + i));
  }
  return Promise.all(promises);
}

/**
 * Compute HMAC-SHA-256 for authentication.
 * Uses a simple HMAC construction: H(key ⊕ opad || H(key ⊕ ipad || message))
 */
async function hmacSHA256(key: Uint8Array, message: Uint8Array): Promise<string> {
  // Pad key to 64 bytes (SHA-256 block size)
  const paddedKey = new Uint8Array(64);
  if (key.length > 64) {
    const keyHash = fromHex(
      await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, toHex(key))
    );
    paddedKey.set(keyHash);
  } else {
    paddedKey.set(key);
  }

  // Compute ipad and opad
  const ipad = new Uint8Array(64);
  const opad = new Uint8Array(64);
  for (let i = 0; i < 64; i++) {
    ipad[i] = paddedKey[i] ^ 0x36;
    opad[i] = paddedKey[i] ^ 0x5c;
  }

  // Inner hash: H(key ⊕ ipad || message)
  const innerInput = new Uint8Array(ipad.length + message.length);
  innerInput.set(ipad);
  innerInput.set(message, ipad.length);
  const innerHash = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    toHex(innerInput)
  );

  // Outer hash: H(key ⊕ opad || innerHash)
  const outerInput = toHex(opad) + innerHash;
  return await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    outerInput
  );
}

// ─── Encrypt / Decrypt ───────────────────────────────────────────────

/**
 * Encrypt plaintext bytes using CTR mode with SHA-256-based keystream.
 * Uses parallel batch keystream generation for speed.
 */
async function encryptBytes(plaintext: Uint8Array, key: Uint8Array, iv: Uint8Array): Promise<Uint8Array> {
  const ciphertext = new Uint8Array(plaintext.length);
  const blockSize = 32; // SHA-256 output = 32 bytes
  const totalBlocks = Math.ceil(plaintext.length / blockSize);

  // Process blocks in parallel batches
  for (let batchStart = 0; batchStart < totalBlocks; batchStart += PARALLEL_BATCH_SIZE) {
    const batchCount = Math.min(PARALLEL_BATCH_SIZE, totalBlocks - batchStart);
    const keystreamBlocks = await generateKeystreamBatch(key, iv, batchStart, batchCount);

    for (let b = 0; b < batchCount; b++) {
      const offset = (batchStart + b) * blockSize;
      const chunkLen = Math.min(blockSize, plaintext.length - offset);
      const ksBlock = keystreamBlocks[b];
      for (let i = 0; i < chunkLen; i++) {
        ciphertext[offset + i] = plaintext[offset + i] ^ ksBlock[i];
      }
    }
  }

  return ciphertext;
}

/**
 * Decrypt = same as encrypt in CTR mode (XOR is its own inverse).
 */
async function decryptBytes(ciphertext: Uint8Array, key: Uint8Array, iv: Uint8Array): Promise<Uint8Array> {
  return encryptBytes(ciphertext, key, iv); // CTR mode: decrypt === encrypt
}

// ─── Public API ──────────────────────────────────────────────────────

const V2_SCRYPT_OPTIONS: ScryptOptions = { N: 32768, r: 8, p: 1, dkLen: 32 };
const V3_SCRYPT_OPTIONS: ScryptOptions = { N: 512, r: 8, p: 1, dkLen: 32 };

async function deriveScryptKey(passphrase: string, salt: string, options: ScryptOptions) {
  const saltBytes = fromBase64(salt);
  const bytes = (await nativeScrypt(passphrase, saltBytes, options)) ??
    await scryptAsync(passphrase, saltBytes, options);
  try {
    return await Crypto.AESEncryptionKey.import(bytes);
  } finally {
    bytes.fill(0);
  }
}

async function getOrDeriveKey(version: 'v2' | 'v3', passphrase: string, salt: string, options: ScryptOptions) {
  const cacheKey = JSON.stringify([version, passphrase, salt]);
  const cached = keyCache.get(cacheKey);
  if (cached) return { cacheKey, key: cached };
  const key = await deriveScryptKey(passphrase, salt, options);
  return { cacheKey, key };
}

// Keep the server's binary cloud:v2 container. A marker distinguishes password
// backups from legacy ciphertext, which starts with a random IV.
const CLOUD_MARKER = stringToBytes('NotesCloudV3');

export function isPasswordBackup(bytes: Uint8Array) {
  return CLOUD_MARKER.every((byte, index) => bytes[index] === byte);
}

// Keep only the last snapshot key. New uploads always generate a new salt.
let cloudKey: { password: string; salt: string; key: Promise<Crypto.AESEncryptionKey> } | undefined;

export function clearCloudKey() {
  cloudKey = undefined;
}

async function cloudPasswordKey(password: string, saltBytes: Uint8Array) {
  const salt = toBase64(saltBytes);
  if (cloudKey?.password === password && cloudKey.salt === salt) return cloudKey.key;
  const key = deriveScryptKey('notes-cloud-v3:' + password, salt, V2_SCRYPT_OPTIONS);
  cloudKey = { password, salt, key };
  try {
    return await key;
  } catch (error) {
    if (cloudKey?.key === key) clearCloudKey();
    throw error;
  }
}

export async function sealCloudBackup(compressed: Uint8Array, password: string) {
  const salt = Crypto.getRandomBytes(SALT_LENGTH);
  const key = await cloudPasswordKey(password, salt);
  const sealed = await Crypto.aesEncryptAsync(compressed, key);
  const ciphertext = fromBase64(await sealed.combined('base64'));
  const bytes = new Uint8Array(CLOUD_MARKER.length + salt.length + ciphertext.length);
  bytes.set(CLOUD_MARKER);
  bytes.set(salt, CLOUD_MARKER.length);
  bytes.set(ciphertext, CLOUD_MARKER.length + salt.length);
  return 'cloud:v2:' + toBase64(bytes);
}

export function cloudBackupBytes(data: string) {
  return fromBase64(data.slice('cloud:v2:'.length));
}

export async function openPasswordBackup(bytes: Uint8Array, password: string) {
  const offset = CLOUD_MARKER.length + SALT_LENGTH;
  const salt = bytes.slice(CLOUD_MARKER.length, offset);
  const key = await cloudPasswordKey(password, salt);
  return Crypto.aesDecryptAsync(Crypto.AESSealedData.fromCombined(bytes.slice(offset)), key);
}

export async function encrypt(plaintext: string, passphrase: string): Promise<string> {
  const salt = latestV3?.passphrase === passphrase ? latestV3.salt : toBase64(Crypto.getRandomBytes(16));
  const { cacheKey, key } = await getOrDeriveKey('v3', passphrase, salt, V3_SCRYPT_OPTIONS);
  const sealed = await Crypto.aesEncryptAsync(stringToBytes(plaintext), key);
  const combined = await sealed.combined('base64');
  keyCache.set(cacheKey, key);
  latestV3 = { passphrase, salt };
  return E2EE_V3_PREFIX + salt + ':' + combined;
}

async function decryptScrypt(version: 'v2' | 'v3', encoded: string, passphrase: string, options: ScryptOptions) {
  const [salt, combined] = encoded.slice(8).split(':');
  if (!salt || !combined) {
    throw new Error('Invalid E2EE data format');
  }
  const sealed = Crypto.AESSealedData.fromCombined(combined);
  const { cacheKey, key } = await getOrDeriveKey(version, passphrase, salt, options);
  const plaintext = bytesToString(await Crypto.aesDecryptAsync(sealed, key));
  keyCache.set(cacheKey, key);
  if (version === 'v3') {
    latestV3 = { passphrase, salt };
  }
  return plaintext;
}

/**
 * Decrypt an E2EE-encoded string with a passphrase.
 * Uses the cached session key if available (instant).
 * Throws if authentication fails or data is corrupted.
 */
export async function decrypt(encoded: string, passphrase: string): Promise<string> {
  if (encoded.startsWith(E2EE_V3_PREFIX)) {
    return decryptScrypt('v3', encoded, passphrase, V3_SCRYPT_OPTIONS);
  }
  if (encoded.startsWith(E2EE_V2_PREFIX)) {
    return decryptScrypt('v2', encoded, passphrase, V2_SCRYPT_OPTIONS);
  }
  if (!isEncryptedData(encoded)) {
    throw new Error('Data is not in E2EE format');
  }

  const payload = encoded.substring(E2EE_PREFIX.length);
  const parts = payload.split(':');
  if (parts.length !== 3) {
    throw new Error('Invalid E2EE data format');
  }

  const [ivB64, expectedHmac, ciphertextB64] = parts;
  const iv = fromBase64(ivB64);
  const ciphertext = fromBase64(ciphertextB64);

  const key = await getKey(passphrase);

  // Verify HMAC before decryption
  const authData = new Uint8Array(iv.length + ciphertext.length);
  authData.set(iv);
  authData.set(ciphertext, iv.length);
  const computedHmac = await hmacSHA256(key, authData);

  if (computedHmac !== expectedHmac) {
    throw new Error('Authentication failed — wrong passphrase or corrupted data');
  }

  const plaintextBytes = await decryptBytes(ciphertext, key, iv);
  return bytesToString(plaintextBytes);
}

/**
 * Encrypt a JSON-serializable object.
 */
export async function encryptObject<T>(obj: T, passphrase: string): Promise<string> {
  const json = JSON.stringify(obj);
  return encrypt(json, passphrase);
}

/**
 * Decrypt a string back to a typed object.
 */
export async function decryptObject<T>(encrypted: string, passphrase: string): Promise<T> {
  const json = await decrypt(encrypted, passphrase);
  return JSON.parse(json) as T;
}

/**
 * Check if a value looks like E2EE-encrypted data.
 */
export function isEncryptedData(data: unknown): boolean {
  return typeof data === 'string' && (
    data.startsWith(E2EE_PREFIX) ||
    data.startsWith(E2EE_V2_PREFIX) ||
    data.startsWith(E2EE_V3_PREFIX)
  );
}

/** Create the authenticated marker used for passphrase verification. */
export async function hashPassphrase(passphrase: string): Promise<string> {
  return encrypt('vault-verifier', passphrase);
}

async function legacyPassphraseHash(passphrase: string) {
  const first = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    'e2ee-verify:' + passphrase
  );
  return await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    'e2ee-verify-2:' + first
  );
}

/**
 * Verify a passphrase against a stored hash.
 */
export async function verifyPassphraseHash(passphrase: string, storedHash: string): Promise<boolean> {
  if (storedHash.startsWith(E2EE_V3_PREFIX)) {
    try {
      return await decryptScrypt('v3', storedHash, passphrase, V3_SCRYPT_OPTIONS) === 'vault-verifier';
    } catch {
      return false;
    }
  }
  if (storedHash.startsWith(E2EE_V2_PREFIX)) {
    try {
      return await decryptScrypt('v2', storedHash, passphrase, V2_SCRYPT_OPTIONS) === 'vault-verifier';
    } catch {
      return false;
    }
  }
  const computed = await legacyPassphraseHash(passphrase);
  return computed === storedHash;
}
