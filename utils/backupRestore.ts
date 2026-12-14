import { CustomAlert as Alert } from '../components/CustomAlert';
import { File, Paths } from 'expo-file-system';
import { readAsStringAsync } from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import * as DocumentPicker from 'expo-document-picker';
import { encryptObject, decryptObject } from './encryption';
import {
  getSessionPassphrase,
  isE2EEEnabled,
  loadAllNotes,
  loadRawPasswords,
  TodoItem,
  applyVaultChanges,
  loadNoteLabelCatalog,
  normalizeLabels,
  Note,
  SavedPassword,
} from './storage';

interface BackupData {
  notes: Note[];
  passwords: SavedPassword[];
  timestamp: string;
  version: string;
  encrypted?: boolean;
  labels?: string[];
  encryptedLabels?: string;
  encryptedNotes?: string;
  encryptedPasswords?: string;
}

/**
 * Create a backup file with option to export encrypted or plaintext.
 * @param asEncrypted If true, the backup data itself is encrypted.
 */
export async function createBackup(asEncrypted: boolean = false) {
  try {
    const passphrase = getSessionPassphrase();
    const e2eeActive = await isE2EEEnabled();

    if ((e2eeActive || asEncrypted) && !passphrase) {
      Alert.alert('Vault Locked', 'Please unlock your vault before creating a backup.');
      return false;
    }

    const notesArray = await loadAllNotes();
    const passwordsArray = await loadRawPasswords();

    const labels = await loadNoteLabelCatalog();
    let backupData: BackupData;

    if (asEncrypted && passphrase) {
      // Export with encryption: encrypt the arrays
      const encNotes = await encryptObject(notesArray, passphrase);
      const encPasswords = await encryptObject(passwordsArray, passphrase);
      backupData = {
        notes: [],
        passwords: [],
        encrypted: true,
        encryptedLabels: await encryptObject(labels, passphrase),
        encryptedNotes: encNotes,
        encryptedPasswords: encPasswords,
        timestamp: new Date().toISOString(),
        version: '1.0',
      };
    } else {
      // Export as plaintext
      backupData = {
        labels,
        notes: notesArray,
        passwords: passwordsArray,
        timestamp: new Date().toISOString(),
        version: '1.0',
      };
    }

    const filename = asEncrypted ? 'notes_app_backup_encrypted.json' : 'notes_app_backup.json';
    const file = new File(Paths.document, filename);
    file.write(JSON.stringify(backupData, null, 2));

    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(file.uri, {
        mimeType: 'application/json',
        dialogTitle: 'Save your backup file',
      });
      return true;
    } else {
      Alert.alert('Error', 'Sharing is not available on this device');
      return false;
    }
  } catch (error) {
    console.error('Backup creation failed:', error);
    Alert.alert('Error', 'Failed to create backup');
    return false;
  }
}

/**
 * Safely read text from a picked file URI across all platforms (Android, iOS, Web).
 * Handles content://, file://, and sandbox restrictions.
 */
async function readPickedFileText(uri: string): Promise<string> {
  // 1. If it's a local file:// URI (produced by copyToCacheDirectory: true),
  // Expo SDK 58's new File API reads it directly and cleanly
  if (uri.startsWith('file://')) {
    try {
      return await new File(uri).text();
    } catch (fileErr) {
      console.warn('File.text() failed for file:// URI, trying fetch fallback:', fileErr);
    }
  }

  // 2. Fetch API handles content:// and file:// in React Native
  try {
    const response = await fetch(uri);
    return await response.text();
  } catch (fetchErr) {
    console.warn('fetch fallback failed, trying readAsStringAsync:', fetchErr);
  }

  // 3. Try legacy readAsStringAsync for content:// via Android ContentResolver
  try {
    return await readAsStringAsync(uri);
  } catch (legacyErr) {
    console.warn('readAsStringAsync fallback failed:', legacyErr);
  }

  // 4. Final attempt with File API
  return await new File(uri).text();
}

function validateList<T extends { id: string }>(items: T[], fields: (keyof T)[], optional: (keyof T)[] = []) {
  if (!Array.isArray(items)) throw new Error('Invalid backup list.');
  const ids = new Set<string>();
  for (const item of items) {
    if (typeof item?.id !== 'string' || !item.id.trim() || ids.has(item.id) ||
        fields.some(field => typeof item[field] !== 'string') ||
        optional.some(field => item[field] !== undefined && typeof item[field] !== 'string')) {
      throw new Error('Invalid backup entry or duplicate ID.');
    }
    ids.add(item.id);
  }
}

