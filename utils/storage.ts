import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import {
  encrypt, decrypt,
  isEncryptedData, hashPassphrase, verifyPassphraseHash,
  clearSessionKey,
} from './encryption';

const NOTES_KEY = '@notes_v1';
const PASSWORDS_KEY = 'saved_passwords';
export const LABELS_KEY = '@note_labels_v1';
const VAULT_DATA_KEYS = [NOTES_KEY, PASSWORDS_KEY, LABELS_KEY];
const E2EE_ENABLED_KEY = '@e2ee_enabled';
const E2EE_PASSPHRASE_HASH_KEY = '@e2ee_passphrase_hash';
const E2EE_FAST_VERIFIER_KEY = 'e2ee_fast_verifier';

let idSequence = 0;
export function generateId(): string {
  try {
    return Crypto.randomUUID();
  } catch {
    return Date.now().toString(36) + '-' + (++idSequence).toString(36) + '-' + Math.random().toString(36).slice(2);
  }
}

export interface TodoItem {
  id: string;
  text: string;
  completed: boolean;
}

export interface Note {
  id: string;
  title: string;
  content: string;
  date: string;
  color: string;
  lastModified: string;
  labels?: string[];
  tasks?: TodoItem[];
  pinned?: boolean;
  archived?: boolean;
  isPasswordProtected?: boolean;
  password?: string;
  passwordHint?: string;
}

export interface SavedPassword {
  id: string;
  title: string;
  password: string;
  date: string;
  noteId?: string;
  category?: string;
  lastModified?: string;
}

// ─── Session key (in-memory only — never persisted) ──────────────────
let _sessionPassphrase: string | null = null;

// ─── In-memory notes cache ──────────────────────────────────────────
// Avoids decrypting the entire blob from AsyncStorage on every read.
// The cache is populated on first load and kept in sync by all writes.
let _notesCache: Note[] | null = null;

// Same for passwords
let _passwordsCache: SavedPassword[] | null = null;

export function setSessionPassphrase(passphrase: string) {
  _sessionPassphrase = passphrase;
  // Invalidate caches when passphrase changes
  _notesCache = null;
  _passwordsCache = null;
}

export function getSessionPassphrase(): string | null {
  return _sessionPassphrase;
}

export function clearSessionPassphrase() {
  _sessionPassphrase = null;
  _notesCache = null;
  _passwordsCache = null;
  clearSessionKey();
}

// ─── E2EE status helpers ─────────────────────────────────────────────

interface FastVerifierRecord {
  binding: string;
  salt: string;
  digest: string;
}

const sha256 = (value: string) =>
  Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, value);

async function fastCheckDigest(salt: string, passphrase: string) {
  return sha256(`e2ee-fast:${salt}:${passphrase}`);
}

async function saveFastVerifier(passphrase: string, storedHash: string): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    const saltBytes = Crypto.getRandomBytes(16);
    const salt = Array.from(saltBytes, b => b.toString(16).padStart(2, '0')).join('');
    const record: FastVerifierRecord = {
      binding: await sha256(storedHash),
      salt,
      digest: await fastCheckDigest(salt, passphrase),
    };
    await SecureStore.setItemAsync(E2EE_FAST_VERIFIER_KEY, JSON.stringify(record));
  } catch {
    // Non-fatal: slower cryptographic verifier in AsyncStorage remains authoritative.
  }
}

async function checkFastVerifier(passphrase: string, storedHash: string): Promise<'match' | 'mismatch' | 'unavailable'> {
  if (Platform.OS === 'web') return 'unavailable';
  try {
    const raw = await SecureStore.getItemAsync(E2EE_FAST_VERIFIER_KEY);
    if (!raw) return 'unavailable';
    const record = JSON.parse(raw) as Partial<FastVerifierRecord>;
    if (!record?.binding || !record?.salt || !record?.digest) return 'unavailable';
    if (record.binding !== await sha256(storedHash)) return 'unavailable';
    return (await fastCheckDigest(record.salt, passphrase)) === record.digest ? 'match' : 'mismatch';
  } catch {
    return 'unavailable';
  }
}

async function clearFastVerifier(): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    await SecureStore.deleteItemAsync?.(E2EE_FAST_VERIFIER_KEY);
  } catch {
    // Ignore SecureStore cleanup errors.
  }
}

export async function isE2EEEnabled(): Promise<boolean> {
  const val = await AsyncStorage.getItem(E2EE_ENABLED_KEY);
  return val === 'true';
}

