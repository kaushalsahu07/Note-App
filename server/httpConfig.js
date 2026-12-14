module.exports = function httpConfig(env) {
  const hosted = env.RENDER || env.RAILWAY_ENVIRONMENT;
  const hops = Number(env.TRUST_PROXY ?? (hosted ? 1 : 0));
  if (!Number.isSafeInteger(hops) || hops < 0) throw new Error('Invalid TRUST_PROXY hop count');
  const origins = (env.CORS_ORIGIN || '').split(',').map(origin => origin.trim()).filter(Boolean);
  return { trustProxy: hops || false, cors: { origin: origins.length ? origins : false } };
};
