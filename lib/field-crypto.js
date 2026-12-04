// Encryption at rest for the most sensitive free text we store.
//
// Passwords are hashed (lib/security.js) and are never readable again. Resumes
// are different: a mentor has to be able to read one back, so it cannot be
// hashed, yet a resume is the single most identifying document a student gives
// us — full name, school, employers, sometimes an address. If the database file
// were ever copied, those should not be sitting in plain text.
//
// AES-256-GCM is used because it authenticates as well as encrypts: a row that
// has been tampered with fails to decrypt instead of returning altered text.
// Each value gets a fresh random 12-byte IV, which is stored alongside it.
//
// Stored format:  enc:v1:<iv>:<authTag>:<ciphertext>   (each part base64)
const crypto = require('crypto');

const PREFIX = 'enc:v1:';

// The key comes from FIELD_ENCRYPTION_KEY when set. Otherwise it is derived
// from SESSION_SECRET, so a deployment that sets that one variable still gets
// encryption rather than silently storing plain text. scrypt stretches whatever
// it is given into a proper 32-byte key.
let cachedKey = null;
function key() {
  if (cachedKey) return cachedKey;
  const material = process.env.FIELD_ENCRYPTION_KEY
    || process.env.SESSION_SECRET
    || 'mentorshipmatch-development-key';
  cachedKey = crypto.scryptSync(material, 'mentorshipmatch.field.v1', 32);
  return cachedKey;
}

function encryptField(plain) {
  const text = String(plain ?? '');
  if (!text) return text;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return PREFIX + [iv, cipher.getAuthTag(), body].map((b) => b.toString('base64')).join(':');
}

// Reading is deliberately forgiving in one direction only: a value that was
// written before encryption existed is returned as-is, so old rows keep working.
// A value that claims to be encrypted but fails to decrypt is NOT passed
// through, because that means a wrong key or tampering, and showing the raw
// ciphertext would be worse than saying so.
function decryptField(stored) {
  const text = String(stored ?? '');
  if (!text.startsWith(PREFIX)) return text;
  try {
    const [iv, tag, body] = text.slice(PREFIX.length).split(':').map((p) => Buffer.from(p, 'base64'));
    const decipher = crypto.createDecipheriv('aes-256-gcm', key(), iv);
    decipher.setAuthTag(tag);
    return decipher.update(body, undefined, 'utf8') + decipher.final('utf8');
  } catch {
    return '[This content could not be decrypted. Contact an administrator.]';
  }
}

const isEncrypted = (v) => String(v ?? '').startsWith(PREFIX);

module.exports = { encryptField, decryptField, isEncrypted };
