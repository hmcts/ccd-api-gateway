const { createHash, randomBytes } = require('node:crypto');
const { createOAuthStateStore } = require('./oauth-state-store');

const OAUTH_STATE_COOKIE_PREFIX = 'oauth2State';
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const STATE_FORMAT = /^[a-f0-9]{64}$/;

const store = createOAuthStateStore();
const hash = value => createHash('sha256').update(value).digest('hex');
const getOAuthStateCookieName = state => `${OAUTH_STATE_COOKIE_PREFIX}_${state}`;

const setOAuthState = async req => {
  // Each login gets its own browser binding, including concurrent first visits.
  const state = randomBytes(32).toString('hex');
  const binding = randomBytes(32).toString('hex');
  const result = await store.issue(hash(state + binding), hash(req.ip), OAUTH_STATE_TTL_MS);
  return { state, binding, result };
};

const consumeOAuthState = async (req, state) => {
  if (typeof state !== 'string' || !STATE_FORMAT.test(state)) {
    return false;
  }

  const binding = req.cookies && req.cookies[getOAuthStateCookieName(state)];
  if (typeof binding !== 'string' || !STATE_FORMAT.test(binding)) {
    return false;
  }

  // Only the browser with the matching binding can consume this transaction.
  return store.consume(hash(state + binding));
};

module.exports = {
  OAUTH_STATE_COOKIE_PREFIX,
  OAUTH_STATE_TTL_MS,
  getOAuthStateCookieName,
  setOAuthState,
  consumeOAuthState
};