export async function isVaultLocked() {
  return await isE2EEEnabled() && !getSessionPassphrase();
}

export async function verifyE2EEPassphrase(passphrase: string): Promise<boolean> {
  const storedHash = await AsyncStorage.getItem(E2EE_PASSPHRASE_HASH_KEY);
  if (!storedHash) return false;
  const fastCheck = await checkFastVerifier(passphrase, storedHash);
  if (fastCheck === 'mismatch') return false;
  const valid = await verifyPassphraseHash(passphrase, storedHash);
  if (valid && fastCheck === 'unavailable') {
    await saveFastVerifier(passphrase, storedHash);
  }
  return valid;
}

/**
 * Enable E2EE: store passphrase hash, encrypt all existing data.
 */
export async function setupE2EE(passphrase: string): Promise<boolean> {
  return queueNoteWrite(async () => {
    // Store passphrase hash for future verification
    const hash = await hashPassphrase(passphrase);
    const changes: [string, string][] = [[E2EE_PASSPHRASE_HASH_KEY, hash], [E2EE_ENABLED_KEY, 'true']];
    for (const [key, value] of await AsyncStorage.multiGet(VAULT_DATA_KEYS)) {
      if (value !== null) changes.push([key, await encrypt(value, passphrase)]);
    }
    await AsyncStorage.multiSet(changes);
    await saveFastVerifier(passphrase, hash);
    _sessionPassphrase = passphrase;
    // Invalidate caches — data format changed
    _notesCache = null;
    _passwordsCache = null;
    return true;
  }).catch(error => {
    console.error('Failed to setup E2EE:', error);
    return false;
  });
}

/**
 * Disable E2EE: decrypt all data, remove E2EE keys.
 */
export async function disableE2EE(passphrase: string): Promise<boolean> {
  return queueNoteWrite(async () => {
    const changes: [string, string][] = [];
    for (const [key, value] of await AsyncStorage.multiGet(VAULT_DATA_KEYS)) {
      if (value !== null && isEncryptedData(value)) changes.push([key, await decrypt(value, passphrase)]);
    }
    if (changes.length > 0) await AsyncStorage.multiSet(changes);

    await AsyncStorage.removeItem(E2EE_ENABLED_KEY);
    await AsyncStorage.removeItem(E2EE_PASSPHRASE_HASH_KEY);
    await clearFastVerifier();
    _sessionPassphrase = null;
    _notesCache = null;
    _passwordsCache = null;
    clearSessionKey();
    return true;
  }).catch(error => {
    console.error('Failed to disable E2EE:', error);
    return false;
  });
}

/**
 * Change passphrase: decrypt with old, re-encrypt with new.
 */
export async function changeE2EEPassphrase(
  oldPassphrase: string,
  newPassphrase: string
): Promise<boolean> {
  return queueNoteWrite(async () => {
    // Verify old passphrase
    const valid = await verifyE2EEPassphrase(oldPassphrase);
    if (!valid) return false;

    const newHash = await hashPassphrase(newPassphrase);
    const changes: [string, string][] = [[E2EE_PASSPHRASE_HASH_KEY, newHash]];
    for (const [key, value] of await AsyncStorage.multiGet(VAULT_DATA_KEYS)) {
      if (value === null) continue;
      const plain = isEncryptedData(value) ? await decrypt(value, oldPassphrase) : value;
      changes.push([key, await encrypt(plain, newPassphrase)]);
    }
    await AsyncStorage.multiSet(changes);
    await saveFastVerifier(newPassphrase, newHash);
    _sessionPassphrase = newPassphrase;
    _notesCache = null;
    _passwordsCache = null;
    return true;
  }).catch(error => {
    console.error('Failed to change passphrase:', error);
    return false;
  });
}

/**
 * Silently upgrade legacy e2ee:v1/v2 vault entries to fast e2ee:v3 after unlock
 * so subsequent unlocks and wrong-passphrase checks do not pay heavy KDF cost.
 */
