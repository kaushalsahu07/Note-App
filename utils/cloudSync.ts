import { gzipSync, gunzipSync } from 'fflate';
import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState, AppStateStatus, Platform } from 'react-native';
import { clearCloudKey, cloudBackupBytes, decrypt, isEncryptedData, isPasswordBackup, openPasswordBackup, sealCloudBackup } from './encryption';
import { LABELS_KEY, normalizeLabels, applyVaultChanges, getSessionPassphrase, isE2EEEnabled, type Note, type SavedPassword } from './storage';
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
const VAULT_LOCKED_MESSAGE = 'Unlock the vault before syncing.';

class VaultLockedError extends Error {
  constructor() {
    super(VAULT_LOCKED_MESSAGE);
  }
}

// ─── Types ───────────────────────────────────────────────────────────

type SyncItem = { id: string; lastModified?: string; date?: string };
type VaultData = { notes: Note[]; passwords: SavedPassword[]; labels?: string[] };

interface SyncBundle extends VaultData {
  timestamp: string;
  version: string;
}

const digest = (value: string) => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, value);
async function accountKey() {
  return digest(JSON.stringify([await getSyncApiUrl(), await getSyncEmail()]));
}

async function readSavedDeviceCloudKey(scope: string): Promise<string | null> {
  if (Platform.OS === 'web') return null;
  try {
    return await SecureStore.getItemAsync('cloudKey.' + scope);
  } catch {
    return null;
  }
}

async function clearSavedDeviceCloudKey(scope: string): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    await SecureStore.deleteItemAsync?.('cloudKey.' + scope);
  } catch {
    // Ignore cleanup errors for legacy device keys.
  }
}

type ItemVersion = [string, string];
interface Baseline { labelDigest?: string; passwordBackup?: boolean; checksum: string; notes: ItemVersion[]; passwords: ItemVersion[]; fingerprint: string }
function version(item: SyncItem) {
  return item.lastModified || item.date || '';
}
async function readBaseline(): Promise<Baseline | null> {
  return JSON.parse(await AsyncStorage.getItem('syncBase.' + await accountKey()) || 'null');
}
async function saveBaseline(checksum: string, { notes, passwords, labels }: VaultData, fingerprint: string, passwordBackup: boolean) {
  await AsyncStorage.setItem('syncBase.' + await accountKey(), JSON.stringify({
    labelDigest: await digest(JSON.stringify(labels ?? [])),
    passwordBackup, checksum, notes: notes.map(n => [n.id, version(n)]), passwords: passwords.map(p => [p.id, version(p)]), fingerprint
  }));
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
    const record = item as Record<string, unknown>;
    return Object.fromEntries(Object.keys(record).sort().map(key => [key, record[key]]));
  });
}

function vaultFingerprint({ notes, passwords, labels }: VaultData) {
  const byId = (a: SyncItem, b: SyncItem) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  return digest(canonicalJson([[...notes].sort(byId), [...passwords].sort(byId), labels ?? []]));
}

function isVaultList<T extends SyncItem>(value: unknown): value is T[] {
  return Array.isArray(value) && value.every(item => typeof item?.id === 'string') &&
    new Set(value.map(item => item.id)).size === value.length;
}
async function getVaultPassphrase() {
  const encrypted = await isE2EEEnabled();
  const passphrase = getSessionPassphrase();
  if (encrypted && !passphrase) throw new VaultLockedError();
  return passphrase;
}

async function readVault() {
  const passphrase = await getVaultPassphrase();
  const raw = await AsyncStorage.multiGet([NOTES_KEY, PASSWORDS_KEY, LABELS_KEY]);
  const values = new Map(raw);
  const readList = async (key: string): Promise<unknown> => {
    const value = values.get(key);
    if (isEncryptedData(value) && !passphrase) throw new VaultLockedError();
    return JSON.parse(value && isEncryptedData(value) ? await decrypt(value, passphrase!) : value ?? '[]');
  };
  const [notes, passwords] = await Promise.all([readList(NOTES_KEY), readList(PASSWORDS_KEY)]);
  if (!isVaultList<Note>(notes) || !isVaultList<SavedPassword>(passwords)) throw new Error('Invalid vault data.');
  return { notes, passwords, labels: normalizeLabels(await readList(LABELS_KEY)), raw };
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
  error?: string;
}

interface PullResponse {
  data: string;
  checksum: string;
  updatedAt: string;
  sizeBytes: number;
}

// ─── API Helpers ─────────────────────────────────────────────────────

class SyncHttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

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

let refreshAuthPromise: Promise<string> | null = null;

