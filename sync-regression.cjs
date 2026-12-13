const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { webcrypto, randomBytes, createHash } = require('node:crypto');
const ts = require('typescript');
const legacy = 'e2ee:v1:PVLsaGRPMhcyFIzbp1TeiA==:ef8fc96dd989ffd5173f0c56ed4fd69dbd330f7d17c641cce3d7fa754d2418c7:BvILoxSBzgzVZIf7vFhKn+ES/kBH/3WAgjSslSSIQ/D7WTuNl+aKx6/gBSEkVwuxiU6byLbpLip77KUm0kNT7yNE02Y=';
const hash = value => createHash('sha256').update(value).digest('hex');
const expo = {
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
  const encryption = load('utils/encryption.ts');
  const original = JSON.parse(await encryption.decrypt(legacy, 'test-login'));
  assert.equal(original.notes[0].content, 'kept');
  const vault = await encryption.encrypt(JSON.stringify(original.notes), 'device');
  await assert.rejects(encryption.decrypt(vault, 'wrong'));
  const values = new Map([['@notes_v1',vault]]);
  const storage = {
    getItem: async k => values.get(k), removeItem: async k => values.delete(k),
    setItem: async (k,v) => values.set(k,v), multiGet: async keys => keys.map(k => [k,values.get(k) ?? null])
  };
  let unlocked = false, writes = 0;
  let remote = { data:legacy, checksum:hash(legacy) };
  const sync = load('utils/cloudSync.ts',{
    '@react-native-async-storage/async-storage':storage,'react-native':{Platform:{OS:'android'}},
    'expo-secure-store':{setItemAsync:storage.setItem,getItemAsync:storage.getItem},
    './encryption':encryption,
    './syncConfig':{getSyncApiUrl:async()=>'https://test.invalid',getAuthToken:async()=>'token',getSyncEmail:async()=>'test',getSyncSessionPassword:async()=>'test-login',setLastSyncTime:async()=>{}},
    './storage':{isE2EEEnabled:async()=>true,getSessionPassphrase:()=>unlocked?'device':null,
      replaceAllNotesAndPasswords:async(notes,passwords)=>{
        await storage.setItem('@notes_v1',await encryption.encrypt(JSON.stringify(notes),'device'));
        await storage.setItem('saved_passwords',await encryption.encrypt(JSON.stringify(passwords),'device'));
      }}
  });
  global.fetch = async (url, opts) => {
    let value;
    if (url.endsWith('/status')) value = {exists:true,checksum:remote.checksum};
    else if (url.endsWith('/pull')) value = remote;
    else {
      const next = JSON.parse(opts.body);
      assert.equal(next.previous,remote.checksum);
      remote = next;
      writes++;
      value = {};
    }
    return {ok:true,text:async()=>JSON.stringify(value)};
  };
  await sync.saveRecoveryKey(randomBytes(32).toString('hex'));
  assert.equal((await sync.pushToCloud()).success,false);
  unlocked = true;
  assert.equal((await sync.pushToCloud()).success,false);
  assert.equal(writes,0);
  assert.equal((await sync.pullFromCloud()).success,true);
  assert.equal((await sync.pushToCloud()).success,true);
  assert.match(remote.data,/^cloud:v2:/);
  assert.equal((await sync.pushToCloud()).success,true);
  assert.equal(writes,1);
  await storage.setItem('@notes_v1', await encryption.encrypt('[]','device'));
  assert.equal((await sync.pullFromCloud()).success,true);
  assert.deepEqual(JSON.parse(await encryption.decrypt(values.get('@notes_v1'),'device')),[]);
  console.log('Passed legacy restore, locked vault, protected first push, cloud upgrade, unchanged upload and deletion checks.');
})().catch(error => { console.error(error); process.exitCode = 1; });

