import { gzipSync, gunzipSync } from 'fflate';
import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState, AppStateStatus, Platform } from 'react-native';
import { decrypt, isEncryptedData } from './encryption';
import { getSessionPassphrase, isE2EEEnabled, replaceAllNotesAndPasswords } from './storage';
import {
  getSyncApiUrl, getAuthToken, setAuthToken, setSyncEmail,
  clearAllSyncData, setLastSyncTime, getLastSyncTime,
  isAutoSyncEnabled, getSyncSessionPassword, setSyncSessionPassword,
  isLoggedIn, getSyncEmail, setAutoSyncEnabled,
} from './syncConfig';
import * as Crypto from 'expo-crypto';

// ─── Constants ───────────────────────────────────────────────────────
const NOTES_KEY = '@notes_v1';
const PASSWORDS_KEY = 'saved_passwords';
const AUTO_SYNC_INTERVAL_MS = 24 * 60 * 60 * 1000; // 24 hours

// ─── Types ───────────────────────────────────────────────────────────

interface SyncBundle {
  notes: any[];
  passwords: any[];
  timestamp: string;
  version: string;
}

const digest = (value: string) => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, value);
async function accountKey() {
  return digest(JSON.stringify([await getSyncApiUrl(), await getSyncEmail()]));
}
const webSessionKeys = new Map<string, string>();

export async function saveRecoveryKey(key: string) {
  const scope = await accountKey();
  const oldKey = Platform.OS === 'web' ? webSessionKeys.get(scope) : await SecureStore.getItemAsync('cloudKey.' + scope);
  if (oldKey !== key) await AsyncStorage.removeItem('syncBase.' + scope);
  if (Platform.OS === 'web') webSessionKeys.set(scope, key);
  else await SecureStore.setItemAsync('cloudKey.' + scope, key);
}
async function recoveryKey() {
  const scope = await accountKey();
  const key = Platform.OS === 'web' ? webSessionKeys.get(scope) : await SecureStore.getItemAsync('cloudKey.' + scope);
  if (!key) throw new Error('Log in again to set up your cloud recovery key.');
  return Crypto.AESEncryptionKey.import(key, 'hex');
}
type ItemVersion = [string, string];
interface Baseline { checksum: string; notes: ItemVersion[]; passwords: ItemVersion[]; fingerprint: string }
function version(item: {lastModified?: string; date?: string}) {
  return item.lastModified || item.date || '';
}
async function readBaseline(): Promise<Baseline | null> {
  return JSON.parse(await AsyncStorage.getItem('syncBase.' + await accountKey()) || 'null');
}
async function saveBaseline(checksum: string, notes: any[], passwords: any[], fingerprint: string) {
  await AsyncStorage.setItem('syncBase.' + await accountKey(), JSON.stringify({
    checksum, notes: notes.map(n => [n.id, version(n)]), passwords: passwords.map(p => [p.id, version(p)]), fingerprint
  }));
}
async function readVault() {
  const passphrase = getSessionPassphrase();
  if (await isE2EEEnabled() && !passphrase) throw new Error('Unlock the vault before syncing.');
  const raw = await AsyncStorage.multiGet([NOTES_KEY, PASSWORDS_KEY]);
  const [notes, passwords] = await Promise.all(raw.map(async ([, value]): Promise<any[]> => {
    if (isEncryptedData(value) && !passphrase) throw new Error('Unlock the vault before syncing.');
    const list = JSON.parse(value && isEncryptedData(value) ? await decrypt(value, passphrase!) : value ?? '[]');
    if (!Array.isArray(list) || list.some(item => typeof item?.id !== 'string') || new Set(list.map(item => item.id)).size !== list.length) throw new Error('Invalid vault data.');
    return list;
  }));
  return { notes, passwords, raw };
}

interface AuthResponse {
  message: string;
  token: string;
  userId: string;
}

interface SyncStatusResponse {
  checksum?: string;
  exists: boolean;
  updatedAt?: string;
  sizeBytes?: number;
}

interface PullResponse {
  data: string;
  checksum: string;
  updatedAt: string;
  sizeBytes: number;
}

// ─── API Helpers ─────────────────────────────────────────────────────