async function refreshAuthToken(): Promise<string> {
  if (refreshAuthPromise) return refreshAuthPromise;
  refreshAuthPromise = (async () => {
    const [email, password] = await Promise.all([getSyncEmail(), getSyncSessionPassword()]);
    if (!email || !password) {
      throw new SyncHttpError(401, 'Session expired. Please log in again.');
    }
    try {
      const auth = await apiRequest<AuthResponse>('/api/auth/login', {
        method: 'POST',
        body: { email: email.toLowerCase().trim(), password },
        retryAuth: false,
      });
      await setAuthToken(auth.token);
      return auth.token;
    } catch (err) {
      if (err instanceof SyncHttpError && err.status === 401) {
        await logout();
        throw new SyncHttpError(401, 'Session expired. Please log in again.');
      }
      throw err;
    }
  })().finally(() => {
    refreshAuthPromise = null;
  });
  return refreshAuthPromise;
}

async function apiRequest<T>(
  endpoint: string,
  options: {
    method?: string;
    body?: any;
    requireAuth?: boolean;
    retryAuth?: boolean;
  } = {}
): Promise<T> {
  const { method = 'GET', body, requireAuth = false, retryAuth = true } = options;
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

  // Read as text first to avoid JSON parse crashes on HTML error pages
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
    if (response.status === 401 && requireAuth && retryAuth) {
      await refreshAuthToken();
      return apiRequest<T>(endpoint, { method, body, requireAuth, retryAuth: false });
    }
    throw new SyncHttpError(response.status, data.error || `Request failed with status ${response.status}`);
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
    clearCloudKey();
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
    clearCloudKey();
    await setSyncSessionPassword(password);

    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

export async function logout(): Promise<void> {
  try {
    const email = await getSyncEmail();
    if (email) {
      const scope = await accountKey();
      await AsyncStorage.removeItem('syncBase.' + scope);
    }
  } catch {
    // Best-effort baseline cleanup before clearing session data.
  }
  clearCloudKey();
  await clearAllSyncData();
}

// ─── Sync Functions ──────────────────────────────────────────────────

/**
 * Push local notes + passwords to the cloud (encrypted).
 * Older backups are upgraded after successful authentication.
 */
let syncBusy = false;
async function runExclusive<T extends { success: boolean; error?: string }>(action: () => Promise<T>): Promise<T | {success: false; error: string}> {
  if (syncBusy) return {success: false, error: 'Another sync is in progress.'};
  syncBusy = true;
  try { return await action(); }
  finally { syncBusy = false; }
}

type CloudSnapshot = { checksum: string; vault: VaultData; requiresUpgrade: boolean };

async function downloadSnapshot(password: string): Promise<CloudSnapshot | null> {
  let response: PullResponse;
  try {
    response = await apiRequest<PullResponse>('/api/sync/pull', { method: 'POST', requireAuth: true });
  } catch (error) {
    if (error instanceof SyncHttpError && error.status === 404) return null;
    throw error;
  }

  if (await digest(response.data) !== response.checksum) {
    throw new Error('Data integrity check failed — data may be corrupted');
  }

  let plaintext: string;
  let requiresUpgrade = false;
  if (response.data.startsWith('cloud:v2:')) {
    const bytes = cloudBackupBytes(response.data);
    requiresUpgrade = !isPasswordBackup(bytes);
    let compressed: Uint8Array;
    if (requiresUpgrade) {
      const savedDeviceKey = await readSavedDeviceCloudKey(await accountKey());
      if (!savedDeviceKey || !/^[a-f0-9]{64}$/i.test(savedDeviceKey)) {
        throw new Error('This cloud backup uses an older format that cannot be opened with your password. Delete Cloud Data and sync again.');
      }
      try {
        const key = await Crypto.AESEncryptionKey.import(savedDeviceKey.toLowerCase(), 'hex');
        compressed = await Crypto.aesDecryptAsync(Crypto.AESSealedData.fromCombined(bytes), key);
      } catch {
        throw new Error('This cloud backup uses an older format that cannot be opened with your password. Delete Cloud Data and sync again.');
      }
    } else {
      try {
        compressed = await openPasswordBackup(bytes, password);
      } catch {
        throw new Error('Could not open this backup. Sign in with the password used to create it.');
      }
    }
    try {
      plaintext = new TextDecoder().decode(gunzipSync(compressed));
    } catch {
      throw new Error('The backup opened but its compressed data could not be read.');
    }
  } else if (isEncryptedData(response.data)) {
    try {
      plaintext = await decrypt(response.data, password);
    } catch {
      throw new Error('This older backup could not be opened with your cloud account password.');
    }
  } else {
    throw new Error('This cloud backup format is unsupported.');
  }
  const vault = JSON.parse(plaintext);
  if (!isVaultList<Note>(vault?.notes) || !isVaultList<SavedPassword>(vault?.passwords)) {
    throw new Error('Invalid cloud backup. Sync stopped.');
  }
  if (vault.labels !== undefined) vault.labels = normalizeLabels(vault.labels);
  return { checksum: response.checksum, vault, requiresUpgrade };
}

function mergeItems<T extends SyncItem>(local: T[], cloud: T[], previous: ItemVersion[] = []) {
  const previousVersions = new Map(previous);
  const remainingCloud = new Map(cloud.map(item => [item.id, item]));
  const items: T[] = [];
  let changed = false;
  let updatedFromCloud = 0;
  let keptLocal = 0;
  let newFromCloud = 0;

  for (const item of local) {
    const remote = remainingCloud.get(item.id);
    remainingCloud.delete(item.id);
    if (!remote) {
      if (previousVersions.get(item.id) === version(item)) {
        changed = true;
      } else {
        items.push(item);
        keptLocal++;
      }
    } else if (canonicalJson(item) === canonicalJson(remote)) {
      items.push(item);
    } else if ((Date.parse(version(remote)) || 0) >= (Date.parse(version(item)) || 0)) {
      items.push(remote);
      changed = true;
      updatedFromCloud++;
    } else {
      items.push(item);
      keptLocal++;
    }
  }

  for (const item of remainingCloud.values()) {
    if (previousVersions.get(item.id) === version(item)) continue;
    items.push(item);
    changed = true;
    newFromCloud++;
  }
  return { items: changed ? items : local, updatedFromCloud, keptLocal, newFromCloud };
}

async function mergeIntoLocalVault(
  cloud: VaultData,
  baseline: Baseline | null,
  local: Awaited<ReturnType<typeof readVault>>,
) {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) local = await readVault();
    const notes = mergeItems(local.notes, cloud.notes, baseline?.notes);
    const passwords = mergeItems(local.passwords, cloud.passwords, baseline?.passwords);
    const notesChanged = notes.items !== local.notes;
    const passwordsChanged = passwords.items !== local.passwords;
    // Follow the side that edited the catalog. On concurrent edits or
    // additive restore, keep remote order and append local-only labels.
    let labels = local.labels;
    if (cloud.labels !== undefined) {
      const previous = baseline?.labelDigest;
      if (previous !== await digest(JSON.stringify(cloud.labels))) {
        labels = previous === await digest(JSON.stringify(local.labels))
          ? cloud.labels
          : normalizeLabels([...cloud.labels, ...local.labels]);
      }
    }
    const labelsChanged = JSON.stringify(labels) !== JSON.stringify(local.labels);
    if (notesChanged || passwordsChanged || labelsChanged) {
      const applied = await applyVaultChanges({
        labels: labelsChanged ? labels : undefined,
        notes: notesChanged ? notes.items : undefined,
        passwords: passwordsChanged ? passwords.items : undefined,
      }, local.raw);
      if (!applied) continue;
    }
    return {
      vault: { labels, notes: notes.items, passwords: passwords.items },
      mergeStats: {
        totalNotes: notes.items.length,
        updatedFromCloud: notes.updatedFromCloud,
        keptLocal: notes.keptLocal,
        newFromCloud: notes.newFromCloud,
      },
    };
  }
  throw new Error('Local data changed during sync. Try again.');
}

