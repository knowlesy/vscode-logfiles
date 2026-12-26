// Decides from a name, such as DB_PASSWORD or "apiKey", whether the value beside it is a secret.

/** Words that say "secret" wherever they end a word, so that `dbpassword` counts too. */
const ENDS_WITH = new RegExp(
  '(?:password|passwd|passphrase|passcode|secret|token|credential|authorization|cookie|signature|jwt' +
  '|connectionstring|(?:api|private|secret|access|account|auth|encryption)key)s?\\d*$',
);
/** Short words, which only count on their own. */
const WHOLE = /^(?:pass|pwd|passw|psw|pw|pin|otp|sas|sig|sid|auth|bearer|creds?)\d*$/;
/** `x_key` is a secret unless x is one of these. */
const HARMLESS_KEYS = new Set([
  'primary', 'foreign', 'public', 'partition', 'sort', 'cache', 'row', 'registry', 'lock', 'routing', 'object', 'unique', 'sql',
  'index', 'map', 'json', 'translation', 'i18n', 'hot', 'shortcut', 'group', 'message', 'redis', 'react', 'missing', 'unknown',
]);
/** Words that make the value a setting about a secret, as in `TOKEN_URL` or `password_min_length`. */
const SETTING = new Set((
  'name names id ids uri url path file dir count len length limit max min policy type ttl expiry expires expired expiration age ref field ' +
  'column label prompt required enabled disabled version size endpoint issuer algorithm format rotation days hours minutes seconds budget ' +
  'usage window provider status scope scopes'
).split(' '));

export function isSecretName(name: string): boolean {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  return words.some((word, i) => {
    const pair = `${words[i - 1] ?? ''} ${word}`;
    const secret = ENDS_WITH.test(word) || WHOLE.test(word) || /^(?:connection string|conn str|session id)$/.test(pair)
      || (/^keys?\d*$/.test(word) && i > 0 && !HARMLESS_KEYS.has(words[i - 1]));
    return secret && !words.slice(i + 1).some(w => SETTING.has(w));
  });
}

/** Names whose value is the whole rest of the line, whatever it looks like. */
export const isHeaderName = (name: string): boolean => /(?:authorization|cookie)$/i.test(name);
