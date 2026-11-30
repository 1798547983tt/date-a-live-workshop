import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { CARD_ID } from '../shared/card-catalog.js';

function detectCwebp() {
  if (process.env.CWEBP_BIN) return [process.env.CWEBP_BIN];
  try {
    execFileSync('cwebp', ['-version'], { stdio: 'ignore', timeout: 2000, windowsHide: true });
    return ['cwebp'];
  } catch {
    return null;
  }
}

export function loadConfig(overrides = {}) {
  const port = Number(overrides.port ?? process.env.PORT ?? 8790);
  const publicOrigin = String(overrides.publicOrigin ?? process.env.PUBLIC_ORIGIN ?? `http://localhost:${port}`).replace(/\/+$/, '');
  const isHttps = publicOrigin.startsWith('https://');
  const devLogin = Boolean(overrides.devLogin ?? (process.env.DEV_LOGIN === '1' && !isHttps));

  const idHashKey = String(overrides.idHashKey ?? process.env.ID_HASH_KEY ?? (isHttps ? '' : 'dev-local-only-not-for-prod'));
  if (isHttps && (!idHashKey || idHashKey === 'dev-local-only-not-for-prod')) {
    throw new Error('生产环境（HTTPS）必须配置独立的 ID_HASH_KEY 环境变量');
  }

  return {
    cardId: CARD_ID,
    cardName: '约会大作战',
    port,
    host: String(overrides.host ?? process.env.HOST ?? '0.0.0.0'),
    publicOrigin,
    trustProxy: Boolean(overrides.trustProxy ?? process.env.TRUST_PROXY === '1'),
    dataDir: resolve(overrides.dataDir ?? process.env.DATA_DIR ?? resolve(import.meta.dirname, '..', 'data')),
    staticRoot: resolve(overrides.staticRoot ?? resolve(import.meta.dirname, '..', 'web')),
    sessionDays: 30,
    defaultMaxUploadMb: 20,
    maxUploadCeilingMb: 200,
    idHashKey,
    devLogin,
    adminDiscordIds: new Set(
      String(overrides.adminDiscordIds ?? process.env.ADMIN_DISCORD_IDS ?? '')
        .split(/[,\s]+/)
        .map(s => s.trim())
        .filter(Boolean),
    ),
    cwebp: overrides.cwebp !== undefined ? overrides.cwebp : detectCwebp(),
    discord: {
      clientId: String(overrides.discord?.clientId ?? process.env.DISCORD_CLIENT_ID ?? '').trim(),
      clientSecret: String(overrides.discord?.clientSecret ?? process.env.DISCORD_CLIENT_SECRET ?? '').trim(),
      apiBase: String(overrides.discord?.apiBase ?? process.env.DISCORD_API_BASE ?? 'https://discord.com').replace(/\/+$/, ''),
      cdnBase: String(overrides.discord?.cdnBase ?? process.env.DISCORD_CDN_BASE ?? 'https://cdn.discordapp.com').replace(/\/+$/, ''),
    },
  };
}

export const loginConfigured = config => Boolean(config.discord.clientId && config.discord.clientSecret);
