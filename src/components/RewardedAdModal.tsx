import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Loader2,
  Lock,
  Play,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { AdSettings, BibleBook, QuizQuestion } from '../types.ts';
import { apiRequest } from '../utils/api.ts';
import {
  markLocalUnlocked,
  saveOfflineBook,
  verifyBundleChecksum,
} from '../utils/offlineDb.ts';
import {
  AD_UNAVAILABLE_MESSAGE,
  loadAndShowRewardedAd,
} from '../services/admobService.ts';
import { auth } from '../firebase.ts';
import {
  saveBookDownloadToFirestore,
  saveBookUnlockToFirestore,
} from '../services/firestoreBookRecords.ts';

interface RewardedAdModalProps {
  book: BibleBook | null;
  adSettings: AdSettings;
  isAlreadyUnlocked: boolean;
  onClose: () => void;
  onDownloadComplete: (bookId: string) => void;
}

type Step = 'info' | 'watching_ad' | 'ad_failed' | 'downloading' | 'completed' | 'error';

interface RewardSessionResponse {
  already_unlocked: boolean;
  ads_bypassed?: boolean;
  challenge_id?: string;
  book_id: string;
  subject_id: string;
  custom_data?: string;
  ad_unit_id?: string;
}

export const RewardedAdModal: React.FC<RewardedAdModalProps> = ({
  book,
  adSettings,
  isAlreadyUnlocked,
  onClose,
  onDownloadComplete,
}) => {
  const [step, setStep] = useState<Step>('info');
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [errorMessage, setErrorMessage] = useState('');
  const [statusNote, setStatusNote] = useState('');
  const inFlightRef = useRef(false);

  useEffect(() => {
    if (!book) return;
    setStep('info');
    setDownloadProgress(0);
    setErrorMessage('');
    setStatusNote('');
    inFlightRef.current = false;
  }, [book?.book_id]);

  if (!book) return null;

  const isFreeOrUnlocked = book.is_free || isAlreadyUnlocked;
  const requiresRewardedAd =
    !isFreeOrUnlocked && adSettings.ads_enabled && adSettings.rewarded_enabled;

  const downloadBookContent = async () => {
    setStep('downloading');
    setDownloadProgress(20);
    try {
      const data = await apiRequest<{
        book: BibleBook;
        viq_questions: QuizQuestion[];
        dq_questions: QuizQuestion[];
        hbq_questions?: QuizQuestion[];
        content_version: number;
        file_checksum: string;
      }>(`/api/books/${book.book_id}/questions`);

      const viqList = Array.isArray(data?.viq_questions) ? data.viq_questions : [];
      const dqList = Array.isArray(data?.dq_questions) ? data.dq_questions : [];
      const hbqList = Array.isArray(data?.hbq_questions) ? data.hbq_questions : [];
      setDownloadProgress(65);
      const valid = await verifyBundleChecksum(
        book.book_id,
        viqList,
        dqList,
        hbqList,
        data.file_checksum
      );
      if (!valid) {
        throw new Error('File integrity checksum mismatch. Please retry download.');
      }

      await saveOfflineBook({
        book_id: book.book_id,
        content_version: data.content_version,
        file_checksum: data.file_checksum,
        downloaded_at: new Date().toISOString(),
        viq_questions: viqList,
        dq_questions: dqList,
        hbq_questions: hbqList,
      });

      const firebaseUid = auth.currentUser?.uid;
      if (firebaseUid && auth.currentUser?.emailVerified) {
        await saveBookDownloadToFirestore({
          uid: firebaseUid,
          bookId: book.book_id,
          contentVersion: data.content_version,
          fileChecksum: data.file_checksum,
          isFreeBook: book.is_free,
        }).catch(() => {
          // Offline or temporary Firestore sync delay does not discard saved IndexedDB bundle
        });
      }

      setDownloadProgress(100);
      setStep('completed');
      onDownloadComplete(book.book_id);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Network interrupted while downloading book.'
      );
      setStep('error');
    }
  };

  const startUnlockOrDownload = async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setErrorMessage('');

    try {
      if (!requiresRewardedAd) {
        if (!book.is_free && !isAlreadyUnlocked) {
          // Only when ads are explicitly disabled in admin settings
          await apiRequest('/api/ads/reward-verify', {
            method: 'POST',
            body: JSON.stringify({
              book_id: book.book_id,
              reward_earned: false,
            }),
          });
          markLocalUnlocked(book.book_id);
        }
        await downloadBookContent();
        return;
      }

      setStep('watching_ad');
      setStatusNote('Requesting rewarded advertisement session...');

      const session = await apiRequest<RewardSessionResponse>('/api/ads/reward-session', {
        method: 'POST',
        body: JSON.stringify({ book_id: book.book_id }),
      });

      if (session.already_unlocked || session.ads_bypassed) {
        markLocalUnlocked(book.book_id);
        await downloadBookContent();
        return;
      }

      if (!session.challenge_id || !session.custom_data) {
        setErrorMessage(AD_UNAVAILABLE_MESSAGE);
        setStep('ad_failed');
        return;
      }

      setStatusNote('Loading Google AdMob rewarded video...');
      const adResult = await loadAndShowRewardedAd({
        adSettings,
        userId: session.subject_id,
        customData: session.custom_data,
        adUnitIdOverride: session.ad_unit_id,
      });

      if (adResult.outcome === 'in_progress') {
        return;
      }

      if (adResult.outcome !== 'earned' || !adResult.rewardEarned) {
        setErrorMessage(
          adResult.outcome === 'closed_without_reward'
            ? adResult.message
            : AD_UNAVAILABLE_MESSAGE
        );
        setStep('ad_failed');
        return;
      }

      setStatusNote('Reward earned. Confirming unlock on server...');
      const verifyRes = await apiRequest<{
        unlocked: boolean;
        book_id: string;
        ssv_verified?: boolean;
      }>('/api/ads/reward-verify', {
        method: 'POST',
        body: JSON.stringify({
          book_id: book.book_id,
          challenge_id: session.challenge_id,
          reward_token: session.challenge_id,
          reward_earned: true,
        }),
      });

      if (!verifyRes.unlocked) {
        setErrorMessage('Reward verification was not confirmed by server.');
        setStep('ad_failed');
        return;
      }

      markLocalUnlocked(book.book_id);

      const firebaseUid = auth.currentUser?.uid;
      if (firebaseUid && auth.currentUser?.emailVerified) {
        await saveBookUnlockToFirestore({
          uid: firebaseUid,
          bookId: book.book_id,
          unlockMethod: 'admob_rewarded',
          rewardVerificationId: session.challenge_id,
          adUnitId: session.ad_unit_id || adSettings.rewarded_ad_unit_id,
          rewardItem: adResult.rewardItem?.type || 'book_unlock',
          rewardAmount: adResult.rewardItem?.amount ?? 1,
          ssvVerified: Boolean(verifyRes.ssv_verified),
        }).catch(() => {
          // Local & server unlock already persisted
        });
      }

      await downloadBookContent();
    } catch (err) {
      setErrorMessage(
        err instanceof Error && err.message
          ? err.message
          : AD_UNAVAILABLE_MESSAGE
      );
      setStep('ad_failed');
    } finally {
      inFlightRef.current = false;
    }
  };

  const sizeKb = Math.max(2, Math.ceil((book.file_size || 2048) / 1024));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-stone-950/60 backdrop-blur-xs">
      <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-stone-200 dark:border-slate-800">
          <div>
            <h3 className="text-base font-semibold text-stone-900 dark:text-slate-100">
              {book.english_name} <span className="font-nepali">({book.nepali_name})</span>
            </h3>
            <p className="text-xs text-stone-500 dark:text-slate-400 tabular-nums">
              Version v{book.content_version} · ~{sizeKb} KB · VIQ {book.published_viq_count ?? 0} / DQ {book.published_dq_count ?? 0} / HBQ {book.published_hbq_count ?? 0}
            </p>
          </div>
          <button
            type="button"
            disabled={step === 'watching_ad' || step === 'downloading'}
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-stone-500 hover:bg-stone-100 dark:hover:bg-slate-800 disabled:opacity-40"
            aria-label="Close download dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {step === 'info' && (
            <>
              <div className="flex items-start gap-3 text-sm text-stone-600 dark:text-slate-300">
                {isFreeOrUnlocked ? (
                  <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <Lock className="w-5 h-5 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                )}
                <p>
                  {isFreeOrUnlocked
                    ? 'This book is unlocked on your account. Download it once for full offline reading.'
                    : requiresRewardedAd
                    ? 'Watch a short advertisement to unlock this book for offline reading.'
                    : 'Advertisement unlocking is currently disabled by administrator settings. Tap Download Offline to save this book.'}
                </p>
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[44px] px-4 py-2 rounded-lg border border-stone-200 dark:border-slate-700 text-sm font-medium text-stone-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={startUnlockOrDownload}
                  className="min-h-[44px] px-5 py-2 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-sm font-semibold inline-flex items-center gap-2"
                >
                  {!requiresRewardedAd ? (
                    <>
                      <Download className="w-4 h-4" />
                      <span>Download Offline</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-4 h-4" />
                      <span>Watch Ad &amp; Download</span>
                    </>
                  )}
                </button>
              </div>
            </>
          )}

          {step === 'watching_ad' && (
            <div className="space-y-3 text-center py-4">
              <Loader2 className="w-8 h-8 animate-spin text-amber-700 mx-auto" />
              <div className="text-sm font-semibold text-stone-900 dark:text-slate-100">
                {adSettings.test_mode ? 'Loading AdMob Test Rewarded Ad' : 'Loading Rewarded Advertisement'}
              </div>
              <p className="text-xs text-stone-600 dark:text-slate-300">
                {statusNote || 'Please watch the complete advertisement to unlock offline reading.'}
              </p>
            </div>
          )}

          {step === 'downloading' && (
            <div className="space-y-3 py-2">
              <div className="flex items-center justify-between text-xs font-medium text-stone-700 dark:text-slate-200 tabular-nums">
                <span>Downloading &amp; verifying SHA-256 checksum...</span>
                <span>{downloadProgress}%</span>
              </div>
              <div className="w-full h-2.5 rounded-full bg-stone-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-amber-700 transition-all duration-300"
                  style={{ width: `${downloadProgress}%` }}
                />
              </div>
            </div>
          )}

          {step === 'completed' && (
            <div className="space-y-4 py-2">
              <div className="flex items-center gap-3 text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="w-6 h-6 shrink-0" />
                <div>
                  <div className="text-sm font-semibold">Saved for Offline Reading</div>
                  <div className="text-xs text-stone-600 dark:text-slate-300">
                    Checksum verified. VIQ, DQ, and HBQ questions are now stored locally.
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="w-full min-h-[44px] rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-sm font-semibold"
              >
                Open Book Now
              </button>
            </div>
          )}

          {(step === 'ad_failed' || step === 'error') && (
            <div className="space-y-4">
              <div className="flex items-start gap-3 text-red-700 dark:text-red-400 text-sm">
                <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">
                    {step === 'ad_failed' ? 'Rewarded Ad Required' : 'Download Interrupted'}
                  </div>
                  <p className="text-xs text-stone-600 dark:text-slate-300 mt-1">
                    {errorMessage || AD_UNAVAILABLE_MESSAGE}
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[44px] px-4 py-2 rounded-lg border border-stone-200 dark:border-slate-700 text-sm"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={startUnlockOrDownload}
                  className="min-h-[44px] px-4 py-2 rounded-lg bg-amber-700 text-white text-sm font-semibold inline-flex items-center gap-2"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>Retry</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
