const accessTokenRequest = require('./access-token-request');
const config = require('config');
const {
  OAUTH_STATE_COOKIE_PREFIX,
  OAUTH_STATE_TTL_MS,
  getOAuthStateCookieName,
  setOAuthState,
  consumeOAuthState
} = require('./oauth-state');
const COOKIE_ACCESS_TOKEN = 'accessToken';
const COOKIE_OAUTH2_STATE = OAUTH_STATE_COOKIE_PREFIX;

const stateUnavailable = cause => Object.assign(new Error('OAuth2 state is temporarily unavailable', { cause }), {
  status: 503,
  error: 'OAuth2 state unavailable'
});

const oauth2StateRoute = async (req, res, next) => {
  let transaction;
  try {
    transaction = await setOAuthState(req);
  } catch (cause) {
    return next(stateUnavailable(cause));
  }

  const { state, binding, result } = transaction;
  if (result > 0) {
    res.set('Retry-After', String(Math.ceil(result / 1000)));
    return next({
      status: 429,
      error: 'Too many OAuth2 state requests',
      message: 'Too many login attempts. Try again shortly.'
    });
  }
  if (result === -1) {
    res.set('Retry-After', '5');
    return next(stateUnavailable());
  }

  res.cookie(getOAuthStateCookieName(state), binding, {
    maxAge: OAUTH_STATE_TTL_MS,
    httpOnly: true,
    sameSite: 'lax',
    secure: config.get('security.secure_auth_cookie_enabled')
  });

  res.status(200).json({ state });
};

const oauth2Route = async (req, res, next) => {
  const state = req.query && req.query.state;
  let valid;
  try {
    valid = await consumeOAuthState(req, state);
  } catch (cause) {
    return next(stateUnavailable(cause));
  }

  if (!valid) {
    next({
      error: 'Invalid OAuth2 state',
      status: 400,
      message: 'Invalid OAuth2 state parameter'
    });
    return;
  }

  res.clearCookie(getOAuthStateCookieName(state));

  try {
    const result = await accessTokenRequest(req);
    if (result.status !== 200) {
      return next({ status: 502, message: 'Internal Server Error' });
    }

    const token = await result.json();
    res.cookie(COOKIE_ACCESS_TOKEN, token.access_token, {
      maxAge: token.expires_in * 1000,
      httpOnly: true,
      secure: config.get('security.secure_auth_cookie_enabled')
    });
    res.status(204).send();
  } catch (err) {
    next(err);
  }
};

module.exports = {
  COOKIE_ACCESS_TOKEN,
  COOKIE_OAUTH2_STATE,
  oauth2StateRoute,
  oauth2Route
};
