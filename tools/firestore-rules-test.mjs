// Tests firestore.rules against the reads and writes the app makes. Run with the Firestore emulator:
// npx firebase emulators:exec --only firestore --project demo-bolt "node tools/firestore-rules-test.mjs firestore.rules"
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, getDocs, deleteDoc, collection, writeBatch } from 'firebase/firestore';

const env = await initializeTestEnvironment({
  projectId: 'demo-bolt',
  firestore: { rules: readFileSync(process.argv[2], 'utf8'), host: '127.0.0.1', port: 8080 },
});
const db = uid => env.authenticatedContext(uid).firestore();
const anon = env.unauthenticatedContext().firestore();
const A = db('alice'), B = db('bob'), M = db('mallory');
let pass = 0, fail = 0;
async function t(name, p) { try { await p; pass++; console.log('ok  ', name) } catch (e) { fail++; console.log('FAIL', name, e.message.split('\n')[0]) } }

// 1. own sync data (as cloudPush/cloudPull do)
const b = writeBatch(A);
b.set(doc(A, 'users', 'alice', 'sync', 'c0'), { s: JSON.stringify({ players: [{ id: 'p1', name: 'Mike', tag: 'enemy', notes: 'private' }] }) });
b.set(doc(A, 'users', 'alice', 'sync', 'meta'), { n: 1, at: Date.now(), dev: 'iPhone', size: 10 });
await t('owner writes own sync batch', b.commit());
await t('owner reads own meta', assertSucceeds(getDoc(doc(A, 'users', 'alice', 'sync', 'meta'))));
await t('owner deletes old part', assertSucceeds(deleteDoc(doc(A, 'users', 'alice', 'sync', 'c5'))));
await t('other user cannot read sync (private labels)', assertFails(getDoc(doc(M, 'users', 'alice', 'sync', 'c0'))));
await t('other user cannot overwrite sync', assertFails(setDoc(doc(M, 'users', 'alice', 'sync', 'meta'), { n: 0 })));
await t('signed-out cannot read sync', assertFails(getDoc(doc(anon, 'users', 'alice', 'sync', 'meta'))));

// 2. friend cards (friendCard shape)
const card = uid => ({ uid, name: 'Luis', decks: [{ label: 'Ganax', name: 'Dragons', cmd: ['Ganax, Astral Hunter'] }], at: Date.now(), pc: { pic: 'initials', cmd: '', store: '', stats: false, decks: true, st: null, deckList: [], colors: [], pt: '', ptPicked: false } });
await t('owner publishes card', assertSucceeds(setDoc(doc(A, 'profiles', 'ABC234'), card('alice'))));
await t('owner republishes card', assertSucceeds(setDoc(doc(A, 'profiles', 'ABC234'), card('alice'))));
await t('friend with code reads card', assertSucceeds(getDoc(doc(B, 'profiles', 'ABC234'))));
await t('missing code reads as not found', assertSucceeds(getDoc(doc(B, 'profiles', 'ZZZZZZ'))));
await t('nobody can list all codes', assertFails(getDocs(collection(B, 'profiles'))));
await t('signed-out cannot read card', assertFails(getDoc(doc(anon, 'profiles', 'ABC234'))));
await t('other user cannot take over a code', assertFails(setDoc(doc(M, 'profiles', 'ABC234'), card('mallory'))));
await t('other user cannot fake owner uid', assertFails(setDoc(doc(M, 'profiles', 'XYZ234'), card('alice'))));
await t('other user cannot delete card', assertFails(deleteDoc(doc(M, 'profiles', 'ABC234'))));
await t('owner stops sharing', assertSucceeds(deleteDoc(doc(A, 'profiles', 'ABC234'))));

// 3. inbox (gameSend shape)
const item = from => ({ from, fromName: 'Luis', fromCode: 'ABC234', at: Date.now(), game: { id: 'g1', date: '2026-11-29', turns: 9, bracket: 3, how: [], winner: 'u:alice', players: [{ key: 'u:alice', name: 'Luis', deck: 'Ganax' }, { key: 'u:bob', name: 'Oso', deck: '' }] } });
await t('friend sends game', assertSucceeds(setDoc(doc(A, 'inbox', 'bob', 'items', 'g1_alice'), item('alice'))));
await t('friend re-sends same game', assertSucceeds(setDoc(doc(A, 'inbox', 'bob', 'items', 'g1_alice'), item('alice'))));
await t('recipient lists inbox', assertSucceeds(getDocs(collection(B, 'inbox', 'bob', 'items'))));
await t('others cannot read inbox', assertFails(getDocs(collection(M, 'inbox', 'bob', 'items'))));
await t('sender cannot read inbox back', assertFails(getDoc(doc(A, 'inbox', 'bob', 'items', 'g1_alice'))));
await t('cannot send as someone else', assertFails(setDoc(doc(M, 'inbox', 'bob', 'items', 'g2_x'), item('alice'))));
await t('cannot overwrite another sender item', assertFails(setDoc(doc(M, 'inbox', 'bob', 'items', 'g1_alice'), item('mallory'))));
await t('others cannot delete items', assertFails(deleteDoc(doc(M, 'inbox', 'bob', 'items', 'g1_alice'))));
await t('recipient clears item', assertSucceeds(deleteDoc(doc(B, 'inbox', 'bob', 'items', 'g1_alice'))));
await t('signed-out cannot send', assertFails(setDoc(doc(anon, 'inbox', 'bob', 'items', 'g3'), item('alice'))));

// 4. stores (storePublish shape)
await t('store made with place', assertSucceeds(setDoc(doc(A, 'stores', 'g_ChIJabc'), { name: "Pat's Games", pid: 'ChIJabc', addr: '1 Main St', loc: [30.1, -97.7], at: Date.now() }, { merge: true })));
await t('store made by name only', assertSucceeds(setDoc(doc(A, 'stores', 'pats-games'), { name: "Pat's Games", at: Date.now() }, { merge: true })));
await t('store row by owner', assertSucceeds(setDoc(doc(A, 'stores', 'g_ChIJabc', 'players', 'alice'), { uid: 'alice', name: 'Luis', code: 'ABC234', decks: ['Ganax'], at: Date.now() })));
await t('store list readable', assertSucceeds(getDocs(collection(B, 'stores'))));
await t('store players readable', assertSucceeds(getDocs(collection(B, 'stores', 'g_ChIJabc', 'players'))));
await t('cannot write another player row', assertFails(setDoc(doc(M, 'stores', 'g_ChIJabc', 'players', 'alice'), { uid: 'alice', name: 'x', code: 'X', decks: [], at: 1 })));
await t('cannot delete another player row', assertFails(deleteDoc(doc(M, 'stores', 'g_ChIJabc', 'players', 'alice'))));
await t('cannot delete a store', assertFails(deleteDoc(doc(M, 'stores', 'g_ChIJabc'))));
await t('cannot stuff junk into store', assertFails(setDoc(doc(M, 'stores', 'g_ChIJabc'), { name: 'x', at: 1, junk: 'y'.repeat(5000) }, { merge: true })));
await t('owner removes own row', assertSucceeds(deleteDoc(doc(A, 'stores', 'g_ChIJabc', 'players', 'alice'))));
await t('signed-out cannot read stores', assertFails(getDocs(collection(anon, 'stores'))));

// 5. anything else
await t('unknown collection closed', assertFails(setDoc(doc(M, 'other', 'x'), { a: 1 })));

console.log(`\n${pass} passed, ${fail} failed`);
await env.cleanup();
process.exit(fail ? 1 : 0);
