function createPoolConfig(env = process.env) {
  const connectionString = env.NEON_DATABASE_URL || env.DATABASE_URL;
  const shared = {
    max: 8,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
    application_name: 'college-scorecard-dashboard'
  };

  if (connectionString) {
    // Neon supplies sslmode=require in its connection string. Keep that setting intact.
    return { ...shared, connectionString };
  }

  return {
    ...shared,
    host: env.PGHOST || 'localhost',
    port: Number(env.PGPORT || 5432),
    database: env.PGDATABASE,
    user: env.PGUSER,
    password: env.PGPASSWORD,
    ssl: env.PGSSLMODE === 'require' ? { rejectUnauthorized: false } : false
  };
}

module.exports = { createPoolConfig };
