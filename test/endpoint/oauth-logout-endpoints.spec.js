const chai = require('chai');
const expect = chai.expect;
const config = require('config');
const { randomUUID } = require('node:crypto');
const http = require('http');
const nock = require('nock');
const proxyquire = require('proxyquire');
const request = require('supertest');
const sinon = require('sinon');
const { OAUTH_STATE_TTL_MS } = require('../../app/oauth2/oauth-state');
const { connectRedis, createOAuthStateStore } = require('../../app/oauth2/oauth-state-store');

const IDAM_URL = 'http://test-idam:1234';
const ACCESS_TOKEN = 'endpoint-test-access-token';
const AUTH_CODE = 'endpoint-test-code';
const REDIRECT_URI = 'https://gateway.test/oauth2redirect';

async function startGateway(store) {
  const oauthState = proxyquire('../../app/oauth2/oauth-state', {
    './oauth-state-store': { createOAuthStateStore: () => store }
  });
  const oauthRoutes = proxyquire('../../app/oauth2/oauth2-route', { './oauth-state': oauthState });
  const app = proxyquire('../../app.js', {
    './app/oauth2/oauth2-route': oauthRoutes,
    './app/user/auth-checker-user-only-filter': {
      authCheckerUserOnlyFilter: (req, res, next) => next()
    }
  });
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { app, server };
}

const stopGateway = server => new Promise(resolve => server.close(resolve));

