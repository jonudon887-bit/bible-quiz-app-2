import React, { useState } from 'react';
import { ShieldCheck, Lock, KeyRound, AlertCircle, X, Check } from 'lucide-react';
import { apiRequest, setSessionToken } from '../utils/api';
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
  const [demoOtpHint, setDemoOtpHint] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  if (!isOpen) return null;

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      if (!requiresOtp) {
        const res = await apiRequest<{
          requiresOtp?: boolean;
          email?: string;
          demoOtpCode?: string;
          deviceToken?: string;
          error?: string;
        }>('/api/auth/admin/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        });

        if (res.requiresOtp) {
          setRequiresOtp(true);
          if (res.demoOtpCode) setDemoOtpHint(res.demoOtpCode);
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
                Secure 7-Second Long-Press Hidden Admin Activation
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
          Enter authorized administrator credentials (jonudon887@gmail.com) and complete email OTP verification to bind this device and unlock the Admin Dashboard.
        </p>

        {error && (
          <div className="flex items-center gap-2 p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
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
                  placeholder="jonudon887@gmail.com"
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
            <div className="space-y-3">
              {demoOtpHint && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs text-amber-900 dark:text-amber-300 font-mono-tabular">
                  Admin OTP Code sent to {email}: <strong className="text-sm font-bold">{demoOtpHint}</strong>
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-stone-700 dark:text-slate-300 mb-1">
                  Enter 6-Digit Email OTP
                </label>
                <input
                  type="text"
                  required
                  maxLength={6}
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value)}
                  placeholder="123456"
                  className="w-full px-3.5 py-3 rounded-xl bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-lg font-mono tracking-widest text-center focus:outline-none focus:border-amber-600"
                />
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
