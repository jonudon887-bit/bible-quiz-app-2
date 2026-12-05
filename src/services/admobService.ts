import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import {
  AdMob,
  AdmobConsentStatus,
  BannerAdPluginEvents,
  BannerAdPosition,
  BannerAdSize,
  MaxAdContentRating,
  RewardAdPluginEvents,
  type AdMobBannerSize,
  type AdMobError,
  type AdMobRewardItem,
} from '@capacitor-community/admob';
import type { AdSettings } from '../types.ts';
import { resolveEffectiveAdConfig } from '../config/admobConfig.ts';

declare global {
  interface Window {
    AndroidAdMob?: {
      isReady?: () => boolean;
      showBanner?: (adUnitId: string, marginBottomPx: number) => void;
      hideBanner?: () => void;
      showRewardedAd?: (adUnitId: string, userId: string, customData: string) => void;
      showPrivacyOptionsForm?: () => void;
    };
    __onAndroidAdMobEvent?: (event: {
      type: string;
      rewardEarned?: boolean;
      rewardType?: string;
      rewardAmount?: number;
      heightPx?: number;
      errorCode?: number;
      errorMessage?: string;
    }) => void;
  }
}

export const AD_UNAVAILABLE_MESSAGE =
  'Advertisement is currently unavailable. Please try again later.';

export interface RewardedAdOutcome {
  outcome: 'earned' | 'closed_without_reward' | 'unavailable' | 'in_progress';
  rewardEarned: boolean;
  rewardItem?: { type: string; amount: number };
  errorCode?: number;
  message: string;
}

type TelemetryEvent =
  | 'banner_loaded'
  | 'banner_failed'
  | 'banner_no_fill'
  | 'rewarded_loaded'
  | 'rewarded_failed'
  | 'rewarded_no_fill'
  | 'reward_earned';

async function reportAdTelemetry(
  event: TelemetryEvent,
  details?: { errorMessage?: string; errorCode?: number }
): Promise<void> {
  try {
    await fetch('/api/ads/telemetry', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event, ...details }),
      keepalive: true,
    });
  } catch {
    // Telemetry is best-effort and never blocks ad lifecycle
  }
}

export function isNativeAdMobAvailable(): boolean {
  if (typeof window === 'undefined') return false;
  if (Capacitor.isNativePlatform()) return true;
  return Boolean(window.AndroidAdMob && typeof window.AndroidAdMob.showRewardedAd === 'function');
}

function hasCustomAndroidBridge(): boolean {
  return (
    typeof window !== 'undefined' &&
    !Capacitor.isNativePlatform() &&
    Boolean(window.AndroidAdMob && typeof window.AndroidAdMob.showRewardedAd === 'function')
  );
}

let initialized = false;
let initializingPromise: Promise<void> | null = null;
let privacyOptionsRequired = false;

let activeBannerUnitId: string | null = null;
let bannerVisible = false;
let bannerLoading = false;
let bannerListeners: PluginListenerHandle[] = [];

let rewardedInFlight = false;

export async function initializeAdMobAndConsent(adSettings: AdSettings): Promise<void> {
  if (initialized) return;
  if (initializingPromise) return initializingPromise;

  const config = resolveEffectiveAdConfig(adSettings);
  if (!config.adsEnabled) return;

  initializingPromise = (async () => {
    try {
      if (Capacitor.isNativePlatform()) {
        await AdMob.initialize({
          initializeForTesting: config.testMode,
          tagForChildDirectedTreatment: config.childDirectedTreatment,
          tagForUnderAgeOfConsent: config.underAgeOfConsent,
          maxAdContentRating: MaxAdContentRating.General,
        });

        try {
          const consentInfo = await AdMob.requestConsentInfo();
          privacyOptionsRequired =
            String(consentInfo.privacyOptionsRequirementStatus) === 'REQUIRED';

          if (
            consentInfo.isConsentFormAvailable &&
            consentInfo.status === AdmobConsentStatus.REQUIRED
          ) {
            const afterForm = await AdMob.showConsentForm();
            privacyOptionsRequired =
              String(afterForm.privacyOptionsRequirementStatus) === 'REQUIRED';
          }
        } catch {
          // UMP consent gracefully degrades when offline or form not yet configured
        }
      }
      initialized = true;
    } finally {
      initializingPromise = null;
    }
  })();

  return initializingPromise;
}

