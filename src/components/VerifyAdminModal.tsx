import React, { useEffect, useState } from 'react';
import { ShieldCheck, KeyRound, AlertCircle, X, CheckCircle2, RefreshCw } from 'lucide-react';
import { apiRequest, setSessionToken } from '../utils/api';
import { OtpInput } from './OtpInput';
import type { UserAccount } from '../types';

interface VerifyAdminModalProps {
  isOpen: boolean;
  onClose: () => void;
  onVerified: (adminUser: UserAccount) => void;
}

export const VerifyAdminModal: React.FC<VerifyAdminModalProps> = ({ isOpen, onClose, onVerified }) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [requiresOtp, setRequiresOtp] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [resending, setResending] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [demoOtpCode, setDemoOtpCode] = useState('');

  useEffect(() => {
    if (!requiresOtp || resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [requiresOtp, resendCooldown]);

  if (!isOpen) return null;

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setStatusMsg('');
    setLoading(true);
    try {
      if (!requiresOtp) {
        const res = await apiRequest<{
          requiresOtp?: boolean;
          email?: string;
          message?: string;
          resendCooldownSeconds?: number;
          demoOtpCode?: string;
          deviceToken?: string;
          error?: string;
        }>('/api/auth/admin/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        });

        if (res.requiresOtp) {
          setRequiresOtp(true);
          setResendCooldown(res.resendCooldownSeconds || 60);
          setStatusMsg(res.message || '6-digit verification OTP sent.');
          if (res.demoOtpCode) setDemoOtpCode(res.demoOtpCode);
          if (res.deviceToken) {
            localStorage.setItem('nbq_admin_device_token', res.deviceToken);
          }
          setLoading(false);
          return;
        }
      } else {
        const savedDeviceToken = localStorage.getItem('nbq_admin_device_token');
        const res = await apiRequest<{
          user: UserAccount;
          sessionToken?: string;
        }>('/api/auth/admin/verify-login-otp', {
          method: 'POST',
          body: JSON.stringify({ email, otp: otpCode, device_token: savedDeviceToken }),
        });

        if (res.sessionToken) {
          setSessionToken(res.sessionToken);
        }

        if (res.user && res.user.role === 'admin') {
          localStorage.setItem('nbq_bound_admin_email', res.user.email);
          onVerified(res.user);
          onClose();
        } else {
          setError('Authorized primary administrator access required.');
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Administrator verification failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleResendOtp = async () => {
    if (resendCooldown > 0 || resending) return;
    setError('');
    setStatusMsg('');
    setResending(true);
    try {
      const savedDeviceToken = localStorage.getItem('nbq_admin_device_token');
      const res = await apiRequest<{
        ok?: boolean;
        message?: string;
        resendCooldownSeconds?: number;
        demoOtpCode?: string;
      }>('/api/auth/admin/resend-otp', {
        method: 'POST',
        body: JSON.stringify({ email, device_token: savedDeviceToken }),
      });
      setResendCooldown(res.resendCooldownSeconds || 60);
      setOtpCode('');
      if (res.demoOtpCode) setDemoOtpCode(res.demoOtpCode);
      setStatusMsg(res.message || 'A new 6-digit OTP has been sent.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to resend Admin OTP.';
      const waitMatch = msg.match(/wait\s+(\d+)\s+seconds/i);
      if (waitMatch) {
        setResendCooldown(Number(waitMatch[1]) || 60);
      }
      setError(msg);
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-stone-950/70 backdrop-blur-xs">
      <div className="relative w-full max-w-md bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden p-6 space-y-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-700 text-white flex items-center justify-center shadow-md">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-stone-900 dark:text-slate-100">
                Verify Administrator
              </h2>
              <p className="text-xs text-stone-500 dark:text-slate-400">
                Authorized Admin Device &amp; Gmail OTP Verification
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 flex items-center justify-center rounded-lg text-stone-500 hover:bg-stone-100 dark:hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <p className="text-xs text-stone-600 dark:text-slate-300">
          Enter your administrator credentials and complete email OTP verification to authorize this device and access the Admin Dashboard.
        </p>

        {error && (
          <div className="flex items-start gap-2 p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {statusMsg && !error && (
          <div className="flex items-start gap-2 p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{statusMsg}</span>
          </div>
        )}

        {demoOtpCode && (
          <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-900 text-xs text-amber-900 dark:text-amber-200 space-y-1.5 shadow-xs">
            <div className="font-bold flex items-center justify-between">
              <span>Preview / Test OTP Code:</span>
              <button
                type="button"
                onClick={() => setOtpCode(demoOtpCode)}
                className="px-2 py-0.5 rounded bg-amber-600 text-white font-mono text-[10px] hover:bg-amber-700"
              >
                Auto-fill
              </button>
            </div>
            <div className="font-mono text-lg tracking-widest font-bold text-amber-800 dark:text-amber-300 text-center py-1 bg-white dark:bg-slate-900 rounded border border-amber-200 dark:border-amber-900">
              {demoOtpCode}
            </div>
            <p className="text-[11px] text-stone-500 dark:text-slate-400">
              (Displayed because external SMTP mail relay is not configured in this preview environment).
            </p>
          </div>
        )}

        <form onSubmit={handleVerify} className="space-y-4">
          {!requiresOtp ? (
            <>
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-stone-700 dark:text-slate-300 mb-1">
                  Administrator Email
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Enter administrator email"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-sm font-medium focus:outline-none focus:border-amber-600"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-stone-700 dark:text-slate-300 mb-1">
                  Password
                </label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-sm font-medium focus:outline-none focus:border-amber-600"
                />
              </div>
            </>
          ) : (
            <div className="space-y-4">
              <div className="text-xs text-stone-600 dark:text-slate-300 text-center">
                Enter the 6-digit verification code sent to your registered administrator email (valid for 5 minutes).
              </div>
              <div className="py-2">
                <OtpInput
                  value={otpCode}
                  onChange={setOtpCode}
                  disabled={loading}
                />
              </div>

              <div className="flex items-center justify-between text-xs pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setRequiresOtp(false);
                    setOtpCode('');
                    setResendCooldown(0);
                    setStatusMsg('');
                    setError('');
                  }}
                  className="text-stone-500 hover:underline"
                >
                  Back
                </button>
                <button
                  type="button"
                  disabled={resendCooldown > 0 || resending}
                  onClick={handleResendOtp}
                  className="inline-flex items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-400 disabled:text-stone-400 dark:disabled:text-slate-500 hover:underline disabled:no-underline"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${resending ? 'animate-spin' : ''}`} />
                  <span>
                    {resending
                      ? 'Resending OTP...'
                      : resendCooldown > 0
                      ? `Resend OTP in ${resendCooldown}s`
                      : 'Resend OTP'}
                  </span>
                </button>
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full min-h-[44px] py-2.5 rounded-xl bg-amber-700 hover:bg-amber-800 disabled:opacity-50 text-white font-semibold text-sm shadow-md inline-flex items-center justify-center gap-2 transition-colors"
          >
            {loading ? <span className="animate-spin">⏳</span> : <KeyRound className="w-4 h-4" />}
            <span>{!requiresOtp ? 'Send OTP & Continue' : 'Verify OTP & Activate Dashboard'}</span>
          </button>
        </form>
      </div>
    </div>
  );
};