async function rememberCloudSnapshot(
  snapshot: CloudSnapshot,
  baseline: Baseline | null,
) {
  const fingerprint = await vaultFingerprint(snapshot.vault);
  if (baseline?.checksum !== snapshot.checksum || baseline.fingerprint !== fingerprint || baseline.passwordBackup !== !snapshot.requiresUpgrade) {
    await saveBaseline(snapshot.checksum, snapshot.vault, fingerprint, !snapshot.requiresUpgrade);
  }
  return fingerprint;
}

async function writeSnapshot(vault: VaultData, password: string, previous: string | null) {
  const bundle: SyncBundle = {
    labels: vault.labels,
    notes: vault.notes,
    passwords: vault.passwords,
    timestamp: new Date().toISOString(),
    version: '1.0',
  };
  const compressed = gzipSync(new TextEncoder().encode(JSON.stringify(bundle)));
  const data = await sealCloudBackup(compressed, password);
  const checksum = await digest(data);
  await apiRequest('/api/sync/v2/push', {
    method: 'POST',
    body: { data, checksum, previous },
    requireAuth: true,
  });
  return checksum;
}

export interface MergeStats {
  totalNotes: number;
  updatedFromCloud: number;
  keptLocal: number;
  newFromCloud: number;
}

export type SyncResult = {
  success: boolean;
  error?: string;
  mergeStats?: MergeStats;
};

export function pushToCloud(): Promise<SyncResult> {
  return runExclusive(uploadSnapshot);
}

