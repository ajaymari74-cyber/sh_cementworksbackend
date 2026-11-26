import {
  createAdminClient,
  createContextClient,
  resolveEnv,
  verifyCredentials,
} from '@supabase/server/core';
import { env } from '../config/env.js';

/**
 * Returns non-secret status about @supabase/server runtime configuration.
 */
export function getSupabaseStatus() {
  const resolved = resolveEnv();
  const hasUrl = Boolean(env.supabase.url && !resolved.error);
  const hasPublishableKey = Boolean(env.supabase.publishableKey);
  const hasSecretKey = Boolean(
    env.supabase.secretKey && !env.supabase.secretKey.includes('•')
  );
  const hasJwksUrl = Boolean(env.supabase.jwksUrl);

  return {
    configured: hasUrl && hasPublishableKey,
    hasUrl,
    hasPublishableKey,
    hasSecretKey,
    hasJwksUrl,
    url: env.supabase.url || null,
  };
}

/**
 * Creates a request-scoped Supabase client (RLS enforced) using @supabase/server/core.
 */
export function getSupabasePublicClient(token?: string) {
  return createContextClient(token ? { auth: { token } } : undefined);
}

/**
 * Creates an elevated Supabase admin client (bypasses RLS) when SUPABASE_SECRET_KEY is configured.
 */
export function getSupabaseAdminClient() {
  return createAdminClient();
}

/**
 * Verifies a Supabase user JWT or publishable/secret key via @supabase/server/core.
 */
export async function verifySupabaseToken(token: string) {
  return verifyCredentials({ token, apikey: null }, { auth: 'user' });
}
