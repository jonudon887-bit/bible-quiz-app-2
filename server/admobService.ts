import crypto from 'node:crypto';
import type { AdSettings, AdTelemetrySnapshot, RewardSessionChallenge } from '../src/types.ts';

export const ADMOB_TEST_IDS = {
  APP_ID: 'ca-app-pub-3940256099942544~3347511713',
  BANNER_AD_UNIT_ID: 'ca-app-pub-3940256099942544/9214589741',
  REWARDED_AD_UNIT_ID: 'ca-app-pub-3940256099942544/5224354917',
} as const;

export const ADMOB_VERIFIER_KEYS_URL =
  'https://www.gstatic.com/admob/reward/verifier-keys.json';

interface VerifierKeyEntry {
  keyId: number;
  pem: string;
  base64: string;
}

let cachedVerifierKeys: VerifierKeyEntry[] = [];
let verifierKeysFetchedAt = 0;

const telemetry: AdTelemetrySnapshot = {
  banner_loaded: 0,
  banner_failed: 0,
  banner_no_fill: 0,
  rewarded_loaded: 0,
  rewarded_failed: 0,
  rewarded_no_fill: 0,
  reward_earned: 0,
  ssv_verified: 0,
};

export function resolveServerAdConfig(adSettings: AdSettings): {
  adsEnabled: boolean;
  testMode: boolean;
  bannerEnabled: boolean;
  rewardedEnabled: boolean;
  appId: string;
  bannerAdUnitId: string;
  rewardedAdUnitId: string;
  childDirectedTreatment: boolean;
  underAgeOfConsent: boolean;
  strictSsvRequired: boolean;
} {
  const envAdsEnabled =
    process.env.ADS_ENABLED !== undefined
      ? process.env.ADS_ENABLED.trim().toLowerCase() !== 'false'
      : true;
  const envTestMode =
    process.env.ADS_TEST_MODE !== undefined
      ? process.env.ADS_TEST_MODE.trim().toLowerCase() !== 'false'
      : undefined;
  const envStrictSsv =
    process.env.ADMOB_STRICT_SSV !== undefined
      ? process.env.ADMOB_STRICT_SSV.trim().toLowerCase() === 'true'
      : undefined;

  const testMode = envTestMode !== undefined ? envTestMode : Boolean(adSettings.test_mode);
  const adsEnabled = envAdsEnabled && Boolean(adSettings.ads_enabled);

  const rawAppId = (process.env.ADMOB_APP_ID || adSettings.app_id || '').trim();
  const rawBanner = (
    process.env.ADMOB_BANNER_AD_UNIT_ID ||
    adSettings.banner_ad_unit_id ||
    ''
  ).trim();
  const rawRewarded = (
    process.env.ADMOB_REWARDED_AD_UNIT_ID ||
    adSettings.rewarded_ad_unit_id ||
    ''
  ).trim();

  const isPlaceholder = (val: string) =>
    !val || val.includes('REPLACE_WITH_PRODUCTION');

  return {
    adsEnabled,
    testMode,
    bannerEnabled: adsEnabled && Boolean(adSettings.banner_enabled),
    rewardedEnabled: adsEnabled && Boolean(adSettings.rewarded_enabled),
    appId:
      testMode || isPlaceholder(rawAppId) ? ADMOB_TEST_IDS.APP_ID : rawAppId,
    bannerAdUnitId:
      testMode || isPlaceholder(rawBanner)
        ? ADMOB_TEST_IDS.BANNER_AD_UNIT_ID
        : rawBanner,
    rewardedAdUnitId:
      testMode || isPlaceholder(rawRewarded)
        ? ADMOB_TEST_IDS.REWARDED_AD_UNIT_ID
        : rawRewarded,
    childDirectedTreatment: Boolean(adSettings.child_directed_treatment),
    underAgeOfConsent: Boolean(adSettings.under_age_of_consent),
    strictSsvRequired:
      envStrictSsv !== undefined
        ? envStrictSsv
        : Boolean(adSettings.strict_ssv_required),
  };
}

export function createRewardSessionChallenge(params: {
  bookId: string;
  subjectId: string;
  adUnitId: string;
  hmacSecret: string;
}): RewardSessionChallenge {
  const challengeId = `rwc_${crypto.randomUUID().replace(/-/g, '')}`;
  const createdAt = new Date().toISOString();
  const expiresAt = Date.now() + 20 * 60 * 1000; // 20 minute challenge window

  const payload = JSON.stringify({
    cid: challengeId,
    bid: params.bookId,
    sid: params.subjectId,
    exp: expiresAt,
  });
  const encodedPayload = Buffer.from(payload, 'utf-8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', params.hmacSecret)
    .update(encodedPayload)
    .digest('base64url');

  // Google AdMob SSV custom_data max length is 1024 chars
  const customData = `${encodedPayload}.${sig}`;

  return {
    challenge_id: challengeId,
    book_id: params.bookId,
    subject_id: params.subjectId,
    ad_unit_id: params.adUnitId,
    custom_data: customData,
    created_at: createdAt,
    expires_at: expiresAt,
    ssv_verified: false,
    redeemed: false,
  };
}