function syncFailure(error: unknown): SyncResult {
  const message = error instanceof Error ? error.message : 'Cloud sync failed.';
  return { success: false, error: message };
}

async function uploadSnapshot(): Promise<SyncResult> {
  try {
    const password = await getSyncSessionPassword();
    if (!password) return { success: false, error: 'Please log in again to sync' };

    for (let attempt = 0; attempt < 3; attempt++) {
      const local = await readVault();
      const baseline = await readBaseline();
      const status = await apiRequest<SyncStatusResponse>('/api/sync/status', { requireAuth: true });
      const localFingerprint = await vaultFingerprint(local);
      if (status.exists && baseline?.passwordBackup && baseline.checksum === status.checksum && baseline.fingerprint === localFingerprint) {
        await setLastSyncTime(new Date().toISOString());
        return {
          success: true,
          mergeStats: { totalNotes: local.notes.length, updatedFromCloud: 0, keptLocal: 0, newFromCloud: 0 },
        };
      }

      const cloud = status.exists ? await downloadSnapshot(password) : null;
      const mergedResult = cloud ? await mergeIntoLocalVault(cloud.vault, baseline, local) : null;
      const merged = mergedResult ? mergedResult.vault : local;
      const mergeStats: MergeStats = mergedResult
        ? mergedResult.mergeStats
        : { totalNotes: local.notes.length, updatedFromCloud: 0, keptLocal: local.notes.length, newFromCloud: 0 };
      const fingerprint = cloud ? await vaultFingerprint(merged) : localFingerprint;
      const cloudFingerprint = cloud ? await rememberCloudSnapshot(cloud, baseline) : null;
      if (!cloud?.requiresUpgrade && fingerprint === cloudFingerprint) {
        await setLastSyncTime(new Date().toISOString());
        return { success: true, mergeStats };
      }

      let checksum: string;
      try {
        checksum = await writeSnapshot(merged, password, cloud?.checksum ?? null);
      } catch (error) {
        if (error instanceof SyncHttpError && error.status === 409) continue;
        throw error;
      }

      if (cloud?.requiresUpgrade) {
        await clearSavedDeviceCloudKey(await accountKey());
      }
      await saveBaseline(checksum, merged, fingerprint, true);
      await setLastSyncTime(new Date().toISOString());
      return { success: true, mergeStats };
    }
    return { success: false, error: 'Cloud data kept changing during sync. Try again.' };
  } catch (err) {
    return syncFailure(err);
  }
}

export function pullFromCloud(): Promise<SyncResult> {
  return runExclusive(restoreSnapshot);
}

async function restoreSnapshot(): Promise<SyncResult> {
  try {
    const password = await getSyncSessionPassword();
    if (!password) return { success: false, error: 'Please log in again to sync' };

    await getVaultPassphrase();
    const cloud = await downloadSnapshot(password);
    if (!cloud) return { success: false, error: 'No cloud data found.' };

    const baseline = await readBaseline();
    if (cloud.requiresUpgrade) {
      // Re-encrypt only the remote data. Restore must never upload local-only items.
      cloud.checksum = await writeSnapshot(cloud.vault, password, cloud.checksum);
      cloud.requiresUpgrade = false;
      await clearSavedDeviceCloudKey(await accountKey());
    }
    // An explicit restore adds missing items, including ones deleted on this device.
    const { mergeStats } = await mergeIntoLocalVault(cloud.vault, null, await readVault());
    await rememberCloudSnapshot(cloud, baseline);
    await setLastSyncTime(new Date().toISOString());
    return { success: true, mergeStats };
  } catch (err) {
    return syncFailure(err);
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
  } catch (err) {
    return {
      exists: false,
      error: err instanceof Error ? err.message : 'Unable to reach sync server.',
    };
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
    const scope = await accountKey();
    await setAutoSyncEnabled(false);
    await AsyncStorage.removeItem('syncBase.' + scope);
    await clearSavedDeviceCloudKey(scope);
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
    await getVaultPassphrase();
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

    if (syncBusy) return;
    const result = await pushToCloud();
    if (result.success) {
      console.log('✅ Auto-sync completed');
    } else if (result.error !== VAULT_LOCKED_MESSAGE) {
      console.warn('⚠️ Auto-sync failed:', result.error);
    }
  } catch (err) {
    if (!(err instanceof VaultLockedError)) console.warn('Auto-sync error:', err);
  }
}

/**
 * Start listening for foreground events, and check whether sync is due now.
 */
export function startAutoSync(): Promise<void> {
  if (!_appStateSubscription) {
    _appStateSubscription = AppState.addEventListener('change', (state: AppStateStatus) => {
      if (state === 'active') void handleAutoSync();
    });
  }
  return handleAutoSync();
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
