import 'reflect-metadata';
import { validateEnv } from './env.validation';

describe('validateEnv', () => {
  const validProdEnv = {
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://syncspace_user:r8Xk2pQm9Lv4Tz7Wc5Yn1Hj6Vb3Nd8Fs@db.internal:5432/syncspace_app',
    REDIS_HOST: 'redis',
    REDIS_PORT: '6379',
    REDIS_DB: '0',
    PORT: '3001',
    THROTTLE_LIMIT: '100',
    CORS_ORIGIN: 'https://syncspace.example.com',
    TRUST_PROXY: '1',
    JWT_ACCESS_SECRET: '9d4f7b2a8c1e603f5d9a2b4c8e1f703a5c9e2b4d6f801a3c5e7d9b1f3a5c7e90',
    JWT_ACCESS_EXPIRES_IN: '15m',
    JWT_REFRESH_SECRET: '3a5c7e909d4f7b2a8c1e603f5d9a2b4c8e1f703a5c9e2b4d6f801a3c5e7d9b1f',
    JWT_REFRESH_EXPIRES_IN: '7d',
  };

  it('accepts strong unique production secrets and bounded TRUST_PROXY', () => {
    const parsed = validateEnv({ ...validProdEnv });
    expect(parsed.NODE_ENV).toBe('production');
    expect(parsed.TRUST_PROXY).toBe('1');
  });

  it('rejects placeholder JWT secrets in production', () => {
    expect(() =>
      validateEnv({
        ...validProdEnv,
        JWT_ACCESS_SECRET: 'prod_verify_access_secret_min_32_characters_long',
      }),
    ).toThrow(/placeholder/i);
  });

  it('rejects identical access and refresh JWT secrets in production', () => {
    expect(() =>
      validateEnv({
        ...validProdEnv,
        JWT_REFRESH_SECRET: validProdEnv.JWT_ACCESS_SECRET,
      }),
    ).toThrow(/distinct/i);
  });

  it('rejects known placeholder database passwords in production', () => {
    expect(() =>
      validateEnv({
        ...validProdEnv,
        DATABASE_URL:
          'postgresql://syncspace_prod:prod_verify_pg_password_not_for_live_use@postgres:5432/syncspace_prod',
      }),
    ).toThrow(/placeholder/i);
  });

  it('rejects blind TRUST_PROXY=true', () => {
    expect(() =>
      validateEnv({
        ...validProdEnv,
        TRUST_PROXY: 'true',
      }),
    ).toThrow(/TRUST_PROXY/i);
  });
});
