const { expect } = require('chai');
const sinon = require('sinon');
const proxyquire = require('proxyquire');
const { OAUTH_STATE_TTL_MS } = require('../../app/oauth2/oauth-state');

describe('OAuth state transactions', () => {
  let store;
  let setOAuthState;
  let consumeOAuthState;
  let getOAuthStateCookieName;

  beforeEach(() => {
    store = { issue: sinon.stub().resolves(0), consume: sinon.stub().resolves(true) };
    ({ setOAuthState, consumeOAuthState, getOAuthStateCookieName } = proxyquire('../../app/oauth2/oauth-state', {
      './oauth-state-store': { createOAuthStateStore: () => store }
    }));
  });

  it('should generate distinct random states and bindings for parallel login attempts', async () => {
    const req = { ip: '127.0.0.1' };
    const [first, second] = await Promise.all([setOAuthState(req), setOAuthState(req)]);

    expect(first.state).to.match(/^[a-f0-9]{64}$/);
    expect(first.binding).to.match(/^[a-f0-9]{64}$/);
    expect(new Set([first.state, second.state, first.binding, second.binding]).size).to.equal(4);
    expect(store.issue.firstCall.args[2]).to.equal(OAUTH_STATE_TTL_MS);
    expect(store.issue.firstCall.args[1]).to.equal(store.issue.secondCall.args[1]);
  });

  it('should look up the same transaction digest it issued', async () => {
    const issued = await setOAuthState({ ip: '127.0.0.1' });
    const req = { cookies: { [getOAuthStateCookieName(issued.state)]: issued.binding } };

    expect(await consumeOAuthState(req, issued.state)).to.equal(true);
    sinon.assert.calledWithExactly(store.consume, store.issue.firstCall.args[0]);
  });

  it('should reject malformed input and missing bindings before using Redis', async () => {
    const { state, binding } = await setOAuthState({ ip: '127.0.0.1' });
    const req = { cookies: { [getOAuthStateCookieName(state)]: binding } };

    for (const invalid of [undefined, null, '', 'unknown', [state], { state }]) {
      expect(await consumeOAuthState(req, invalid)).to.equal(false);
    }
    expect(await consumeOAuthState({}, state)).to.equal(false);
    expect(await consumeOAuthState({ cookies: { [getOAuthStateCookieName(state)]: 'invalid' } }, state))
      .to.equal(false);
    sinon.assert.notCalled(store.consume);
  });
});