describe('OAuth and logout endpoint integration', () => {
  let server;
  let otherServer;
  before(async () => {
    const entries = new Map();
    const commands = {
      issueOAuthState: async (activeKey, rateKey, member, ttl) => {
        entries.set(member, Date.now() + ttl);
        return 0;
      },
      consumeOAuthState: async (activeKey, member) => {
        const expires = entries.get(member);
        entries.delete(member);
        return expires > Date.now() ? 1 : 0;
      }
    };
    const startReplica = () => startGateway(createOAuthStateStore({
      defineCommand(name) {
        this[name] = commands[name];
      }
    }));
    const [first, second] = await Promise.all([startReplica(), startReplica()]);
    server = first.server;
    otherServer = second.server;
  });

  after(() => Promise.all([server, otherServer].map(stopGateway)));

  afterEach(() => {
    if (!nock.isDone()) {
      const pendingMocks = nock.pendingMocks();
      nock.cleanAll();
      chai.assert.fail(`Not all nock interceptors completed: ${pendingMocks.join(', ')}`);
    }
  });

  it('should exchange an authorization code on a different replica through GET /oauth2', async () => {
    nock(IDAM_URL)
      .post('/o/token')
      .query({
        code: AUTH_CODE,
        client_id: 'ccd_gateway',
        client_secret: 'ccd_gateway_secret',
        redirect_uri: REDIRECT_URI,
        grant_type: 'authorization_code'
      })
      .reply(200, {
        access_token: ACCESS_TOKEN,
        expires_in: 3600
      });

    const stateResponse = await request(server).get('/oauth2/state').expect(200);
    const response = await request(otherServer)
      .get('/oauth2')
      .set('Cookie', stateResponse.headers['set-cookie'].map(cookie => cookie.split(';')[0]))
      .query({
        code: AUTH_CODE,
        redirect_uri: REDIRECT_URI,
        state: stateResponse.body.state
      })
      .expect(204);

    expect(response.headers['set-cookie']).to.have.length(2);
    expect(response.headers['set-cookie'][0]).to.include(`oauth2State_${stateResponse.body.state}=;`);
    expect(response.headers['set-cookie'][1]).to.include(`accessToken=${ACCESS_TOKEN}`);
    expect(response.headers['set-cookie'][1]).to.include('HttpOnly');
  });

  it('should return 502 when IdAM rejects the token exchange', async () => {
    nock(IDAM_URL)
      .post('/o/token')
      .query({
        code: AUTH_CODE,
        client_id: 'ccd_gateway',
        client_secret: 'ccd_gateway_secret',
        redirect_uri: REDIRECT_URI,
        grant_type: 'authorization_code'
      })
      .reply(401, {
        error: 'invalid_grant'
      });

    const stateResponse = await request(server).get('/oauth2/state').expect(200);
    const response = await request(server)
      .get('/oauth2')
      .set('Cookie', stateResponse.headers['set-cookie'].map(cookie => cookie.split(';')[0]))
      .query({
        code: AUTH_CODE,
        redirect_uri: REDIRECT_URI,
        state: stateResponse.body.state
      })
      .expect(502);

    expect(response.body.status).to.equal(502);
    expect(response.body.message).to.equal('Internal Server Error');
    expect(response.headers['set-cookie']).to.have.length(1);
    expect(response.headers['set-cookie'][0]).to.include(`oauth2State_${stateResponse.body.state}=;`);
    await request(server).get('/oauth2')
      .set('Cookie', stateResponse.headers['set-cookie'].map(cookie => cookie.split(';')[0]))
      .query({ state: stateResponse.body.state, code: AUTH_CODE, redirect_uri: REDIRECT_URI }).expect(400);
  });

  it('should reject concurrent replay before exchanging the code a second time', async () => {
    const issued = await request(server).get('/oauth2/state').expect(200);
    const cookie = issued.headers['set-cookie'].map(value => value.split(';')[0]);
    nock(IDAM_URL).post('/o/token').query(true)
      .delay(20).reply(200, { access_token: ACCESS_TOKEN, expires_in: 3600 });

    const responses = await Promise.all([server, otherServer].map(replica => request(replica).get('/oauth2')
      .set('Cookie', cookie)
      .query({ state: issued.body.state, code: AUTH_CODE, redirect_uri: REDIRECT_URI })));

    expect(responses.map(response => response.status).sort()).to.deep.equal([204, 400]);
    await request(server).get('/oauth2').set('Cookie', cookie)
      .query({ state: issued.body.state, code: AUTH_CODE, redirect_uri: REDIRECT_URI }).expect(400);
  });

  for (const reverseOrder of [false, true]) {
    it(`should complete parallel logins in ${reverseOrder ? 'reverse' : 'original'} order`, async () => {
      // Distinct cookie names also support simultaneous initiations in a fresh browser.
      const issued = await Promise.all([0, 1].map(() => request(server).get('/oauth2/state').expect(200)));
      const cookies = issued.map(response => response.headers['set-cookie'][0].split(';')[0]);
      expect(cookies[0].split('=')[0]).not.to.equal(cookies[1].split('=')[0]);
      for (const initiation of reverseOrder ? [...issued].reverse() : issued) {
        nock(IDAM_URL).post('/o/token').query(true)
          .reply(200, { access_token: ACCESS_TOKEN, expires_in: 3600 });
        const response = await request(server).get('/oauth2').set('Cookie', cookies)
          .query({ state: initiation.body.state, code: AUTH_CODE, redirect_uri: REDIRECT_URI }).expect(204);
        const cleared = response.headers['set-cookie'].filter(cookie => cookie.startsWith('oauth2State_'));
        expect(cleared).to.have.length(1);
        expect(cleared[0]).to.include(`oauth2State_${initiation.body.state}=;`);
      }
    });
  }

  it('should reject an expired state using the original browser cookies', async () => {
    const issued = await request(server).get('/oauth2/state').expect(200);
    const cookies = issued.headers['set-cookie'].map(cookie => cookie.split(';')[0]);
    const now = Date.now();
    const clock = sinon.stub(Date, 'now').returns(now + OAUTH_STATE_TTL_MS);
    try {
      await request(server).get('/oauth2').set('Cookie', cookies)
        .query({ state: issued.body.state, code: AUTH_CODE, redirect_uri: REDIRECT_URI }).expect(400);
    } finally {
      clock.restore();
    }
  });

  it('should reject repeated state parameters without consuming the valid transaction', async () => {
    const issued = await request(server).get('/oauth2/state').expect(200);
    const cookies = issued.headers['set-cookie'].map(cookie => cookie.split(';')[0]);
    await request(server).get('/oauth2').set('Cookie', cookies)
      .query({ state: [issued.body.state, issued.body.state] }).expect(400);

    nock(IDAM_URL).post('/o/token').query(true)
      .reply(200, { access_token: ACCESS_TOKEN, expires_in: 3600 });
    await request(server).get('/oauth2').set('Cookie', cookies)
      .query({ state: issued.body.state, code: AUTH_CODE, redirect_uri: REDIRECT_URI }).expect(204);
  });

  it('should reject state from a different browser without consuming the legitimate transaction', async () => {
    const first = await request(server).get('/oauth2/state').expect(200);
    const second = await request(server).get('/oauth2/state').expect(200);
    await request(server).get('/oauth2')
      .set('Cookie', second.headers['set-cookie'][0].split(';')[0])
      .query({ state: first.body.state }).expect(400);
    nock(IDAM_URL).post('/o/token').query(true)
      .reply(200, { access_token: ACCESS_TOKEN, expires_in: 3600 });
    await request(server).get('/oauth2')
      .set('Cookie', first.headers['set-cookie'][0].split(';')[0])
      .query({ state: first.body.state, code: AUTH_CODE, redirect_uri: REDIRECT_URI }).expect(204);
  });

  it('should log out through GET /logout and clear the access-token cookie', async () => {
    nock(IDAM_URL)
      .get('/o/endSession')
      .query({ token: ACCESS_TOKEN })
      .reply(204);

    const response = await request(server)
      .get('/logout')
      .set('Cookie', `accessToken=${ACCESS_TOKEN}`)
      .expect(204);

    expect(response.headers['set-cookie']).to.have.length(1);
    expect(response.headers['set-cookie'][0]).to.include('accessToken=;');
  });

  it('should return 400 from GET /logout when the access-token cookie is missing', async () => {
    const response = await request(server)
      .get('/logout')
      .expect(400);

    expect(response.body).to.include({
      error: 'No auth token',
      status: 400,
      message: 'No auth token to log out'
    });
  });
});

