// The change hash: the one implementation, imported unchanged by Node and the browser.
// No imports and no node: modules; only web-standard globals.

const BASE_PATTERN = /^[0-9a-f]{40}$/;

/**
 * Compute the Change_Hash of one exact committed change.
 *
 * The result is the lower-case hexadecimal SHA-256 of the 40 ASCII bytes of
 * `base`, one 0x0A byte, then `diffBytes` exactly as given.
 *
 * @param {string} base The base commit id: 40 lower-case hexadecimal characters.
 * @param {Uint8Array} diffBytes The exact bytes printed by the pinned git diff command.
 * @returns {Promise<string>} 64 lower-case hexadecimal characters.
 */
export async function changeHash(base, diffBytes) {
  if (typeof base !== "string" || !BASE_PATTERN.test(base)) {
    throw new Error("base must be 40 lower-case hex characters");
  }
  if (!(diffBytes instanceof Uint8Array)) {
    throw new TypeError("diffBytes must be a Uint8Array of the exact diff bytes");
  }

  const input = new Uint8Array(base.length + 1 + diffBytes.length);
  for (let index = 0; index < base.length; index += 1) {
    input[index] = base.charCodeAt(index);
  }
  input[base.length] = 0x0a;
  input.set(diffBytes, base.length + 1);

  const digest = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", input));
  let hex = "";
  for (const byte of digest) {
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}

/**
 * The Short_Hash: the first 8 characters of a Change_Hash, for display only.
 * Comparisons always use the full 64-character value.
 *
 * @param {string} hash A Change_Hash.
 * @returns {string} The first 8 characters.
 */
export function shortHash(hash) {
  return hash.slice(0, 8);
}