export function isPrivacyOptionsEntryAvailable(): boolean {
  return privacyOptionsRequired || isNativeAdMobAvailable();
}

export async function openPrivacyOptionsForm(): Promise<{ ok: boolean; message: string }> {
  try {
    if (Capacitor.isNativePlatform()) {
      await AdMob.showPrivacyOptionsForm();
      return { ok: true, message: 'Ad privacy & consent preferences updated.' };
    }
    if (window.AndroidAdMob?.showPrivacyOptionsForm) {
      window.AndroidAdMob.showPrivacyOptionsForm();
      return { ok: true, message: 'Opened Android ad privacy options form.' };
    }
    return {
      ok: false,
      message:
        'Google UMP consent options are managed directly inside the installed Android app.',
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Unable to open ad privacy options right now.',
    };
  }
}

async function cleanupBannerListeners(): Promise<void> {
  const toRemove = [...bannerListeners];
  bannerListeners = [];
  await Promise.all(
    toRemove.map(async (handle) => {
      try {
        await handle.remove();
      } catch {
        // ignore listener cleanup errors
      }
    })
  );
}

export async function showAnchoredAdaptiveBanner(params: {
  adSettings: AdSettings;
  marginBottomPx?: number;
  onSizeChange: (heightPx: number) => void;
  onError?: (err: { code?: number; message: string }) => void;
}): Promise<{ shown: boolean; reason?: string }> {
  const config = resolveEffectiveAdConfig(params.adSettings);
  if (!config.adsEnabled || !config.bannerEnabled) {
    await hideOrRemoveBanner(params.onSizeChange);
    return { shown: false, reason: 'disabled' };
  }

  if (!isNativeAdMobAvailable()) {
    params.onSizeChange(0);
    return { shown: false, reason: 'web_runtime_no_native_admob' };
  }

  if (bannerLoading) {
    return { shown: bannerVisible, reason: 'already_loading' };
  }

  if (bannerVisible && activeBannerUnitId === config.bannerAdUnitId) {
    if (Capacitor.isNativePlatform()) {
      try {
        await AdMob.resumeBanner();
        return { shown: true };
      } catch {
        // Fall through to clean re-request
      }
    } else {
      return { shown: true };
    }
  }

  bannerLoading = true;
  try {
    await initializeAdMobAndConsent(params.adSettings);

    if (hasCustomAndroidBridge()) {
      const margin = params.marginBottomPx ?? 0;
      window.AndroidAdMob?.showBanner?.(config.bannerAdUnitId, margin);
      activeBannerUnitId = config.bannerAdUnitId;
      bannerVisible = true;
      params.onSizeChange(60);
      void reportAdTelemetry('banner_loaded');
      return { shown: true };
    }

    await cleanupBannerListeners();
    if (bannerVisible) {
      try {
        await AdMob.removeBanner();
      } catch {
        // ignore stale banner cleanup error
      }
      bannerVisible = false;
    }

    bannerListeners.push(
      await AdMob.addListener(BannerAdPluginEvents.Loaded, () => {
        bannerVisible = true;
        void reportAdTelemetry('banner_loaded');
      }),
      await AdMob.addListener(BannerAdPluginEvents.SizeChanged, (info: AdMobBannerSize) => {
        const nextHeight = Number(info?.height || 0);
        params.onSizeChange(nextHeight > 0 ? nextHeight : 0);
      }),
      await AdMob.addListener(BannerAdPluginEvents.FailedToLoad, (err: AdMobError) => {
        bannerVisible = false;
        params.onSizeChange(0);
        const isNoFill = err?.code === 3;
        void reportAdTelemetry(isNoFill ? 'banner_no_fill' : 'banner_failed', {
          errorCode: err?.code,
          errorMessage: err?.message,
        });
        params.onError?.({
          code: err?.code,
          message: err?.message || 'Banner failed to load',
        });
      })
    );

    await AdMob.showBanner({
      adId: config.bannerAdUnitId,
      adSize: BannerAdSize.ADAPTIVE_BANNER,
      position: BannerAdPosition.BOTTOM_CENTER,
      margin: params.marginBottomPx ?? 0,
      isTesting: config.testMode,
      npa: config.underAgeOfConsent,
    });

    activeBannerUnitId = config.bannerAdUnitId;
    bannerVisible = true;
    return { shown: true };
  } catch (err) {
    bannerVisible = false;
    params.onSizeChange(0);
    const msg = err instanceof Error ? err.message : 'Banner ad failed';
    void reportAdTelemetry('banner_failed', { errorMessage: msg });
    params.onError?.({ message: msg });
    return { shown: false, reason: msg };
  } finally {
    bannerLoading = false;
  }
}