export function upgradeVaultEncryptionIfNeeded(passphrase: string): Promise<void> {
  return queueNoteWrite(async () => {
    if (!(await isE2EEEnabled()) || _sessionPassphrase !== passphrase) return;
    const storedHash = await AsyncStorage.getItem(E2EE_PASSPHRASE_HASH_KEY);
    if (!storedHash) return;
    const entries = await AsyncStorage.multiGet(VAULT_DATA_KEYS);
    const needsHashUpgrade = !storedHash.startsWith('e2ee:v3:');
    const needsDataUpgrade = entries.some(([, value]) => value !== null && !value.startsWith('e2ee:v3:'));
    if (!needsHashUpgrade && !needsDataUpgrade) return;

    const activeHash = needsHashUpgrade ? await hashPassphrase(passphrase) : storedHash;
    const changes: [string, string][] = [];
    if (needsHashUpgrade) changes.push([E2EE_PASSPHRASE_HASH_KEY, activeHash]);
    for (const [key, value] of entries) {
      if (value === null || value.startsWith('e2ee:v3:')) continue;
      const plain = isEncryptedData(value) ? await decrypt(value, passphrase) : value;
      changes.push([key, await encrypt(plain, passphrase)]);
    }
    if (changes.length > 0) await AsyncStorage.multiSet(changes);
    if (needsHashUpgrade) await saveFastVerifier(passphrase, activeHash);
  });
}

// ─── Internal: load/save with encryption awareness ───────────────────

async function loadRawNotes(): Promise<Note[]> {
  // Return cached notes if available (avoids expensive decryption)
  if (_notesCache !== null) return _notesCache;

  const raw = await AsyncStorage.getItem(NOTES_KEY);
  if (!raw) {
    _notesCache = [];
    return [];
  }

  if (isEncryptedData(raw)) {
    if (!_sessionPassphrase) {
      console.warn('E2EE enabled but no session passphrase — returning empty');
      return [];
    }
    const decrypted = await decrypt(raw, _sessionPassphrase);
    _notesCache = JSON.parse(decrypted);
    return _notesCache!;
  }

  _notesCache = JSON.parse(raw);
  return _notesCache!;
}

async function saveRawNotes(notes: Note[]): Promise<void> {
  const encode = await getVaultEncoder();
  await AsyncStorage.setItem(NOTES_KEY, await encode(notes));
  _notesCache = notes;
}

async function getVaultEncoder() {
  const enabled = await isE2EEEnabled();
  const passphrase = getSessionPassphrase();
  if (enabled && !passphrase) throw new Error('Unlock the vault before saving.');
  return (value: unknown) => enabled && passphrase ? encrypt(JSON.stringify(value), passphrase) : JSON.stringify(value);
}

let pendingNoteWrite: Promise<unknown> = Promise.resolve();

function queueNoteWrite<T>(operation: () => Promise<T>): Promise<T> {
  const write = pendingNoteWrite.then(operation);
  pendingNoteWrite = write.catch(() => undefined);
  return write;
}

export async function loadRawPasswords(): Promise<SavedPassword[]> {
  // Return cached passwords if available
  if (_passwordsCache !== null) return _passwordsCache;

  const raw = await AsyncStorage.getItem(PASSWORDS_KEY);
  if (!raw) {
    _passwordsCache = [];
    return [];
  }

  if (isEncryptedData(raw)) {
    if (!_sessionPassphrase) {
      console.warn('E2EE enabled but no session passphrase — returning empty');
      return [];
    }
    const decrypted = await decrypt(raw, _sessionPassphrase);
    _passwordsCache = JSON.parse(decrypted);
    return _passwordsCache!;
  }

  _passwordsCache = JSON.parse(raw);
  return _passwordsCache!;
}

async function writeRawPasswords(passwords: SavedPassword[]): Promise<void> {
  const encode = await getVaultEncoder();
  await AsyncStorage.setItem(PASSWORDS_KEY, await encode(passwords));
  _passwordsCache = passwords;
}

export function updateSavedPasswords(update: (current: SavedPassword[]) => SavedPassword[]): Promise<SavedPassword[]> {
  return queueNoteWrite(async () => {
    const current = await loadRawPasswords();
    const passwords = update(current);
    if (passwords !== current) await writeRawPasswords(passwords);
    return passwords;
  });
}

// ─── Notes change listener ───────────────────────────────────────────

let notesChangeCallback: ((notes: Note[]) => void) | null = null;

export function setNotesChangeListener(callback: (notes: Note[]) => void) {
  notesChangeCallback = callback;
}

export function removeNotesChangeListener() {
  notesChangeCallback = null;
}

/**
 * Invalidate in-memory caches to force a fresh re-read from storage.
 */
export function invalidateNotesCache(): void {
  _notesCache = null;
  _passwordsCache = null;
}

