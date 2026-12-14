const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { webcrypto, randomBytes, createHash } = require('node:crypto');
const { gzipSync, gunzipSync } = require('fflate');
const ts = require('typescript');
const legacy = 'e2ee:v1:PVLsaGRPMhcyFIzbp1TeiA==:ef8fc96dd989ffd5173f0c56ed4fd69dbd330f7d17c641cce3d7fa754d2418c7:BvILoxSBzgzVZIf7vFhKn+ES/kBH/3WAgjSslSSIQ/D7WTuNl+aKx6/gBSEkVwuxiU6byLbpLip77KUm0kNT7yNE02Y=';
const hash = value => createHash('sha256').update(value).digest('hex');
let aesDecryptCalls = 0;
const expo = {
  randomUUID: () => { throw new Error('Unavailable'); },
  CryptoDigestAlgorithm: { SHA256: 'sha256' },
  getRandomBytes: randomBytes,
  digestStringAsync: async (_, s) => hash(s),
  AESEncryptionKey: { import: async (key, enc) => webcrypto.subtle.importKey('raw', Buffer.from(key, enc), 'AES-GCM', false, ['encrypt','decrypt']) },
  AESSealedData: { fromCombined: value => Buffer.from(value, 'base64') },
  async aesEncryptAsync(value, key) {
    const iv = randomBytes(12);
    const sealed = await webcrypto.subtle.encrypt({name:'AES-GCM', iv}, key, value);
    return {combined: async () => Buffer.concat([iv, Buffer.from(sealed)]).toString('base64')};
  },
  async aesDecryptAsync(value, key) {
    aesDecryptCalls++;
    return new Uint8Array(await webcrypto.subtle.decrypt({name:'AES-GCM', iv:value.subarray(0,12)}, key, value.subarray(12)));
  }
};
function load(file, mocks = {}) {
  const source = ts.transpileModule(readFileSync(file, 'utf8'), {compilerOptions:{module:1,target:9}}).outputText;
  const exports = {};
  new Function('require','exports',source)(name => name === 'expo-crypto' ? expo : mocks[name] ?? require(name), exports);
  return exports;
}
(async () => {
  const httpConfig = require('./server/httpConfig');
  assert.deepEqual(httpConfig({}), { trustProxy: false, cors: { origin: false } });
  assert.equal(httpConfig({ RENDER: 'true' }).trustProxy, 1);
  assert.equal(httpConfig({ TRUST_PROXY: '2' }).trustProxy, 2);
  assert.throws(() => httpConfig({ TRUST_PROXY: '-1' }));
  assert.deepEqual(httpConfig({ CORS_ORIGIN: 'https://app.test, https://other.test' }).cors.origin,
    ['https://app.test', 'https://other.test']);
  const installedModules = new Set();
  const constants = { executionEnvironment: 'standalone' };
  let nativeImports = 0;
  const nativeCrypto = {
    get scrypt() {
      nativeImports++;
      return (_password, _salt, length, _options, callback) => callback(null, new Uint8Array(length));
    },
  };
  const native = load('utils/nativeScrypt.native.ts', {
    'expo-constants': { __esModule: true, default: constants, ExecutionEnvironment: { StoreClient: 'storeClient' } },
    'react-native': { TurboModuleRegistry: { get: name => installedModules.has(name) ? {} : null } },
    'react-native-quick-crypto': nativeCrypto,
  });
  const derive = () => native.nativeScrypt('test', new Uint8Array(16), { N: 32768, r: 8, p: 1, dkLen: 32 });
  assert.equal(await derive(), undefined);
  installedModules.add('NitroModules');
  assert.equal(await derive(), undefined);
  installedModules.add('QuickBase64');
  constants.executionEnvironment = 'storeClient';
  assert.equal(await derive(), undefined);
  assert.equal(nativeImports, 0);
  constants.executionEnvironment = 'standalone';
  assert.deepEqual(await derive(), new Uint8Array(32));
  assert.equal(nativeImports, 1);
  installedModules.delete('NitroModules');
  assert.equal(await derive(), undefined);
  assert.equal(nativeImports, 1);

  const encryption = load('utils/encryption.ts', { './nativeScrypt': native });
  const pw = load('utils/passwordUtils.ts', { './nativeScrypt': native });
  const verifier = await pw.hashPassword('secret');
  assert.notEqual(verifier, await pw.hashPassword('secret'));
  for (const stored of ['secret', hash('secret'), hash('note_salt_v2:' + hash('note_salt_v1:secret:protect')), verifier]) {
    assert.equal(await pw.verifyPassword('secret', stored), true);
    assert.equal(await pw.verifyPassword('incorrect', stored), false);
    if (stored !== 'secret') assert.equal(await pw.verifyPassword(stored, stored), false);
  }
  let derivations = 0;
  const testCrypto = load('utils/encryption.ts', {
    './nativeScrypt': { nativeScrypt: async () => { derivations++; return undefined; } },
  });
  const seal = async () => testCrypto.cloudBackupBytes(await testCrypto.sealCloudBackup(Buffer.from('data'), 'test'));
  const firstSeal = await seal();
  assert.equal(Buffer.from(firstSeal.slice(0, 12)).toString(), 'NotesCloudV3');
  await testCrypto.openPasswordBackup(firstSeal, 'test');
  assert.equal(derivations, 1);
  testCrypto.clearCloudKey();
  await testCrypto.openPasswordBackup(firstSeal, 'test');
  assert.equal(derivations, 2);
  await assert.rejects(testCrypto.openPasswordBackup(firstSeal, 'wrong'));
  assert.notDeepEqual(firstSeal.slice(12, 28), (await seal()).slice(12, 28));
  const original = JSON.parse(await encryption.decrypt(legacy, 'test-login'));
  assert.equal(original.notes[0].content, 'kept');
  const vault = await encryption.encrypt(JSON.stringify(original.notes), 'device');
  assert.match(vault, /^e2ee:v3:/);
  await assert.rejects(encryption.decrypt(vault, 'wrong'));
  const values = new Map([['@notes_v1', vault], ['@e2ee_enabled', 'true']]);
  const secureValues = new Map();
  const storage = {
    getItem: async key => values.get(key) ?? null,
    removeItem: async key => values.delete(key),
    setItem: async (key, value) => values.set(key, value),
    multiGet: async keys => keys.map(key => [key, values.get(key) ?? null]),
    multiSet: async entries => entries.forEach(([key, value]) => values.set(key, value)),
  };
  const vaultSecureStore = {
    setItemAsync: async (key, value) => secureValues.set(key, value),
    getItemAsync: async key => secureValues.get(key) ?? null,
    deleteItemAsync: async key => secureValues.delete(key),
  };
  const vaultStore = load('utils/storage.ts', {
    '@react-native-async-storage/async-storage': storage,
    'expo-secure-store': vaultSecureStore,
    'react-native': { Platform: { OS: 'android' } },
    './encryption': encryption,
  });
  assert.equal(new Set(Array.from({ length: 1000 }, vaultStore.generateId)).size, 1000);
  expo.randomUUID = require('node:crypto').randomUUID;
  assert.match(vaultStore.generateId(), /^[a-f0-9-]{36}$/);
  const webConfig = load('utils/syncConfig.ts', {
    '@react-native-async-storage/async-storage': storage,
    'expo-secure-store': {},
    'react-native': { Platform: { OS: 'web' } },
  });
  let loginPassword = 'test-login';
  let authToken = 'token';
  let clearedSessions = 0;
  const legacySecret = randomBytes(32).toString('hex');
  const legacyDeviceKey = await expo.AESEncryptionKey.import(legacySecret, 'hex');
  async function makeSnapshot(notes, passwords) {
    const plaintext = gzipSync(Buffer.from(JSON.stringify({ notes, passwords })));
    const data = 'cloud:v2:' + await (await expo.aesEncryptAsync(plaintext, legacyDeviceKey)).combined('base64');
    return { data, checksum: hash(data) };
  }
  async function readRemote() {
    const bytes = encryption.cloudBackupBytes(remote.data);
    assert.ok(encryption.isPasswordBackup(bytes));
    const compressed = await encryption.openPasswordBackup(bytes, loginPassword);
    return JSON.parse(Buffer.from(gunzipSync(compressed)).toString());
  }
  const reply = (status, value) => ({ ok: status < 400, status, text: async () => JSON.stringify(value) });
  let writes = 0, pulls = 0, requests = 0, appStateListeners = 0;
  let lastSync = null;
  let remote = { data:legacy, checksum:hash(legacy) };
  let competingUpload;
  let requireTokenRefresh = false;
  let rejectTokenRefresh = false;
  let serverOffline = false;
  const sync = load('utils/cloudSync.ts',{
    '@react-native-async-storage/async-storage':storage,
    'react-native': {
      Platform: { OS: 'android' },
      AppState: { addEventListener() { appStateListeners++; return { remove() {} }; } },
    },
    'expo-secure-store':{setItemAsync:storage.setItem,getItemAsync:storage.getItem,deleteItemAsync:storage.removeItem},
    './encryption':encryption,
    './syncConfig': {
      getSyncApiUrl: async () => 'https://test.invalid',
      getAuthToken: async () => authToken,
      setAuthToken: async value => { authToken = value; },
      getSyncEmail: async () => 'test',
      getSyncSessionPassword: async () => loginPassword,
      clearAllSyncData: async () => { clearedSessions++; authToken = null; },
      setLastSyncTime: async value => { lastSync = value; },
      getLastSyncTime: async () => lastSync,
      isLoggedIn: async () => !!authToken && !!loginPassword,
      isAutoSyncEnabled: async () => true,
      setAutoSyncEnabled: async () => {},
    },
    './storage': vaultStore,
  });
  global.fetch = async (url, opts) => {
    requests++;
    if (serverOffline) throw new Error('Network unavailable');
    if (url.endsWith('/auth/login')) {
      if (rejectTokenRefresh) return reply(401, { error: 'Invalid email or password' });
      requireTokenRefresh = false;
      return reply(200, { token: 'refreshed-token' });
    }
    if (requireTokenRefresh) return reply(401, { error: 'Invalid or expired token' });
    if (url.endsWith('/status')) return reply(200, { exists: remote !== null, checksum: remote?.checksum });
    if (url.endsWith('/pull')) {
      pulls++;
      return remote ? reply(200, remote) : reply(404, { error: 'No cloud data found' });
    }
    assert.ok(url.endsWith('/v2/push'));
    const next = JSON.parse(opts.body);
    if (competingUpload) {
      remote = competingUpload;
      competingUpload = undefined;
    }
    if (next.previous !== (remote?.checksum ?? null)) return reply(409, { error: 'Cloud data changed.' });
    remote = next;
    writes++;
    return reply(200, {});
  };
  await sync.startAutoSync();
  const locked = { success: false, error: 'Unlock the vault before syncing.' };
  assert.deepEqual(await sync.pushToCloud(), locked);
  assert.deepEqual(await sync.pullFromCloud(), locked);
  assert.equal(requests, 0);
  assert.equal(lastSync, null);
  vaultStore.setSessionPassphrase('device');
  // The first sync against identical legacy data writes only sync metadata.
  await sync.startAutoSync();
  assert.equal(appStateListeners, 1);
  assert.equal(remote.data, legacy);
  assert.equal(values.get('@notes_v1'), vault);
  assert.equal(pulls, 1);
  assert.equal(writes, 0);
  const requestsAfterSync = requests;
  await sync.startAutoSync();
  assert.equal(requests, requestsAfterSync);

  const older = '2025-01-01T00:00:00.000Z';
  const newer = '2025-02-01T00:00:00.000Z';
  const note = (id, content, lastModified = older) => ({ id, title: id, content, date: older, lastModified, color: '' });
  const equal = note('equal', 'same');
  const localOnly = note('local', 'local only');
  const cloudOnly = note('cloud', 'cloud only');
  const competing = note('competing', 'another device');
  const localEdit = note('local-edit', 'latest local', newer);
  const cloudEdit = note('cloud-edit', 'latest cloud', newer);
  const password = { id: 'password', title: 'Test', password: 'fixture', date: older };
  const legacyNote = original.notes[0];
  const cloudNotes = [cloudOnly, cloudEdit, note('local-edit', 'old local'), Object.fromEntries(Object.entries(equal).reverse()), legacyNote];
  await vaultStore.replaceAllNotesAndPasswords([equal, localOnly, note('cloud-edit', 'old cloud'), localEdit, legacyNote]);
  const freshAccount = randomBytes(32).toString('hex');
  const savedKeyName = 'cloudKey.' + hash(JSON.stringify(['https://test.invalid', 'test']));
  values.set(savedKeyName, legacySecret);
  remote = await makeSnapshot(cloudNotes, [password]);
  competingUpload = await makeSnapshot([...cloudNotes, competing], [password]);
  assert.equal((await sync.pushToCloud()).success, true);
  assert.equal(writes, 1);
  assert.equal(values.has(savedKeyName), false);
  const merged = await readRemote();
  const sortedIds = items => items.map(item => item.id).sort();
  assert.deepEqual(sortedIds(merged.notes), sortedIds([equal, localOnly, cloudOnly, competing, localEdit, cloudEdit, legacyNote]));
  assert.deepEqual(merged.notes.find(item => item.id === 'local-edit'), localEdit);
  assert.deepEqual(merged.notes.find(item => item.id === 'cloud-edit'), cloudEdit);
  assert.deepEqual(merged.passwords, [password]);
  assert.deepEqual(sortedIds(await vaultStore.loadAllNotes()), sortedIds(merged.notes));

  const rawNotes = values.get('@notes_v1');
  const rawPasswords = values.get('saved_passwords');
  const reordered = gzipSync(Buffer.from(JSON.stringify({ notes: [...merged.notes].reverse(), passwords: [password] })));
  const reorderedData = await encryption.sealCloudBackup(reordered, loginPassword);
  remote = { data: reorderedData, checksum: hash(reorderedData) };
  assert.equal((await sync.pushToCloud()).success, true);
  assert.equal(writes, 1);
  assert.equal(values.get('@notes_v1'), rawNotes);
  assert.equal(values.get('saved_passwords'), rawPasswords);
  assert.equal((await sync.pullFromCloud()).mergeStats.updatedFromCloud, 0);
  assert.equal(values.get('@notes_v1'), rawNotes);

  await vaultStore.deleteNote('cloud');
  assert.equal((await sync.pullFromCloud()).mergeStats.newFromCloud, 1);
  assert.ok((await vaultStore.loadAllNotes()).some(item => item.id === 'cloud'));
  assert.equal(values.get('saved_passwords'), rawPasswords);
  await vaultStore.deleteNote('cloud');
  assert.equal((await sync.pushToCloud()).success, true);
  assert.ok(!(await readRemote()).notes.some(item => item.id === 'cloud'));
  assert.equal(writes, 2);

  remote = null;
  assert.equal((await sync.pushToCloud()).success, true);
  assert.deepEqual(sortedIds((await readRemote()).notes), sortedIds(await vaultStore.loadAllNotes()));
  assert.equal(writes, 3);

  const originalBackup = remote;
  const beforeUnsupported = await storage.multiGet(['@notes_v1', 'saved_passwords']);
  loginPassword = 'incorrect';
  assert.equal((await sync.pullFromCloud()).success, false);
  loginPassword = 'test-login';
  const portable = await readRemote();
  remote = await makeSnapshot([cloudOnly], [password]);
  values.set(savedKeyName, freshAccount);
  const wrongKeyPush = await sync.pushToCloud();
  assert.equal(wrongKeyPush.success, false);
  assert.equal('needsRecoveryKey' in wrongKeyPush, false);
  assert.match(wrongKeyPush.error, /older format/);
  const wrongKeyPull = await sync.pullFromCloud();
  assert.equal(wrongKeyPull.success, false);
  assert.equal('needsRecoveryKey' in wrongKeyPull, false);
  values.delete(savedKeyName);
  assert.equal((await sync.pullFromCloud()).success, false);
  assert.equal(writes, 3);
  assert.deepEqual(await storage.multiGet(['@notes_v1', 'saved_passwords']), beforeUnsupported);
  values.set(savedKeyName, legacySecret);
  assert.equal((await sync.pullFromCloud()).success, true);
  assert.equal(writes, 4);
  assert.equal(values.has(savedKeyName), false);
  assert.deepEqual((await readRemote()).notes, [cloudOnly]);
  assert.equal((await sync.pullFromCloud()).success, true);
  assert.equal(writes, 4);
  assert.ok(portable.notes.length > 1);
  values.set(savedKeyName, legacySecret);
  const invalidData = 'cloud:v2:' + await (await expo.aesEncryptAsync(Buffer.from('broken gzip'), legacyDeviceKey)).combined('base64');
  remote = { data: invalidData, checksum: hash(invalidData) };
  assert.match((await sync.pushToCloud()).error, /compressed data/);
  assert.equal(writes, 4);
  remote = originalBackup;
  values.delete(savedKeyName);
  await vaultStore.replaceAllNotesAndPasswords([], []);
  assert.equal((await sync.pullFromCloud()).success, true);
  assert.deepEqual(await vaultStore.loadAllNotes(), portable.notes);
  assert.deepEqual(await vaultStore.loadRawPasswords(), portable.passwords);

  // Expired JWT refreshes transparently using stored session credentials.
  requireTokenRefresh = true;
  assert.equal((await sync.pushToCloud()).success, true);
  assert.equal(authToken, 'refreshed-token');
  requireTokenRefresh = true;
  rejectTokenRefresh = true;
  assert.match((await sync.pushToCloud()).error, /Session expired/);
  assert.equal(clearedSessions, 1);
  rejectTokenRefresh = false;
  requireTokenRefresh = false;
  authToken = 'token';

  // Offline status check preserves error instead of pretending cloud is empty.
  serverOffline = true;
  const offlineStatus = await sync.checkCloudStatus();
  assert.equal(offlineStatus.exists, false);
  assert.ok(offlineStatus.error);
  serverOffline = false;

  // A fresh web session restores and syncs using only email and password.
  const webSync = load('utils/cloudSync.ts', {
    '@react-native-async-storage/async-storage': storage,
    'react-native': { Platform: { OS: 'web' } },
    'expo-secure-store': {},
    './syncConfig': webConfig,
    './storage': vaultStore,
    './encryption': encryption,
  });
  const syncFetch = global.fetch;
  global.fetch = async (url, opts) => {
    if (!url.endsWith('/auth/login')) return syncFetch(url, opts);
    assert.deepEqual(JSON.parse(opts.body), { email: 'user@example.test', password: loginPassword });
    return reply(200, { token: 'test-session' });
  };
  await webConfig.setSyncApiUrl('https://test.invalid');
  await vaultStore.replaceAllNotesAndPasswords([], []);
  assert.equal((await webSync.login('user@example.test', loginPassword)).success, true);
  assert.equal(await webConfig.isLoggedIn(), true);
  const webPushResult = await webSync.pushToCloud();
  assert.equal(webPushResult.success, true);
  assert.equal(webPushResult.mergeStats.newFromCloud, portable.notes.length);
  assert.deepEqual(await vaultStore.loadAllNotes(), portable.notes);
  assert.equal(writes, 4);
  await webSync.logout();
  assert.equal(await webConfig.isLoggedIn(), false);
  assert.equal(await webConfig.getSyncSessionPassword(), null);
  // Logging back in after clearing local data restores cloud notes instead of deleting them.
  await vaultStore.replaceAllNotesAndPasswords([], []);
  assert.equal((await webSync.login('user@example.test', loginPassword)).success, true);
  assert.equal((await webSync.pushToCloud()).success, true);
  assert.deepEqual(await vaultStore.loadAllNotes(), portable.notes);
  assert.equal(writes, 4);
  await webSync.logout();
  global.fetch = syncFetch;

  await vaultStore.createNoteLabel('First');
  await vaultStore.createNoteLabel('Empty');
  await vaultStore.moveNoteLabel('Empty', -1);
  assert.equal((await sync.pushToCloud()).success, true);
  assert.deepEqual((await readRemote()).labels, ['Empty', 'First']);
  await vaultStore.applyVaultChanges({ labels: ['first', 'Local'] });
  assert.equal((await sync.pullFromCloud()).success, true);
  assert.deepEqual(await vaultStore.loadNoteLabelCatalog(), ['Empty', 'First', 'Local']);
  assert.match(values.get('@note_labels_v1'), /^e2ee:v3:/);
  const beforeLabelEdit = await storage.multiGet(['@notes_v1', 'saved_passwords', '@note_labels_v1']);
  await vaultStore.moveNoteLabel('First', -1);
  assert.equal(await vaultStore.applyVaultChanges({ labels: [] }, beforeLabelEdit), false);
  assert.equal((await sync.pushToCloud()).success, true);
  assert.deepEqual((await readRemote()).labels, ['First', 'Empty', 'Local']);
  await vaultStore.deleteNoteLabel('Local');
  assert.equal((await sync.pushToCloud()).success, true);
  assert.deepEqual((await readRemote()).labels, ['First', 'Empty']);



  const beforeLocalEdit = await storage.multiGet(['@notes_v1', 'saved_passwords']);
  const pendingLocalEdit = vaultStore.saveNote(note('edited-during-sync', 'keep this local edit'));
  const applied = await vaultStore.applyVaultChanges({ notes: [] }, beforeLocalEdit);
  assert.equal(await pendingLocalEdit, true);
  assert.equal(applied, false);
  assert.ok((await vaultStore.loadAllNotes()).some(item => item.id === 'edited-during-sync'));

  // Fast Open Vault: setupE2EE creates e2ee:v3 + fast SecureStore verifier for instant wrong-passphrase rejection,
  // and legacy e2ee:v2 vaults upgrade to e2ee:v3 on unlock while remaining readable.
  const { scryptAsync } = require('@noble/hashes/scrypt');
  const fastValues = new Map();
  const fastSecure = new Map();
  const fastStorage = {
    getItem: async key => fastValues.get(key) ?? null,
    removeItem: async key => fastValues.delete(key),
    setItem: async (key, value) => fastValues.set(key, value),
    multiGet: async keys => keys.map(key => [key, fastValues.get(key) ?? null]),
    multiSet: async entries => entries.forEach(([key, value]) => fastValues.set(key, value)),
  };
  const fastSecureStore = {
    setItemAsync: async (key, value) => fastSecure.set(key, value),
    getItemAsync: async key => fastSecure.get(key) ?? null,
    deleteItemAsync: async key => fastSecure.delete(key),
  };
  const fastEncryption = load('utils/encryption.ts', { './nativeScrypt': { nativeScrypt: () => undefined } });
  const fastVault = load('utils/storage.ts', {
    '@react-native-async-storage/async-storage': fastStorage,
    'expo-secure-store': fastSecureStore,
    'react-native': { Platform: { OS: 'android' } },
    './encryption': fastEncryption,
  });
  const sampleNotes = [note('fast-1', 'fast vault note')];
  const samplePasswords = [{ id: 'pw-1', title: 'Email', password: 'secret', date: older }];
  fastValues.set('@notes_v1', JSON.stringify(sampleNotes));
  fastValues.set('saved_passwords', JSON.stringify(samplePasswords));
  fastValues.set('@note_labels_v1', JSON.stringify(['Personal']));
  assert.equal(await fastVault.setupE2EE('vault-pass'), true);
  assert.match(fastValues.get('@e2ee_passphrase_hash'), /^e2ee:v3:/);
  assert.match(fastValues.get('@notes_v1'), /^e2ee:v3:/);
  assert.equal(fastSecure.has('e2ee_fast_verifier'), true);
  const decryptsBeforeWrong = aesDecryptCalls;
  assert.equal(await fastVault.verifyE2EEPassphrase('wrong-pass'), false);
  assert.equal(aesDecryptCalls, decryptsBeforeWrong);
  fastVault.clearSessionPassphrase();
  assert.equal(await fastVault.verifyE2EEPassphrase('vault-pass'), true);
  assert.equal(await fastVault.changeE2EEPassphrase('wrong-old', 'new-pass'), false);
  assert.equal(aesDecryptCalls, decryptsBeforeWrong + 1);
  assert.equal(await fastVault.changeE2EEPassphrase('vault-pass', 'new-pass'), true);
  assert.equal(await fastVault.verifyE2EEPassphrase('vault-pass'), false);
  assert.equal(await fastVault.verifyE2EEPassphrase('new-pass'), true);
  assert.equal(await fastVault.disableE2EE('new-pass'), true);
  assert.equal(fastSecure.has('e2ee_fast_verifier'), false);

  // Legacy e2ee:v2 vault with separate salts decrypts cleanly and upgrades to e2ee:v3 on unlock.
  async function sealV2(text, pw) {
    const salt = randomBytes(16);
    const rawKey = await scryptAsync(pw, salt, { N: 32768, r: 8, p: 1, dkLen: 32 });
    const key = await expo.AESEncryptionKey.import(rawKey);
    const combined = await (await expo.aesEncryptAsync(Buffer.from(text), key)).combined();
    return 'e2ee:v2:' + salt.toString('base64') + ':' + combined;
  }
  fastEncryption.clearSessionKey();
  fastValues.set('@e2ee_enabled', 'true');
  fastValues.set('@e2ee_passphrase_hash', await sealV2('vault-verifier', 'legacy-v2'));
  fastValues.set('@notes_v1', await sealV2(JSON.stringify(sampleNotes), 'legacy-v2'));
  fastValues.set('saved_passwords', await sealV2(JSON.stringify(samplePasswords), 'legacy-v2'));
  fastValues.set('@note_labels_v1', await sealV2(JSON.stringify(['Legacy']), 'legacy-v2'));
  assert.equal(await fastVault.verifyE2EEPassphrase('legacy-v2'), true);
  fastVault.setSessionPassphrase('legacy-v2');
  await fastVault.upgradeVaultEncryptionIfNeeded('legacy-v2');
  assert.match(fastValues.get('@e2ee_passphrase_hash'), /^e2ee:v3:/);
  assert.match(fastValues.get('@notes_v1'), /^e2ee:v3:/);
  assert.match(fastValues.get('saved_passwords'), /^e2ee:v3:/);
  assert.match(fastValues.get('@note_labels_v1'), /^e2ee:v3:/);
  assert.equal(fastSecure.has('e2ee_fast_verifier'), true);
  const decryptsAfterUpgrade = aesDecryptCalls;
  assert.equal(await fastVault.verifyE2EEPassphrase('wrong-after-upgrade'), false);
  assert.equal(aesDecryptCalls, decryptsAfterUpgrade);
  fastVault.clearSessionPassphrase();
  assert.equal(await fastVault.verifyE2EEPassphrase('legacy-v2'), true);
  fastVault.setSessionPassphrase('legacy-v2');
  assert.deepEqual(await fastVault.loadAllNotes(), sampleNotes);
  assert.deepEqual(await fastVault.loadRawPasswords(), samplePasswords);
  assert.deepEqual(await fastVault.loadNoteLabelCatalog(), ['Legacy']);

  let fileText, alertTitle, picks = 0;
  const backup = load('utils/backupRestore.ts', {
    './storage': fastVault, './encryption': fastEncryption,
    '../components/CustomAlert': { CustomAlert: { alert(title) { alertTitle = title; } } },
    'expo-file-system': { Paths: {}, File: class {
      write(text) { fileText = text; }
      async text() { return fileText; }
    } },
    'expo-file-system/legacy': {},
    'expo-document-picker': { async getDocumentAsync() { picks++; return { assets: [{ uri: 'file://test' }] }; } },
    'expo-sharing': { isAvailableAsync: async () => true, shareAsync: async () => {} },
  });
  for (const encrypted of [false, true]) {
    await fastVault.applyVaultChanges({ labels: ['Second', 'First'] });
    assert.equal(await backup.createBackup(encrypted), true);
    assert.equal(fileText.includes('Second'), !encrypted);
    await fastVault.applyVaultChanges({ labels: [] });
    assert.equal(await backup.restoreFromBackup(), true);
    assert.deepEqual(await fastVault.loadNoteLabelCatalog(), ['Second', 'First']);
  }

  const preserved = fastValues.get("saved_passwords");
  const partial = JSON.parse(fileText);
  delete partial.encryptedPasswords;
  fileText = JSON.stringify(partial);
  assert.equal(await backup.restoreFromBackup(), true);
  assert.equal(fastValues.get("saved_passwords"), preserved);
  const beforeInvalid = new Map(fastValues);
  for (const invalid of [[null], [...sampleNotes, ...sampleNotes], [{ ...sampleNotes[0], tasks: [{}] }],
      { notes: [], passwords: [{}] }, { notes: [], labels: [42] }, { encrypted: true, notes: [] }, null, { notes: [], passwords: [], encryptedNotes: 'broken' }]) {
    fileText = JSON.stringify(invalid);
    assert.equal(await backup.restoreFromBackup(), false);
    assert.deepEqual(fastValues, beforeInvalid);
  }
  fileText = JSON.stringify([{ ...sampleNotes[0], lastModified: undefined }]);
  assert.equal(await backup.restoreFromBackup(), true);
  assert.equal((await fastVault.loadAllNotes())[0].lastModified, older);
  const lockedNote = { ...sampleNotes[0], isPasswordProtected: true, password: verifier, title: 'Public',
    tasks: [{ id: '1', text: 'Private', completed: false }] };
  assert.equal(fastVault.matchesNoteSearch(lockedNote, 'public'), true);
  assert.equal(fastVault.matchesNoteSearch(lockedNote, 'vault'), false);
  assert.equal(fastVault.matchesNoteSearch(lockedNote, 'private'), false);
  assert.equal(fastVault.matchesNoteSearch({ ...lockedNote, isPasswordProtected: false }, 'private'), true);
  await fastVault.applyVaultChanges({ notes: [lockedNote], passwords: [{ ...samplePasswords[0], noteId: lockedNote.id }] });
  assert.equal(await fastVault.updateNote({ ...lockedNote, title: 'Renamed' }), true);
  assert.equal((await fastVault.loadRawPasswords())[0].title, 'Renamed');
  assert.equal((await fastVault.loadRawPasswords())[0].password, 'secret');
  const beforeLock = picks;
  fastVault.clearSessionPassphrase();
  assert.equal(await backup.restoreFromBackup(), false);
  assert.equal(alertTitle, 'Vault Locked');
  assert.equal(picks, beforeLock);
  assert.equal(await fastVault.isVaultLocked(), true);
  fastVault.setSessionPassphrase('legacy-v2');
  assert.equal(await fastVault.isVaultLocked(), false);
  await fastVault.applyVaultChanges({ passwords: [] });
  assert.deepEqual(await fastVault.loadRawPasswords(), []);

  console.log('Passed locked startup, fast Open Vault unlock/wrong-passphrase check, e2ee:v2->v3 upgrade, password-only login/sync/restore, token refresh, offline status, logout baseline cleanup, legacy silent upgrade, cloud conflicts, concurrent local edits, unchanged records, deletion, and empty-cloud upload checks.');
})().catch(error => { console.error(error); process.exitCode = 1; });

