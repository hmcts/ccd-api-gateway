const config = require('config');
const Redis = require('ioredis');

const redisTimeMs = `
  local time = redis.call('TIME')
  local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
`;

// Return 0 for success, -1 at capacity, or the remaining rate-limit window in milliseconds.
const issueScript = redisTimeMs + `
  local active, rate = KEYS[1], KEYS[2]
  local member, ttl = ARGV[1], tonumber(ARGV[2])
  local capacity, limit, window = tonumber(ARGV[3]), tonumber(ARGV[4]), tonumber(ARGV[5])

  local issued = tonumber(redis.call('GET', rate) or '0')
  if issued >= limit then
    return math.max(1, redis.call('PTTL', rate))
  end

  redis.call('ZREMRANGEBYSCORE', active, '-inf', now)
  if redis.call('ZCARD', active) >= capacity then
    return -1
  end

  redis.call('ZADD', active, now + ttl, member)
  redis.call('PEXPIRE', active, ttl)
  if redis.call('INCR', rate) == 1 then
    redis.call('PEXPIRE', rate, window)
  end
  return 0
`;

const consumeScript = redisTimeMs + `
  local expires = redis.call('ZSCORE', KEYS[1], ARGV[1])
  if not expires then
    return 0
  end
  redis.call('ZREM', KEYS[1], ARGV[1])
  return tonumber(expires) > now and 1 or 0
`;

function connectRedis() {
  const host = config.get('redis.host');
  const password = 'secrets.ccd.activity-redis-password';
  return new Redis({
    host,
    port: config.get('redis.port'),
    password: config.has(password) ? config.get(password) : undefined,
    tls: config.get('redis.ssl') ? { servername: host } : undefined,
    lazyConnect: true,
    connectTimeout: 2000,
    commandTimeout: 3000,
    maxRetriesPerRequest: 0,
    autoResendUnfulfilledCommands: false
  });
}

function createOAuthStateStore(redis = connectRedis()) {
  const prefix = `{ccd-api-gateway:${config.get('redis.namespace')}:oauth-state}`;
  const activeKey = `${prefix}:pending`;
  const capacity = config.get('idam.oauth2.state.max_pending');
  const limit = config.get('idam.oauth2.state.requests_per_minute');

  redis.defineCommand('issueOAuthState', { numberOfKeys: 2, lua: issueScript });
  redis.defineCommand('consumeOAuthState', { numberOfKeys: 1, lua: consumeScript });

  return {
    issue: (member, client, ttl) =>
      redis.issueOAuthState(activeKey, `${prefix}:rate:${client}`, member, ttl, capacity, limit, 60000),
    consume: async member => (await redis.consumeOAuthState(activeKey, member)) === 1
  };
}

module.exports = { connectRedis, createOAuthStateStore };