/**
 * Completely replace notes and passwords (e.g. from restore or cloud pull).
 * Updates memory cache, persists to storage (with encryption if E2EE is enabled),
 * and immediately notifies all UI listeners with the new notes.
 */
export async function replaceAllNotesAndPasswords(
  notes: Note[],
  passwords: SavedPassword[] = []
): Promise<void> {
  await applyVaultChanges({ notes, passwords });
}

export function applyVaultChanges(
  { notes, passwords, labels }: { notes?: Note[]; passwords?: SavedPassword[]; labels?: string[] },
  expectedRaw?: readonly (readonly [string, string | null])[],
): Promise<boolean> {
  return queueNoteWrite(async () => {
    const encode = await getVaultEncoder();
    const writes: [string, string][] = [];
    if (notes !== undefined) writes.push([NOTES_KEY, await encode(notes)]);
    if (passwords !== undefined) writes.push([PASSWORDS_KEY, await encode(passwords)]);
    if (labels !== undefined) writes.push([LABELS_KEY, await encode(labels)]);
    if (expectedRaw) {
      const current = new Map(await AsyncStorage.multiGet(VAULT_DATA_KEYS));
      if (expectedRaw.some(([key, value]) => current.get(key) !== value)) return false;
    }
    if (writes.length > 0) await AsyncStorage.multiSet(writes);
    if (passwords !== undefined) _passwordsCache = [...passwords];
    if (notes !== undefined) {
      _notesCache = [...notes];
      notesChangeCallback?.(notes.filter(n => !n.archived));
    } else if (labels !== undefined && notesChangeCallback) {
      await notifyNotesChanged();
    }
    return true;
  });
}

/**
 * Reload notes from storage and notify the UI.
 * Used after backup restore to trigger auto-refresh.
 */
export async function notifyNotesChanged(): Promise<void> {
  try {
    _notesCache = null;
    _passwordsCache = null;
    const notes = await loadRawNotes();
    // Filter out archived notes so the home screen only shows active notes
    notesChangeCallback?.(notes.filter(n => !n.archived));
  } catch (error) {
    console.error('Error notifying notes changed:', error);
  }
}

// ─── Public CRUD (unchanged API, now E2EE-aware internally) ──────────

export async function saveNote(note: Note) {
  return queueNoteWrite(async () => {
    const existingNotes = await loadRawNotes();
    const updatedNotes = [note, ...existingNotes];
    await saveRawNotes(updatedNotes);

    notesChangeCallback?.(updatedNotes.filter(n => !n.archived));
    return true;
  }).catch(error => {
    console.error('Error saving note:', error);
    return false;
  });
}

export async function loadNotes(): Promise<Note[]> {
  try {
    const notes = await loadRawNotes();
    // Filter out archived notes from the main view
    const activeNotes = notes.filter(n => !n.archived);
    console.log('Notes loaded:', activeNotes.length);
    return activeNotes;
  } catch (error) {
    console.error('Error loading notes:', error);
    return [];
  }
}

/**
 * Load ALL notes including archived ones.
 * Used by detail screens that need to find a note by ID regardless of archive status.
 */
export async function loadAllNotes(): Promise<Note[]> {
  try {
    const notes = await loadRawNotes();
    return notes;
  } catch (error) {
    console.error('Error loading all notes:', error);
    return [];
  }
}

const normalizeLabelName = (name: string) => name.trim().replace(/\s+/g, ' ').normalize('NFC');
export const noteLabelKey = (name: string) => normalizeLabelName(name).toLowerCase();

export function normalizeLabels(value: unknown): string[] {
  if (!Array.isArray(value)) throw new Error('Invalid label list.');
  const labels = new Map<string, string>();
  for (const label of value) {
    if (typeof label !== 'string' || !label.trim()) throw new Error('Invalid label.');
    const key = noteLabelKey(label);
    if (!labels.has(key)) labels.set(key, normalizeLabelName(label));
  }
  return [...labels.values()];
}

export async function loadNoteLabelCatalog(): Promise<string[]> {
  const raw = await AsyncStorage.getItem(LABELS_KEY);
  if (!raw) return [];
  if (!isEncryptedData(raw)) return JSON.parse(raw);
  if (!_sessionPassphrase) throw new Error('Unlock the vault before accessing labels.');
  return JSON.parse(await decrypt(raw, _sessionPassphrase));
}