export async function testServerConnection(urlToTest?: string): Promise<{ success: boolean; message: string }> {
  try {
    const rawUrl = urlToTest || (await getSyncApiUrl());
    const baseUrl = rawUrl.trim().replace(/\/+$/, '');
    const url = `${baseUrl}/api/health`;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);

    const response = await fetch(url, {
      method: 'GET',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (response.ok) {
      const data = await response.json();
      if (data.status === 'ok') {
        return { success: true, message: 'Server is online and responding!' };
      }
    }
    return { success: false, message: `Server returned HTTP ${response.status}` };
  } catch (err: any) {
    if (err.name === 'AbortError') {
      return { success: false, message: 'Connection timed out (no response in 6s).' };
    }
    return { success: false, message: err.message || 'Cannot reach server' };
  }
}

async function apiRequest<T>(
  endpoint: string,
  options: {
    method?: string;
    body?: any;
    requireAuth?: boolean;
  } = {}
): Promise<T> {
  const { method = 'GET', body, requireAuth = false } = options;
  const rawBaseUrl = await getSyncApiUrl();
  const baseUrl = rawBaseUrl.trim().replace(/\/+$/, '');
  const cleanEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  const url = `${baseUrl}${cleanEndpoint}`;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  if (requireAuth) {
    const token = await getAuthToken();
    if (!token) throw new Error('Not logged in');
    headers['Authorization'] = `Bearer ${token}`;
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (networkErr: any) {
    throw new Error(
      'Cannot reach the server. It may be waking up — please try again in 30 seconds.'
    );
  }

  // Read as text first to oavid JSON parse crashes on HTML error pages
  const rawText = await response.text();

  let data: any;
  try {
    data = JSON.parse(rawText);
  } catch {
    // Server returned non-JSON (e.g. HTML error page, Render cold-start page)
    console.error('Non-JSON response:', rawText.substring(0, 200));
    if (response.status === 502 || response.status === 503) {
      throw new Error(
        'Server is starting up — please wait 30 seconds and try again.'
      );
    }
    throw new Error(
      `Server returned an unexpected response (HTTP ${response.status}). It may be waking up — try again shortly.`
    );
  }

  if (!response.ok) {
    throw new Error(data.error || `Request failed with status ${response.status}`);
  }

  return data as T;
}

// ─── Auth Functions ──────────────────────────────────────────────────

export async function register(email: string, password: string): Promise<{ success: boolean; error?: string }> {
  try {
    const result = await apiRequest<AuthResponse>('/api/auth/register', {
      method: 'POST',
      body: { email: email.toLowerCase().trim(), password },
    });

    await setAuthToken(result.token);
    await setSyncEmail(email.toLowerCase().trim());
    await setSyncSessionPassword(password);

    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

export async function login(email: string, password: string): Promise<{ success: boolean; error?: string }> {
  try {
    const result = await apiRequest<AuthResponse>('/api/auth/login', {
      method: 'POST',
      body: { email: email.toLowerCase().trim(), password },
    });

    await setAuthToken(result.token);
    await setSyncEmail(email.toLowerCase().trim());
    await setSyncSessionPassword(password);

    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

export async function logout(): Promise<void> {
  webSessionKeys.clear();
  await clearAllSyncData();
}

// ─── Sync Functions ──────────────────────────────────────────────────

/**
 * Push local notes + passwords to the cloud (encrypted).
 * The recovery key stays on the device.
 */
let syncBusy = false;
async function runExclusive<T extends { success: boolean; error?: string }>(action: () => Promise<T>): Promise<T | {success: false; error: string}> {
  if (syncBusy) return {success: false, error: 'Another sync is in progress.'};
  syncBusy = true;
  try { return await action(); }
  finally { syncBusy = false; }
}

export function pushToCloud() { return runExclusive(uploadSnapshot); }

async function uploadSnapshot(): Promise<{ success: boolean; error?: string }> {
  try {
    const password = await getSyncSessionPassword();
    if (!password) {
      return { success: false, error: 'Please log in again to sync' };
    }

    let { notes: notesArray, passwords: passwordsArray } = await readVault();
    let baseline = await readBaseline();
    const status = await apiRequest<SyncStatusResponse>('/api/sync/status', { requireAuth: true });
    if (status.exists && baseline && baseline.checksum !== status.checksum && status.checksum) {
      const merged = await restoreSnapshot();
      if (!merged.success) throw new Error(merged.error);
      baseline = await readBaseline();
      ({notes: notesArray, passwords: passwordsArray} = await readVault());
      status.checksum = baseline?.checksum;
    }
    if (status.exists && (!baseline || baseline.checksum !== status.checksum)) {
      throw new Error('Restore from cloud once before uploading to this account.');
    }
    if (!status.exists && baseline) throw new Error('The cloud backup was deleted on another device.');
    const fingerprint = await digest(JSON.stringify([notesArray, passwordsArray]));
    if (status.exists && baseline?.fingerprint === fingerprint) {
      await setLastSyncTime(new Date().toISOString());
      return {success: true};
    }
    // Bundle data
    const bundle: SyncBundle = {
      notes: notesArray,
      passwords: passwordsArray,
      timestamp: new Date().toISOString(),
      version: '1.0',
    };

    // Encrypt the entire bundle with the user's password
    const plaintext = JSON.stringify(bundle);
    const encryptedData = 'cloud:v2:' + await (await Crypto.aesEncryptAsync(gzipSync(new TextEncoder().encode(plaintext)), await recoveryKey())).combined('base64');

    // Compute checksum
    const checksum = await Crypto.digestStringAsync(
      Crypto.CryptoDigestAlgorithm.SHA256,
      encryptedData
    );

    // Push to server
    await apiRequest('/api/sync/v2/push', {
      method: 'POST',
      body: { data: encryptedData, checksum, previous: baseline?.checksum ?? null },
      requireAuth: true,
    });

    await saveBaseline(checksum, notesArray, passwordsArray, fingerprint);
    await setLastSyncTime(new Date().toISOString());
    return { success: true };
  } catch (err: any) {
    console.error('Push to cloud failed:', err);
    return { success: false, error: err.message };
  }
}

/**
 * Pull notes + passwords from the cloud and MERGE with local data.
 * - Cloud versions take priority for notes/passwords with the same ID.
 * - Local-only notes/passwords are preserved.
 */
export function pullFromCloud(): ReturnType<typeof restoreSnapshot> { return runExclusive(restoreSnapshot); }

async function restoreSnapshot(): Promise<{
  success: boolean;
  error?: string;
  mergeStats?: { totalNotes: number; updatedFromCloud: number; keptLocal: number; newFromCloud: number };
}> {
  try {
    const password = await getSyncSessionPassword();
    if (!password) {
      return { success: false, error: 'Please log in again to sync' };
    }

    // Pull from server
    const response = await apiRequest<PullResponse>('/api/sync/pull', {
      method: 'POST',
      requireAuth: true,
    });

    // Verify checksum
    const computedChecksum = await Crypto.digestStringAsync(
      Crypto.CryptoDigestAlgorithm.SHA256,
      response.data
    );

    if (computedChecksum !== response.checksum) {
      return { success: false, error: 'Data integrity check failed — data may be corrupted' };
    }

    // Decrypt with user's password
    let decryptedJson: string;
    try {
      decryptedJson = response.data.startsWith('cloud:v2:')
        ? new TextDecoder().decode(gunzipSync(await Crypto.aesDecryptAsync(Crypto.AESSealedData.fromCombined(response.data.slice(9)), await recoveryKey())))
        : await decrypt(response.data, password);
    } catch {
      return { success: false, error: 'Decryption failed — wrong password or corrupted data' };
    }

    const bundle: SyncBundle = JSON.parse(decryptedJson);
    for (const list of [bundle.notes, bundle.passwords]) {
      if (!Array.isArray(list) || list.some(item => typeof item?.id !== 'string') ||
          new Set(list.map(item => item.id)).size !== list.length) throw new Error('Invalid cloud backup. Restore stopped.');
    }

    // ─── Load existing local data ───────────────────────────────
    const { notes: localNotes, passwords: localPasswords, raw } = await readVault();
    const baseline = await readBaseline();
    const previousNoteVersions = new Map(baseline?.notes);
    const previousPasswordVersions = new Map(baseline?.passwords);
    const localNotesMap = new Map<string, any>(localNotes.map(n => [n.id, n]));
    let updatedFromCloud = 0;
    let keptLocal = 0;
    let newFromCloud = 0;

    const mergedNotesMap = new Map<string, any>();

    for (const cloudNote of bundle.notes) {
      const localNote = localNotesMap.get(cloudNote.id);
      if (!localNote) {
        if (previousNoteVersions.get(cloudNote.id) === version(cloudNote)) continue;
        mergedNotesMap.set(cloudNote.id, cloudNote);
        newFromCloud++;
      } else {
        const cloudTime = new Date(cloudNote.lastModified || cloudNote.date || 0).getTime();
        const localTime = new Date(localNote.lastModified || localNote.date || 0).getTime();
        if (cloudTime >= localTime) {
          mergedNotesMap.set(cloudNote.id, cloudNote);
          updatedFromCloud++;
        } else {
          mergedNotesMap.set(localNote.id, localNote);
          keptLocal++;
        }
      }
    }

    for (const localNote of localNotes) {
      if (!mergedNotesMap.has(localNote.id) && previousNoteVersions.get(localNote.id) !== version(localNote)) {
        mergedNotesMap.set(localNote.id, localNote);
        keptLocal++;
      }
    }

    const mergedNotes = Array.from(mergedNotesMap.values());

    // ─── Merge passwords: timestamp-aware merge ─────────
    const localPasswordsMap = new Map<string, any>(localPasswords.map(p => [p.id, p]));
    const mergedPasswordsMap = new Map<string, any>();

    for (const cloudPassword of bundle.passwords) {
      const localPassword = localPasswordsMap.get(cloudPassword.id);
      if (!localPassword) {
        if (previousPasswordVersions.get(cloudPassword.id) === version(cloudPassword)) continue;
        mergedPasswordsMap.set(cloudPassword.id, cloudPassword);
      } else {
        const cloudTime = new Date(cloudPassword.lastModified || cloudPassword.date || 0).getTime();
        const localTime = new Date(localPassword.lastModified || localPassword.date || 0).getTime();
        if (cloudTime >= localTime) {
          mergedPasswordsMap.set(cloudPassword.id, cloudPassword);
        } else {
          mergedPasswordsMap.set(localPassword.id, localPassword);
        }
      }
    }

    for (const localPassword of localPasswords) {
      if (!mergedPasswordsMap.has(localPassword.id) && previousPasswordVersions.get(localPassword.id) !== version(localPassword)) {
        mergedPasswordsMap.set(localPassword.id, localPassword);
      }
    }

    const mergedPasswords = Array.from(mergedPasswordsMap.values());

    // ─── Save merged data, update memory cache, and notify UI ──
    if (JSON.stringify(await AsyncStorage.multiGet([NOTES_KEY, PASSWORDS_KEY])) !== JSON.stringify(raw)) throw new Error('Local data changed. Retry restore.');
    await replaceAllNotesAndPasswords(mergedNotes, mergedPasswords);
    await saveBaseline(response.checksum, bundle.notes, bundle.passwords, response.data.startsWith("cloud:v2:") ? await digest(JSON.stringify([bundle.notes, bundle.passwords])) : "");

    await setLastSyncTime(new Date().toISOString());

    return {
      success: true,
      mergeStats: {
        totalNotes: mergedNotes.length,
        updatedFromCloud,
        keptLocal,
        newFromCloud,
      },
    };
  } catch (err: any) {
    console.error('Pull from cloud failed:', err);
    return { success: false, error: err.message };
  }
}

/**
 * Check if cloud data exists for the logged-in user.
 */
export async function checkCloudStatus(): Promise<SyncStatusResponse> {
  try {
    return await apiRequest<SyncStatusResponse>('/api/sync/status', {
      requireAuth: true,
    });
  } catch {
    return { exists: false };
  }
}

/**
 * Delete all cloud data for the logged-in user.
 */
export function deleteCloudData() { return runExclusive(removeSnapshot); }

async function removeSnapshot(): Promise<{ success: boolean; error?: string }> {
  try {
    await apiRequest('/api/sync/delete', {
      method: 'DELETE',
      requireAuth: true,
    });
    await setAutoSyncEnabled(false);
    await AsyncStorage.removeItem('syncBase.' + await accountKey());
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

// ─── Auto Sync ───────────────────────────────────────────────────────

let _appStateSubscription: any = null;

/**
 * Check if auto-sync should run and execute it.
 * Called on app foreground via AppState listener.
 */
async function handleAutoSync() {
  try {
    const [loggedIn, autoEnabled] = await Promise.all([
      isLoggedIn(),
      isAutoSyncEnabled(),
    ]);

    if (!loggedIn || !autoEnabled) return;

    const password = await getSyncSessionPassword();
    if (!password) return; // Can't sync without session password

    const lastSync = await getLastSyncTime();
    if (lastSync) {
      const elapsed = Date.now() - new Date(lastSync).getTime();
      if (elapsed < AUTO_SYNC_INTERVAL_MS) return; // Not time yet
    }

    console.log('⏰ Auto-sync triggered');
    const result = await pushToCloud();
    if (result.success) {
      console.log('✅ Auto-sync completed');
    } else {
      console.warn('⚠️ Auto-sync failed:', result.error);
    }
  } catch (err) {
    console.warn('Auto-sync error:', err);
  }
}

/**
 * Start listening for app state changes to trigger auto-sync.
 * Call this once on app mount.
 */
export function startAutoSync() {
  if (_appStateSubscription) return; // Already listening

  _appStateSubscription = AppState.addEventListener('change', (state: AppStateStatus) => {
    if (state === 'active') {
      // App came to foreground — check if auto-sync is due
      handleAutoSync();
    }
  });

  // Also run an initial check
  handleAutoSync();
}

/**
 * Stop auto-sync listener.
 */
export function stopAutoSync() {
  if (_appStateSubscription) {
    _appStateSubscription.remove();
    _appStateSubscription = null;
  }
}

/**
 * Get time until next auto-sync (for display purposes).
 */
export async function getNextSyncInfo(): Promise<{ hoursLeft: number; minutesLeft: number } | null> {
  const lastSync = await getLastSyncTime();
  if (!lastSync) return null;

  const elapsed = Date.now() - new Date(lastSync).getTime();
  const remaining = AUTO_SYNC_INTERVAL_MS - elapsed;

  if (remaining <= 0) return { hoursLeft: 0, minutesLeft: 0 };

  const hoursLeft = Math.floor(remaining / (60 * 60 * 1000));
  const minutesLeft = Math.floor((remaining % (60 * 60 * 1000)) / (60 * 1000));

  return { hoursLeft, minutesLeft };
}
