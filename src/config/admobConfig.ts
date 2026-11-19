import type { AdSettings } from '../types.ts';

export const ADMOB_TEST_IDS = {
  APP_ID: 'ca-app-pub-3940256099942544~3347511713',
  BANNER_AD_UNIT_ID: 'ca-app-pub-3940256099942544/9214589741',
  REWARDED_AD_UNIT_ID: 'ca-app-pub-3940256099942544/5224354917',
} as const;

export const ADMOB_PRODUCTION_PLACEHOLDERS = {
  APP_ID: 'REPLACE_WITH_PRODUCTION_ADMOB_APP_ID',
  BANNER_AD_UNIT_ID: 'REPLACE_WITH_PRODUCTION_ADMOB_BANNER_AD_UNIT_ID',
  REWARDED_AD_UNIT_ID: 'REPLACE_WITH_PRODUCTION_ADMOB_REWARDED_AD_UNIT_ID',
} as const;

export const ADMOB_CONFIG = {
  TEST_IDS: ADMOB_TEST_IDS,
  PRODUCTION_PLACEHOLDERS: ADMOB_PRODUCTION_PLACEHOLDERS,
  DEFAULT_ENV_APP_ID:
    (import.meta?.env?.VITE_ADMOB_APP_ID as string | undefined) || ADMOB_TEST_IDS.APP_ID,
} as const;

export interface ResolvedClientAdConfig {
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
}

function isPlaceholder(value: string | undefined): boolean {
  if (!value) return true;
  const trimmed = value.trim();
  return !trimmed || trimmed.includes('REPLACE_WITH_PRODUCTION');
}

export function resolveEffectiveAdConfig(adSettings: AdSettings): ResolvedClientAdConfig {
  const testMode = Boolean(adSettings.test_mode || import.meta?.env?.DEV);
  const adsEnabled = Boolean(adSettings.ads_enabled);

  return {
    adsEnabled,
    testMode,
    bannerEnabled: adsEnabled && Boolean(adSettings.banner_enabled),
    rewardedEnabled: adsEnabled && Boolean(adSettings.rewarded_enabled),
    appId:
      testMode || isPlaceholder(adSettings.app_id)
        ? ADMOB_CONFIG.DEFAULT_ENV_APP_ID
        : (adSettings.app_id as string).trim(),
    bannerAdUnitId:
      testMode || isPlaceholder(adSettings.banner_ad_unit_id)
        ? ADMOB_TEST_IDS.BANNER_AD_UNIT_ID
        : adSettings.banner_ad_unit_id.trim(),
    rewardedAdUnitId:
      testMode || isPlaceholder(adSettings.rewarded_ad_unit_id)
        ? ADMOB_TEST_IDS.REWARDED_AD_UNIT_ID
        : adSettings.rewarded_ad_unit_id.trim(),
    childDirectedTreatment: Boolean(adSettings.child_directed_treatment),
    underAgeOfConsent: Boolean(adSettings.under_age_of_consent),
    strictSsvRequired: Boolean(adSettings.strict_ssv_required),
  };
}