export function verifyChallengeCustomData(
  customData: string,
  hmacSecret: string
): { challengeId: string; bookId: string; subjectId: string; exp: number } | null {
  if (!customData || typeof customData !== 'string') return null;
  const parts = customData.split('.');
  if (parts.length !== 2) return null;
  const [encodedPayload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', hmacSecret)
    .update(encodedPayload)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf-8')
    ) as { cid?: string; bid?: string; sid?: string; exp?: number };
    if (!parsed.cid || !parsed.bid || !parsed.sid || typeof parsed.exp !== 'number') {
      return null;
    }
    return {
      challengeId: parsed.cid,
      bookId: parsed.bid,
      subjectId: parsed.sid,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

async function getGoogleAdMobVerifierKeys(forceRefresh = false): Promise<VerifierKeyEntry[]> {
  const now = Date.now();
  if (!forceRefresh && cachedVerifierKeys.length > 0 && now - verifierKeysFetchedAt < 12 * 60 * 60 * 1000) {
    return cachedVerifierKeys;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(ADMOB_VERIFIER_KEYS_URL, {
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Failed to fetch AdMob verifier keys (HTTP ${res.status})`);
    }
    const json = (await res.json()) as { keys?: VerifierKeyEntry[] };
    if (Array.isArray(json.keys) && json.keys.length > 0) {
      cachedVerifierKeys = json.keys;
      verifierKeysFetchedAt = now;
    }
    return cachedVerifierKeys;
  } finally {
    clearTimeout(timer);
  }
}

export function verifyEcdsaSignatureWithPem(
  messageToVerify: string,
  signatureBase64Url: string,
  pemPublicKey: string
): boolean {
  try {
    const verifier = crypto.createVerify('SHA256');
    verifier.update(messageToVerify, 'utf-8');
    verifier.end();
    // Google AdMob sends URL-safe base64 DER-encoded ECDSA signature
    const normalizedB64 = signatureBase64Url.replace(/-/g, '+').replace(/_/g, '/');
    const padLength = (4 - (normalizedB64.length % 4)) % 4;
    const sigBuffer = Buffer.from(normalizedB64 + '='.repeat(padLength), 'base64');
    return verifier.verify(pemPublicKey, sigBuffer);
  } catch {
    return false;
  }
}

export async function verifyGoogleAdMobSsvCallback(params: {
  rawQueryString: string;
  keyId: number;
  signature: string;
  overridePemKey?: string;
}): Promise<{ verified: boolean; reason?: string }> {
  const sigToken = '&signature=';
  const sigIdx = params.rawQueryString.indexOf(sigToken);
  if (sigIdx <= 0) {
    return { verified: false, reason: 'Malformed SSV query string missing &signature= parameter.' };
  }

  const contentToVerify = params.rawQueryString.slice(0, sigIdx);

  if (params.overridePemKey) {
    const ok = verifyEcdsaSignatureWithPem(
      contentToVerify,
      params.signature,
      params.overridePemKey
    );
    return ok ? { verified: true } : { verified: false, reason: 'Invalid ECDSA signature.' };
  }

  try {
    let keys = await getGoogleAdMobVerifierKeys(false);
    let keyEntry = keys.find((k) => Number(k.keyId) === Number(params.keyId));
    if (!keyEntry) {
      keys = await getGoogleAdMobVerifierKeys(true);
      keyEntry = keys.find((k) => Number(k.keyId) === Number(params.keyId));
    }
    if (!keyEntry || !keyEntry.pem) {
      return { verified: false, reason: `Unknown AdMob verifier key_id=${params.keyId}` };
    }
    const ok = verifyEcdsaSignatureWithPem(contentToVerify, params.signature, keyEntry.pem);
    return ok ? { verified: true } : { verified: false, reason: 'AdMob ECDSA signature verification failed.' };
  } catch (err) {
    return {
      verified: false,
      reason: err instanceof Error ? err.message : 'Unable to fetch AdMob verifier keys.',
    };
  }
}

export type AdTelemetryEventType =
  | 'banner_loaded'
  | 'banner_failed'
  | 'banner_no_fill'
  | 'rewarded_loaded'
  | 'rewarded_failed'
  | 'rewarded_no_fill'
  | 'reward_earned'
  | 'ssv_verified';

export function recordAdTelemetry(
  eventType: AdTelemetryEventType,
  details?: { errorMessage?: string; errorCode?: number }
) {
  telemetry[eventType] += 1;
  telemetry.last_event_at = new Date().toISOString();
  if (details?.errorMessage) {
    telemetry.last_error = details.errorMessage.slice(0, 240);
  }
  if (typeof details?.errorCode === 'number') {
    telemetry.last_error_code = details.errorCode;
  }
}

export function getAdTelemetrySnapshot(): AdTelemetrySnapshot {
  return { ...telemetry };
}
