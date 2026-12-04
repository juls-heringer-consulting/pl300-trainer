// The encrypted question bank of the public site.
//
// The source repository is private; the public site gets the data files encrypted in one file,
// data/locked.json, written by scripts/build_public_site.py. This module unlocks it with the shared
// password: PBKDF2-SHA256 turns the password into an AES-256-GCM key, and the decrypted content is
// gzip-compressed JSON { 'skills.json': …, 'questions.json': …, 'tasks.json': …, 'meta.json': … }.
// Without the password the file is unreadable, so the questions cannot be read from the public repo.
//
// The derived key (never the password) can be remembered in this browser, so the password is asked
// once per device. Locally (python -m http.server) and in the tests the plain files are used.

export const LOCKED_FILE = 'locked.json';
export const KEY_STORE = 'pl300.dataKey';
const FORMAT = 'pl300-locked';

export class WrongPassword extends Error {}

const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const toB64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));

/** Same as the Python side: surrounding spaces are ignored, Unicode is normalized. */
export const normalizePassword = (password) => String(password).trim().normalize('NFC');

function check(box) {
  if (box?.format !== FORMAT || box.version !== 1 || !(box.iterations > 0)) {
    throw new Error('The question bank file has an unknown format.');
  }
}

export async function deriveKey(password, box) {
  check(box);
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(normalizePassword(password)),
    'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: fromB64(box.salt), iterations: box.iterations },
    base, { name: 'AES-GCM', length: 256 }, true, ['decrypt']);
}

/** The files in the box. Throws WrongPassword if the key does not fit. */
export async function openBox(box, key) {
  check(box);
  let plain;
  try {
    plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(box.iv) }, key, fromB64(box.data));
  } catch {
    throw new WrongPassword('Wrong password.');
  }
  const unzipped = new Blob([plain]).stream().pipeThrough(new DecompressionStream('gzip'));
  return JSON.parse(await new Response(unzipped).text());
}

/** The key remembered in this browser, if it belongs to this file (same salt and iterations). */
export async function rememberedKey(storage, box) {
  try {
    const saved = JSON.parse(storage?.getItem(KEY_STORE) || 'null');
    if (!saved || saved.salt !== box.salt || saved.iterations !== box.iterations) return null;
    return await crypto.subtle.importKey('raw', fromB64(saved.key), 'AES-GCM', false, ['decrypt']);
  } catch {
    return null;
  }
}

export async function rememberKey(storage, box, key) {
  const raw = await crypto.subtle.exportKey('raw', key);
  storage?.setItem(KEY_STORE, JSON.stringify({ salt: box.salt, iterations: box.iterations, key: toB64(raw) }));
}

export function forgetKey(storage) {
  try { storage?.removeItem(KEY_STORE); } catch { /* storage blocked: nothing remembered */ }
}

export function hasRememberedKey(storage) {
  try { return Boolean(storage?.getItem(KEY_STORE)); } catch { return false; }
}