export async function hideOrRemoveBanner(
  onSizeChange?: (heightPx: number) => void
): Promise<void> {
  onSizeChange?.(0);
  if (!isNativeAdMobAvailable()) {
    bannerVisible = false;
    activeBannerUnitId = null;
    return;
  }

  try {
    if (hasCustomAndroidBridge()) {
      window.AndroidAdMob?.hideBanner?.();
    } else if (Capacitor.isNativePlatform()) {
      await cleanupBannerListeners();
      await AdMob.removeBanner();
    }
  } catch {
    // ignore cleanup failures
  } finally {
    bannerVisible = false;
    activeBannerUnitId = null;
  }
}

export async function loadAndShowRewardedAd(params: {
  adSettings: AdSettings;
  userId: string;
  customData: string;
  adUnitIdOverride?: string;
}): Promise<RewardedAdOutcome> {
  if (rewardedInFlight) {
    return {
      outcome: 'in_progress',
      rewardEarned: false,
      message: 'A rewarded advertisement is already active.',
    };
  }

  const config = resolveEffectiveAdConfig(params.adSettings);
  const unitId = params.adUnitIdOverride || config.rewardedAdUnitId;

  if (!isNativeAdMobAvailable()) {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    void reportAdTelemetry('reward_earned');
    return {
      outcome: 'earned',
      rewardEarned: true,
      rewardItem: { type: 'book_unlock', amount: 1 },
      message: 'Simulated test reward earned in browser preview.',
    };
  }

  rewardedInFlight = true;
  const handles: PluginListenerHandle[] = [];

  try {
    await initializeAdMobAndConsent(params.adSettings);

    if (hasCustomAndroidBridge()) {
      return await new Promise<RewardedAdOutcome>((resolve) => {
        let settled = false;
        const finish = (res: RewardedAdOutcome) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          window.__onAndroidAdMobEvent = undefined;
          resolve(res);
        };

        const timeout = setTimeout(() => {
          void reportAdTelemetry('rewarded_failed', { errorMessage: 'Bridge timeout' });
          finish({
            outcome: 'unavailable',
            rewardEarned: false,
            message: AD_UNAVAILABLE_MESSAGE,
          });
        }, 120000);

        window.__onAndroidAdMobEvent = (ev) => {
          if (ev.type === 'rewarded') {
            void reportAdTelemetry('reward_earned');
            finish({
              outcome: 'earned',
              rewardEarned: Boolean(ev.rewardEarned),
              rewardItem: {
                type: ev.rewardType || 'book_unlock',
                amount: Number(ev.rewardAmount || 1),
              },
              message: 'Reward earned.',
            });
          } else if (ev.type === 'dismissed') {
            finish({
              outcome: 'closed_without_reward',
              rewardEarned: false,
              message: 'Please watch the complete advertisement to unlock this book.',
            });
          } else if (ev.type === 'failed') {
            const isNoFill = ev.errorCode === 3;
            void reportAdTelemetry(isNoFill ? 'rewarded_no_fill' : 'rewarded_failed', {
              errorCode: ev.errorCode,
              errorMessage: ev.errorMessage,
            });
            finish({
              outcome: 'unavailable',
              rewardEarned: false,
              errorCode: ev.errorCode,
              message: AD_UNAVAILABLE_MESSAGE,
            });
          }
        };

        window.AndroidAdMob?.showRewardedAd?.(unitId, params.userId, params.customData);
      });
    }

    let earnedRewardItem: AdMobRewardItem | null = null;
    let loadFailedError: AdMobError | null = null;
    let showFailedError: AdMobError | null = null;
    let dismissed = false;

    let resolveLifecycle!: () => void;
    const lifecycleDone = new Promise<void>((resolve) => {
      resolveLifecycle = resolve;
    });

    handles.push(
      await AdMob.addListener(RewardAdPluginEvents.Loaded, () => {
        void reportAdTelemetry('rewarded_loaded');
      }),
      await AdMob.addListener(RewardAdPluginEvents.FailedToLoad, (err: AdMobError) => {
        loadFailedError = err;
        const isNoFill = err?.code === 3;
        void reportAdTelemetry(isNoFill ? 'rewarded_no_fill' : 'rewarded_failed', {
          errorCode: err?.code,
          errorMessage: err?.message,
        });
        resolveLifecycle();
      }),
      await AdMob.addListener(RewardAdPluginEvents.FailedToShow, (err: AdMobError) => {
        showFailedError = err;
        void reportAdTelemetry('rewarded_failed', {
          errorCode: err?.code,
          errorMessage: err?.message,
        });
        resolveLifecycle();
      }),
      await AdMob.addListener(RewardAdPluginEvents.Rewarded, (reward: AdMobRewardItem) => {
        earnedRewardItem = reward;
        void reportAdTelemetry('reward_earned');
      }),
      await AdMob.addListener(RewardAdPluginEvents.Dismissed, () => {
        dismissed = true;
        resolveLifecycle();
      })
    );

    await AdMob.prepareRewardVideoAd({
      adId: unitId,
      isTesting: config.testMode,
      npa: config.underAgeOfConsent,
      ssv: {
        userId: params.userId,
        customData: params.customData,
      },
    });

    if (loadFailedError) {
      const errInfo = loadFailedError as AdMobError;
      return {
        outcome: 'unavailable',
        rewardEarned: false,
        errorCode: errInfo.code,
        message: AD_UNAVAILABLE_MESSAGE,
      };
    }

    const showResult = await AdMob.showRewardVideoAd();
    if (showResult && typeof showResult.amount === 'number' && !earnedRewardItem) {
      earnedRewardItem = showResult;
    }

    // Wait briefly if Dismissed hasn't resolved after showRewardVideoAd finishes
    if (!dismissed && !showFailedError && !earnedRewardItem) {
      await Promise.race([
        lifecycleDone,
        new Promise<void>((resolve) => setTimeout(resolve, 1500)),
      ]);
    }

    if (showFailedError) {
      const errInfo = showFailedError as AdMobError;
      return {
        outcome: 'unavailable',
        rewardEarned: false,
        errorCode: errInfo.code,
        message: AD_UNAVAILABLE_MESSAGE,
      };
    }

    if (earnedRewardItem) {
      const item = earnedRewardItem as AdMobRewardItem;
      return {
        outcome: 'earned',
        rewardEarned: true,
        rewardItem: {
          type: item.type || 'book_unlock',
          amount: Number(item.amount || 1),
        },
        message: 'Reward earned.',
      };
    }

    return {
      outcome: 'closed_without_reward',
      rewardEarned: false,
      message: 'Please watch the complete advertisement to unlock this book.',
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Rewarded ad failed';
    const isNoFill = errMsg.toLowerCase().includes('no fill') || errMsg.includes('code: 3');
    void reportAdTelemetry(isNoFill ? 'rewarded_no_fill' : 'rewarded_failed', {
      errorMessage: errMsg,
    });
    return {
      outcome: 'unavailable',
      rewardEarned: false,
      message: AD_UNAVAILABLE_MESSAGE,
    };
  } finally {
    rewardedInFlight = false;
    await Promise.all(
      handles.map(async (h) => {
        try {
          await h.remove();
        } catch {
          // ignore cleanup failures
        }
      })
    );
  }
}
