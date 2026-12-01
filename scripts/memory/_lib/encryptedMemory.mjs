/**
 * Where transcrypt encrypts the memory, and how to tell its ciphertext. Only `node:` builtins, or
 * nothing: `setup.mjs` imports it from `prepare`, before any check of the install has run.
 */

/** The facts' folder, from the repository's root, as git names paths. `.gitattributes` encrypts it. */
export const MEMORIES_PATH = ".claude/memory/memories/";

/** What transcrypt writes first in an encrypted file (`openssl enc` salted header, base64). */
const ENCRYPTED_PREFIX = "U2FsdGVkX1";

/** True when `text` is transcrypt ciphertext: the clone has no key, or this is CI. */
export const isEncrypted = (text) => text.startsWith(ENCRYPTED_PREFIX);