export async function loadNoteLabels(): Promise<string[]> {
  const [saved, notes] = await Promise.all([loadNoteLabelCatalog(), loadRawNotes()]);
  const labels = new Map(saved.map(label => [noteLabelKey(label), label]));
  for (const note of notes) {
    if (note.isPasswordProtected) continue;
    for (const label of note.labels ?? []) {
      const key = noteLabelKey(label);
      if (!labels.has(key)) labels.set(key, label);
    }
  }
  return [...labels.values()];
}

export function createNoteLabel(name: string): Promise<string> {
  return queueNoteWrite(async () => {
    const label = normalizeLabelName(name);
    if (!label || label.length > 40) throw new Error('Enter a label name with 1 to 40 characters.');

    const saved = await loadNoteLabelCatalog();
    const key = noteLabelKey(label);
    const existing = saved.find(item => noteLabelKey(item) === key);
    if (existing) return existing;

    const encode = await getVaultEncoder();
    await AsyncStorage.setItem(LABELS_KEY, await encode([...saved, label]));
    return label;
  });
}

export function moveNoteLabel(name: string, direction: -1 | 1): Promise<string[]> {
  return queueNoteWrite(async () => {
    const labels = await loadNoteLabels();
    const key = noteLabelKey(name);
    const index = labels.findIndex(label => noteLabelKey(label) === key);
    const destination = index + direction;
    if (index === -1 || destination < 0 || destination >= labels.length) return labels;

    [labels[index], labels[destination]] = [labels[destination], labels[index]];
    const encode = await getVaultEncoder();
    await AsyncStorage.setItem(LABELS_KEY, await encode(labels));
    return labels;
  });
}

export function deleteNoteLabel(name: string): Promise<string[]> {
  return queueNoteWrite(async () => {
    const encode = await getVaultEncoder();
    const [catalog, notes] = await Promise.all([loadNoteLabelCatalog(), loadRawNotes()]);
    const key = noteLabelKey(name);
    const labels = catalog.filter(label => noteLabelKey(label) !== key);
    const lastModified = new Date().toISOString();
    let notesChanged = false;
    const updatedNotes = notes.map(note => {
      const remaining = note.labels?.filter(label => noteLabelKey(label) !== key);
      if (remaining?.length === note.labels?.length) return note;
      notesChanged = true;
      return { ...note, labels: remaining, lastModified };
    });

    const changes: [string, string][] = [[LABELS_KEY, await encode(labels)]];
    if (notesChanged) changes.push([NOTES_KEY, await encode(updatedNotes)]);
    await AsyncStorage.multiSet(changes);
    if (notesChanged) {
      _notesCache = updatedNotes;
      notesChangeCallback?.(updatedNotes.filter(note => !note.archived));
    }
    return labels;
  });
}

export async function deleteNote(id: string): Promise<boolean> {
  return deleteNotes([id]);
}

export async function deleteNotes(ids: string[]): Promise<boolean> {
  return queueNoteWrite(async () => {
    if (ids.length === 0) return true;
    const selected = new Set(ids);
    const notes = await loadRawNotes();
    const updatedNotes = notes.filter(note => !selected.has(note.id));
    await saveRawNotes(updatedNotes);
    // Remove linked note passwords from the password manager
    const passwords = await loadRawPasswords();
    if (passwords.length > 0) {
      const filteredPasswords = passwords.filter(p => !p.noteId || !selected.has(p.noteId));
      if (filteredPasswords.length !== passwords.length) await writeRawPasswords(filteredPasswords);
    }
    console.log('Notes deleted:', ids);
    notesChangeCallback?.(updatedNotes.filter(n => !n.archived));
    return true;
  }).catch(error => {
    console.error('Error deleting notes:', error);
    return false;
  });
}

export function matchesNoteSearch(note: Note, search: string): boolean {
  if (note.title.toLowerCase().includes(search)) return true;
  if (note.isPasswordProtected) return false;
  return note.content.toLowerCase().includes(search) ||
    !!note.tasks?.some(task => task.text.toLowerCase().includes(search));
}