describe('OAuth state with shared Redis', function () {
  const clients = [];
  const servers = [];
  let activeKey;

  before(function () {
    if (!process.env.REDIS_HOST) this.skip();
  });

  beforeEach(async () => {
    const namespace = randomUUID();
    activeKey = `{ccd-api-gateway:${namespace}:oauth-state}:pending`;
    const settings = {
      'redis.namespace': namespace,
      'idam.oauth2.state.max_pending': 3,
      'idam.oauth2.state.requests_per_minute': 2
    };
    const { createOAuthStateStore } = proxyquire('../../app/oauth2/oauth-state-store', {
      config: { get: key => Object.hasOwn(settings, key) ? settings[key] : config.get(key) }
    });

    for (let index = 0; index < 2; index += 1) {
      const redis = connectRedis();
      clients.push(redis);
      const { app, server } = await startGateway(createOAuthStateStore(redis));
      app.set('trust proxy', 1);
      servers.push(server);
    }
  });

  afterEach(async () => {
    for (const client of clients.splice(0)) client.disconnect();
    await Promise.all(servers.splice(0).map(stopGateway));
    const pendingMocks = nock.pendingMocks();
    nock.cleanAll();
    expect(pendingMocks).to.be.empty;
  });

  const issue = (server, clientIp = '192.0.2.1') =>
    request(server).get('/oauth2/state').set('X-Forwarded-For', clientIp);
  const callback = (server, issued) => request(server).get('/oauth2')
    .set('Cookie', issued.headers['set-cookie'][0].split(';')[0])
    .query({ state: issued.body.state, code: AUTH_CODE, redirect_uri: REDIRECT_URI });
  const allowTokenExchange = () => nock(IDAM_URL).post('/o/token').query(true)
    .reply(200, { access_token: ACCESS_TOKEN, expires_in: 3600 });

  it('should consume state issued by a different gateway instance', async () => {
    const [first, second] = servers;
    const issued = await issue(first).expect(200);

    allowTokenExchange();
    await callback(second, issued).expect(204);
    await callback(first, issued).expect(400);
  });

  it('should let only one instance consume a transaction during concurrent callbacks', async () => {
    const issued = await issue(servers[0]).expect(200);

    allowTokenExchange();
    const outcomes = await Promise.all(servers.map(server => callback(server, issued)));
    expect(outcomes.map(response => response.status).sort()).to.deep.equal([204, 400]);
  });

  it('should enforce a shared client limit and leave other clients and callbacks usable', async () => {
    const [first, second] = servers;
    const issued = await issue(first).expect(200);
    await issue(second).expect(200);
    const limited = await issue(second).expect(429);

    expect(Number(limited.headers['retry-after'])).to.be.within(1, 60);
    expect(limited.headers).not.to.have.property('set-cookie');
    await issue(second, '192.0.2.2').expect(200);
    allowTokenExchange();
    await callback(second, issued).expect(204);
  });

  it('should reject new requests at shared capacity and accept them after a callback frees space', async () => {
    const [first, second] = servers;
    const issued = await issue(first).expect(200);
    await issue(first, '192.0.2.2').expect(200);
    await issue(second, '192.0.2.3').expect(200);

    const full = await issue(second, '192.0.2.4').expect(503).expect('Retry-After', '5');
    expect(full.headers).not.to.have.property('set-cookie');
    allowTokenExchange();
    await callback(second, issued).expect(204);
    await issue(second, '192.0.2.4').expect(200);
  });

  it('should reclaim expired capacity and reject expired callbacks using Redis time', async () => {
    const [first, second] = servers;
    const expired = await issue(first).expect(200);
    const [member, score] = await clients[0].zrange(activeKey, 0, -1, 'WITHSCORES');
    expect(Number(score) - Date.now()).to.be.within(OAUTH_STATE_TTL_MS - 5000, OAUTH_STATE_TTL_MS + 5000);
    await clients[0].zadd(activeKey, 0, member);
    await callback(second, expired).expect(400);

    await issue(second).expect(200);
    const [abandoned] = await clients[0].zrange(activeKey, 0, -1);
    await clients[0].zadd(activeKey, 0, abandoned);
    await issue(first, '192.0.2.2').expect(200);
    await issue(second, '192.0.2.3').expect(200);
    await issue(second, '192.0.2.4').expect(200);
  });
});
