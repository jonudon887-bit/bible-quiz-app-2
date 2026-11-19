import React, { useEffect, useRef } from 'react';
import type { AdSettings, BibleBook } from '../types.ts';
import type { AppRoute } from './DrawerNav.tsx';
import {
  hideOrRemoveBanner,
  isNativeAdMobAvailable,
  showAnchoredAdaptiveBanner,
} from '../services/admobService.ts';

interface AdMobBannerProps {
  route: AppRoute;
  activeBook: BibleBook | null;
  adSettings: AdSettings;
  isOnline: boolean;
  hasBlockingModal: boolean;
  onBannerHeightChange: (heightPx: number) => void;
}

const PERMITTED_BANNER_ROUTES: ReadonlySet<AppRoute> = new Set([
  'home',
  'books',
  'reader',
]);

export const AdMobBanner: React.FC<AdMobBannerProps> = ({
  route,
  activeBook,
  adSettings,
  isOnline,
  hasBlockingModal,
  onBannerHeightChange,
}) => {
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryAttemptsRef = useRef(0);

  const isFreeGenesisReader = route === 'reader' && Boolean(activeBook?.is_free);
  const shouldDisplayBanner =
    isOnline &&
    !hasBlockingModal &&
    adSettings.ads_enabled &&
    adSettings.banner_enabled &&
    PERMITTED_BANNER_ROUTES.has(route) &&
    !isFreeGenesisReader;

  // Lift native banner above the 56px mobile quick navigation bar when visible outside reader
  const marginBottomPx = route !== 'reader' && typeof window !== 'undefined' && window.innerWidth < 768 ? 56 : 0;

  useEffect(() => {
    let cancelled = false;
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }

    if (!shouldDisplayBanner || !isNativeAdMobAvailable()) {
      void hideOrRemoveBanner(onBannerHeightChange);
      return () => {
        cancelled = true;
      };
    }

    const requestBanner = () => {
      if (cancelled) return;
      void showAnchoredAdaptiveBanner({
        adSettings,
        marginBottomPx,
        onSizeChange: (heightPx) => {
          if (!cancelled) {
            onBannerHeightChange(heightPx);
            if (heightPx > 0) retryAttemptsRef.current = 0;
          }
        },
        onError: () => {
          if (cancelled) return;
          onBannerHeightChange(0);
          if (retryAttemptsRef.current < 3) {
            retryAttemptsRef.current += 1;
            const delayMs = retryAttemptsRef.current * 15000;
            retryTimerRef.current = setTimeout(requestBanner, delayMs);
          }
        },
      });
    };

    requestBanner();

    return () => {
      cancelled = true;
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
    };
  }, [
    shouldDisplayBanner,
    adSettings.ads_enabled,
    adSettings.banner_enabled,
    adSettings.test_mode,
    adSettings.banner_ad_unit_id,
    marginBottomPx,
    onBannerHeightChange,
  ]);

  // Clean up banner when root unmounts
  useEffect(() => {
    return () => {
      void hideOrRemoveBanner();
    };
  }, []);

  // Native AdMob SDK renders above WebView outside dialogs; no fake web banner boxes rendered
  return null;
};