export async function updateNote(updatedNote: Note): Promise<boolean> {
  return queueNoteWrite(async () => {
    const notes = await loadRawNotes();
    const updatedNotes = notes.map(note =>
      note.id === updatedNote.id ? updatedNote : note
    );
    const renamed = updatedNote.isPasswordProtected &&
      notes.some(note => note.id === updatedNote.id && note.title !== updatedNote.title);
    const passwords = renamed ? await loadRawPasswords() : [];
    if (passwords.some(item => item.noteId === updatedNote.id)) {
      const updatedPasswords = passwords.map(item => item.noteId === updatedNote.id
        ? { ...item, title: updatedNote.title, lastModified: updatedNote.lastModified } : item);
      const encode = await getVaultEncoder();
      await AsyncStorage.multiSet([
        [NOTES_KEY, await encode(updatedNotes)],
        [PASSWORDS_KEY, await encode(updatedPasswords)],
      ]);
      _notesCache = updatedNotes;
      _passwordsCache = updatedPasswords;
    } else {
      await saveRawNotes(updatedNotes);
    }
    console.log('Note updated:', updatedNote.id);
    notesChangeCallback?.(updatedNotes.filter(n => !n.archived));
    return true;
  }).catch(error => {
    console.error('Error updating note:', error);
    return false;
  });
}

export async function togglePinNote(id: string): Promise<boolean> {
  return togglePinNotes([id]);
}

export async function togglePinNotes(ids: string[]): Promise<boolean> {
  return queueNoteWrite(async () => {
    if (ids.length === 0) return true;
    const selected = new Set(ids);
    const notes = await loadRawNotes();
    const allPinned = notes.reduce((count, note) => count + (selected.has(note.id) && note.pinned ? 1 : 0), 0) === selected.size;
    const updatedNotes = notes.map(note =>
      selected.has(note.id) ? { ...note, pinned: !allPinned, lastModified: new Date().toISOString() } : note
    );
    await saveRawNotes(updatedNotes);
    notesChangeCallback?.(updatedNotes.filter(n => !n.archived));
    return true;
  }).catch(error => {
    console.error('Error toggling pin:', error);
    return false;
  });
}

// ─── Archive helpers ─────────────────────────────────────────────────

export async function archiveNotes(ids: string[]): Promise<boolean> {
  return queueNoteWrite(async () => {
    if (ids.length === 0) return true;
    const selected = new Set(ids);
    const notes = await loadRawNotes();
    const updatedNotes = notes.map(note =>
      selected.has(note.id)
        ? { ...note, archived: true, pinned: false, lastModified: new Date().toISOString() }
        : note
    );
    await saveRawNotes(updatedNotes);
    console.log('Notes archived:', ids);
    // Notify with only active notes
    notesChangeCallback?.(updatedNotes.filter(n => !n.archived));
    return true;
  }).catch(error => {
    console.error('Error archiving notes:', error);
    return false;
  });
}

export async function unarchiveNotes(ids: string[]): Promise<boolean> {
  return queueNoteWrite(async () => {
    if (ids.length === 0) return true;
    const selected = new Set(ids);
    const notes = await loadRawNotes();
    const updatedNotes = notes.map(note =>
      selected.has(note.id)
        ? { ...note, archived: false, lastModified: new Date().toISOString() }
        : note
    );
    await saveRawNotes(updatedNotes);
    console.log('Notes unarchived:', ids);
    notesChangeCallback?.(updatedNotes.filter(n => !n.archived));
    return true;
  }).catch(error => {
    console.error('Error unarchiving notes:', error);
    return false;
  });
}

export async function loadArchivedNotes(): Promise<Note[]> {
  try {
    const notes = await loadRawNotes();
    const archived = notes.filter(n => n.archived === true);
    console.log('Archived notes loaded:', archived.length);
    return archived;
  } catch (error) {
    console.error('Error loading archived notes:', error);
    return [];
  }
}

export async function upsertNotePasswordInManager(
  noteId: string,
  noteTitle: string,
  password: string
): Promise<void> {
  try {
    await updateSavedPasswords(passwords => {
      const existing = passwords.find(item => item.noteId === noteId);
      const fields = { title: noteTitle, password, date: new Date().toLocaleDateString(), lastModified: new Date().toISOString() };
      if (existing) return passwords.map(item => item === existing ? { ...item, ...fields } : item);
      return [{ id: generateId(), noteId, category: 'Note', ...fields }, ...passwords];
    });
  } catch (error) {
    console.error('Error upserting note password:', error);
  }
}

export async function deleteNotePasswordFromManager(noteId: string): Promise<void> {
  try {
    await updateSavedPasswords(passwords => {
      const filtered = passwords.filter(p => p.noteId !== noteId);
      return filtered.length === passwords.length ? passwords : filtered;
    });
  } catch (error) {
    console.error('Error deleting note password:', error);
  }
}
