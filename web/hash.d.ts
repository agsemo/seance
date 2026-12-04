// Types for web/hash.js. This file declares the module; it holds no second implementation.

/**
 * Lower-case hex SHA-256 of the 40 ASCII bytes of `base`, one 0x0A byte, then `diffBytes`.
 * Rejects with "base must be 40 lower-case hex characters" for any other base.
 */
export function changeHash(base: string, diffBytes: Uint8Array): Promise<string>;

/** The first 8 characters of a Change_Hash, for display only. */
export function shortHash(hash: string): string;