function validateBackup(notes: Note[], passwords?: SavedPassword[]) {
  validateList(notes, ['title', 'content', 'date'], ['lastModified', 'color', 'password', 'passwordHint']);
  for (const note of notes) {
    if ([note.isPasswordProtected, note.archived, note.pinned].some(flag => flag !== undefined && typeof flag !== 'boolean') ||
        (note.isPasswordProtected && !note.password)) throw new Error('Invalid note settings.');
    note.lastModified ||= new Date(Date.parse(note.date) || 0).toISOString();
    note.color ??= '';
    note.labels = normalizeLabels(note.labels === undefined ? [] : note.labels);
    // Absent tasks distinguish text notes from empty lists.
    if (note.tasks !== undefined) {
      validateList<TodoItem>(note.tasks, ['text']);
      if (note.tasks.some(task => typeof task.completed !== 'boolean')) throw new Error('Invalid task.');
    }
  }
  if (passwords !== undefined) {
    validateList(passwords, ['title', 'password', 'date'], ['noteId', 'category', 'lastModified']);
    for (const item of passwords) item.lastModified ||= new Date(Date.parse(item.date) || 0).toISOString();
  }
}

/**
 * Restore from a backup file. Supports:
 * - Full backup format { notes: [...], passwords: [...] }
 * - Direct note array format [ { id, title, content, ... } ]
 * - Encrypted backup format { encrypted: true, encryptedNotes: "...", ... }
 * - Encrypted export format { encrypted: true, data: "..." }
 *
 * @param passphrase Optional passphrase to decrypt an encrypted backup.
 */
export async function restoreFromBackup(passphrase?: string) {
  try {
    if (await isE2EEEnabled() && !getSessionPassphrase()) {
      Alert.alert('Vault Locked', 'Unlock your vault before restoring a backup.');
      return false;
    }
    const result = await DocumentPicker.getDocumentAsync({
      type: 'application/json',
      copyToCacheDirectory: true,
    });

    if (result.canceled || !result.assets || result.assets.length === 0) return false;

    const fileContent = await readPickedFileText(result.assets[0].uri);
    let parsed: any;
    try {
      parsed = JSON.parse(fileContent);
    } catch {
      throw new Error('Selected file is not valid JSON.');
    }

    if (!parsed || typeof parsed !== 'object' ||
        (parsed.encrypted !== undefined && typeof parsed.encrypted !== 'boolean') ||
        (!parsed.encrypted && ('encryptedNotes' in parsed || 'encryptedPasswords' in parsed || 'encryptedLabels' in parsed))) {
      throw new Error('Invalid backup format.');
    }
    let labels: unknown;
    let notesArray: Note[] = [];
    let passwordsArray: SavedPassword[] | undefined;

    // Format 1: Direct array of notes [ { id, title, ... } ]
    if (Array.isArray(parsed)) {
      notesArray = parsed;
    }
    // Format 2: Encrypted export format { encrypted: true, data: "..." }
    else if (parsed.encrypted && typeof parsed.data === 'string') {
      const pw = passphrase || getSessionPassphrase();
      if (!pw) {
        Alert.alert('Passphrase Required', 'This export is encrypted. Please enter your E2EE passphrase.');
        return 'needs_passphrase';
      }
      try {
        notesArray = await decryptObject<Note[]>(parsed.data, pw);
      } catch {
        Alert.alert('Decryption Failed', 'Wrong passphrase or corrupted backup.');
        return false;
      }
    }
    // Format 3: Encrypted full backup { encrypted: true, encryptedNotes: "...", ... }
    else if (parsed.encrypted && parsed.encryptedNotes) {
      const pw = passphrase || getSessionPassphrase();
      if (!pw) {
        Alert.alert('Passphrase Required', 'This backup is encrypted. Please enter your E2EE passphrase to restore it.');
        return 'needs_passphrase';
      }
      try {
        notesArray = await decryptObject<Note[]>(parsed.encryptedNotes, pw);
        if (parsed.encryptedLabels !== undefined) labels = await decryptObject(parsed.encryptedLabels, pw);
        if (parsed.encryptedPasswords !== undefined) {
          passwordsArray = await decryptObject<SavedPassword[]>(parsed.encryptedPasswords, pw);
        }
      } catch {
        Alert.alert('Decryption Failed', 'Wrong passphrase or corrupted backup.');
        return false;
      }
    }
    // Format 4: Standard full backup { notes: [...], passwords: [...] }
    else if (!parsed.encrypted && Array.isArray(parsed.notes)) {
      notesArray = parsed.notes;
      labels = parsed.labels;
      passwordsArray = parsed.passwords;
    }
    else {
      throw new Error('Unrecognized backup format.');
    }

    // Leave missing collections untouched, including concurrent password edits.
    validateBackup(notesArray, passwordsArray);
    await applyVaultChanges({ notes: notesArray, passwords: passwordsArray, labels: labels === undefined ? undefined : normalizeLabels(labels) });

    Alert.alert('Success', `Backup restored successfully (${notesArray.length} note${notesArray.length === 1 ? '' : 's'})`);
    return true;
  } catch (error: any) {
    // Avoid logging potentially sensitive file contents.
    Alert.alert('Error', error?.message || 'Failed to restore backup');
    return false;
  }
}
