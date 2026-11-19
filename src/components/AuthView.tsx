import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Eye,
  EyeOff,
  KeyRound,
  LogOut,
  Shield,
  ShieldCheck,
  Trash2,
  UserPlus,
} from 'lucide-react';
import type { UserAccount } from '../types.ts';
import { apiRequest, setSessionToken } from '../utils/api.ts';

export type AuthTab = 'user_signin' | 'user_register' | 'otp_signin' | 'forgot_password' | 'admin_signin';

interface AuthViewProps {
  user: UserAccount | null;
  hasConfiguredAdmin: boolean;
  registrationEnabled: boolean;
  twoFactorVerified: boolean;
  initialTab?: AuthTab;
  onAuthSuccess: (user: UserAccount, twoFactorVerified: boolean) => void;
  onLogout: () => void;
  onOpenAdmin: () => void;
}

export const AuthView: React.FC<AuthViewProps> = ({
  user,
  hasConfiguredAdmin,
  registrationEnabled,
  twoFactorVerified,
  initialTab = 'user_signin',
  onAuthSuccess,
  onLogout,
  onOpenAdmin,
}) => {
  const [tab, setTab] = useState<AuthTab>(initialTab);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [totpCode, setTotpCode] = useState('');
  const [needs2faInput, setNeeds2faInput] = useState(false);

  useEffect(() => {
    if (!user) {
      setTab(initialTab);
      setNeeds2faInput(false);
      setTotpCode('');
      setError('');
      setSuccessMsg('');
    }
  }, [initialTab, user]);

  // Forgot/Reset Password
  const [resetStep, setResetStep] = useState<'request' | 'confirm'>('request');
  const [resetCode, setResetCode] = useState('');
  const [demoCodeNotice, setDemoCodeNotice] = useState('');
  const [newPassword, setNewPassword] = useState('');

  // OTP Sign In / Sign Up state
  const [otpStep, setOtpStep] = useState<'request' | 'verify'>('request');
  const [otpCodeInput, setOtpCodeInput] = useState('');
  const [demoOtpNotice, setDemoOtpNotice] = useState('');

  // 2FA Setup state for Admin
  const [setup2faData, setSetup2faData] = useState<{
    totpSecret: string;
    otpauthUri: string;
    currentCodeHint: string;
  } | null>(null);
  const [verify2faCode, setVerify2faCode] = useState('');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const handleUserSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiRequest<{
        user?: UserAccount;
        requiresTwoFactor?: boolean;
        twoFactorVerified?: boolean;
        sessionToken?: string;
        message?: string;
      }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email,
          password,
          totpCode: needs2faInput ? totpCode : undefined,
        }),
      });
      if (res.requiresTwoFactor) {
        setNeeds2faInput(true);
        setSuccessMsg(res.message || 'Enter your 6-digit 2FA verification code.');
      } else if (res.user) {
        setSessionToken(res.sessionToken);
        onAuthSuccess(res.user, Boolean(res.twoFactorVerified ?? true));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleUserRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiRequest<{ user: UserAccount; sessionToken?: string }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({ name, email, password }),
      });
      setSessionToken(res.sessionToken);
      onAuthSuccess(res.user, true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleAdminBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiRequest<{
        user: UserAccount;
        totpSecret: string;
        otpauthUri: string;
        currentCodeHint: string;
        sessionToken?: string;
      }>('/api/auth/admin/bootstrap', {
        method: 'POST',
        body: JSON.stringify({ name: name || 'Primary Administrator', email, password }),
      });
      setSessionToken(res.sessionToken);
      setSetup2faData({
        totpSecret: res.totpSecret,
        otpauthUri: res.otpauthUri,
        currentCodeHint: res.currentCodeHint,
      });
      onAuthSuccess(res.user, true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Admin setup failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiRequest<{
        user?: UserAccount;
        requiresTwoFactor?: boolean;
        twoFactorVerified?: boolean;
        sessionToken?: string;
        message?: string;
      }>('/api/auth/admin/login', {
        method: 'POST',
        body: JSON.stringify({ email, password, totpCode: needs2faInput ? totpCode : undefined }),
      });
      if (res.requiresTwoFactor) {
        setNeeds2faInput(true);
        setSuccessMsg(res.message || 'Enter your 6-digit 2FA verification code.');
      } else if (res.user) {
        setSessionToken(res.sessionToken);
        onAuthSuccess(res.user, Boolean(res.twoFactorVerified));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Admin sign in failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleStart2faSetup = async () => {
    setError('');
    try {
      const res = await apiRequest<{
        totpSecret: string;
        otpauthUri: string;
        currentCodeHint: string;
      }>('/api/auth/admin/setup-2fa', { method: 'POST' });
      setSetup2faData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start 2FA setup.');
    }
  };

  const handleConfirm2fa = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const res = await apiRequest<{ user: UserAccount; sessionToken?: string }>(
        '/api/auth/admin/verify-2fa',
        {
          method: 'POST',
          body: JSON.stringify({ code: verify2faCode }),
        }
      );
      setSessionToken(res.sessionToken);
      setSetup2faData(null);
      setSuccessMsg('Two-Factor Authentication is now active on your administrator account.');
      onAuthSuccess(res.user, true);
    } catch (err) {
      setError(err instanceof Error ? err.message : '2FA verification failed.');
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    setLoading(true);
    try {
      const res = await apiRequest<{ message: string; demoResetCode?: string }>(
        '/api/auth/forgot-password',
        { method: 'POST', body: JSON.stringify({ email }) }
      );
      setSuccessMsg(res.message);
      if (res.demoResetCode) setDemoCodeNotice(res.demoResetCode);
      setResetStep('confirm');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to request reset.');
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiRequest<{ message: string }>('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ email, code: resetCode, newPassword }),
      });
      setSuccessMsg(res.message);
      setTab('user_signin');
      setResetStep('request');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Password reset failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    setLoading(true);
    try {
      const res = await apiRequest<{ message: string; demoOtpCode?: string }>('/api/auth/otp/request', {
        method: 'POST',
        body: JSON.stringify({ email, name }),
      });
      setSuccessMsg(res.message);
      if (res.demoOtpCode) setDemoOtpNotice(res.demoOtpCode);
      setOtpStep('verify');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to request OTP code.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiRequest<{ user: UserAccount; sessionToken?: string }>('/api/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({ email, otp: otpCodeInput }),
      });
      setSessionToken(res.sessionToken);
      onAuthSuccess(res.user, true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'OTP verification failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteAccount = async () => {
    setError('');
    try {
      await apiRequest('/api/auth/account', { method: 'DELETE' });
      onLogout();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete account.');
    }
  };

  // Signed-in Account View
  if (user) {
    return (
      <div className="max-w-xl mx-auto space-y-6">
        <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl p-6 space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="text-xs text-stone-500 dark:text-slate-400">
                {user.role === 'admin' ? 'Administrator Account' : 'Member Account'} · Active Session
              </div>
              <h1 className="mt-1 text-xl font-bold text-stone-900 dark:text-slate-100">
                {user.name}
              </h1>
              <p className="text-sm text-stone-600 dark:text-slate-300">{user.email}</p>
            </div>
            <button
              type="button"
              onClick={onLogout}
              className="min-h-[40px] px-3.5 py-2 rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-medium text-stone-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
            >
              <LogOut className="w-4 h-4" />
              <span>Sign Out</span>
            </button>
          </div>

          {user.role === 'admin' && (
            <div className="p-4 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-semibold text-amber-900 dark:text-amber-300">
                  <ShieldCheck className="w-4 h-4" />
                  <span>Admin Security &amp; 2FA</span>
                </div>
                <span className="text-xs text-stone-600 dark:text-slate-300">
                  {user.two_factor_enabled ? '2FA Enabled' : '2FA Not Enrolled'}
                </span>
              </div>

              <div className="flex flex-wrap gap-2">
                {(!user.two_factor_enabled || twoFactorVerified) && (
                  <button
                    type="button"
                    onClick={onOpenAdmin}
                    className="min-h-[40px] px-4 py-2 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold"
                  >
                    Open Admin Dashboard
                  </button>
                )}
                {!user.two_factor_enabled && !setup2faData && (
                  <button
                    type="button"
                    onClick={handleStart2faSetup}
                    className="min-h-[40px] px-4 py-2 rounded-lg border border-amber-700 text-amber-800 dark:text-amber-300 text-xs font-semibold"
                  >
                    Enable 2FA Authenticator
                  </button>
                )}
              </div>

              {setup2faData && (
                <form onSubmit={handleConfirm2fa} className="pt-3 border-t border-amber-200 dark:border-amber-900 space-y-3">
                  <p className="text-xs text-stone-700 dark:text-slate-300">
                    Add this secret key to Google Authenticator or Authy, then enter the 6-digit code below:
                  </p>
                  <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-700 font-mono-tabular text-xs select-all">
                    Secret: {setup2faData.totpSecret}
                    <div className="text-[11px] text-stone-500 mt-1">
                      Verification code preview: {setup2faData.currentCodeHint}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      required
                      maxLength={6}
                      value={verify2faCode}
                      onChange={(e) => setVerify2faCode(e.target.value)}
                      placeholder="6-digit code"
                      className="min-h-[40px] px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-stone-300 dark:border-slate-700 text-sm font-mono-tabular w-36"
                    />
                    <button
                      type="submit"
                      className="min-h-[40px] px-4 py-1.5 rounded-lg bg-stone-900 dark:bg-amber-700 text-white text-xs font-semibold"
                    >
                      Verify &amp; Activate 2FA
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {error && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}
          {successMsg && (
            <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">
              {successMsg}
            </div>
          )}

          <div className="pt-4 border-t border-stone-200 dark:border-slate-800 flex items-center justify-between">
            <span className="text-xs text-stone-500 dark:text-slate-400">
              Need to remove your personal account and saved data?
            </span>
            <button
              type="button"
              onClick={handleDeleteAccount}
              className="min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 inline-flex items-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete Account</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-md mx-auto space-y-6">
      <div className="text-center space-y-2">
        <div className="w-12 h-12 rounded-xl bg-amber-700 text-white flex items-center justify-center mx-auto">
          <BookOpen className="w-6 h-6" />
        </div>
        <h1 className="text-2xl font-bold text-stone-900 dark:text-slate-100">
          Nepali Bible Quiz App
        </h1>
        <p className="text-sm text-stone-600 dark:text-slate-400">
          Sign in to sync bookmarks, submit question requests, or manage content.
        </p>
      </div>

      {/* Mode Switcher */}
      <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-stone-200/70 dark:bg-slate-800">
        <button
          type="button"
          onClick={() => {
            setTab('user_signin');
            setError('');
            setSuccessMsg('');
          }}
          className={`min-h-[38px] rounded-lg text-xs font-medium transition-colors ${
            tab === 'user_signin'
              ? 'bg-white dark:bg-slate-900 text-stone-900 dark:text-slate-100 shadow-xs'
              : 'text-stone-600 dark:text-slate-400'
          }`}
        >
          Sign In
        </button>
        <button
          type="button"
          onClick={() => {
            setTab('user_register');
            setError('');
            setSuccessMsg('');
          }}
          className={`min-h-[38px] rounded-lg text-xs font-medium transition-colors ${
            tab === 'user_register'
              ? 'bg-white dark:bg-slate-900 text-stone-900 dark:text-slate-100 shadow-xs'
              : 'text-stone-600 dark:text-slate-400'
          }`}
        >
          Register
        </button>
        <button
          type="button"
          onClick={() => {
            setTab('otp_signin');
            setOtpStep('request');
            setError('');
            setSuccessMsg('');
          }}
          className={`min-h-[38px] rounded-lg text-xs font-medium transition-colors ${
            tab === 'otp_signin'
              ? 'bg-white dark:bg-slate-900 text-stone-900 dark:text-slate-100 shadow-xs'
              : 'text-stone-600 dark:text-slate-400'
          }`}
        >
          OTP Login
        </button>
        <button
          type="button"
          onClick={() => {
            setTab('admin_signin');
            setError('');
            setSuccessMsg('');
          }}
          className={`min-h-[38px] rounded-lg text-xs font-medium transition-colors ${
            tab === 'admin_signin'
              ? 'bg-white dark:bg-slate-900 text-stone-900 dark:text-slate-100 shadow-xs'
              : 'text-stone-600 dark:text-slate-400'
          }`}
        >
          Admin Login
        </button>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
        {error && (
          <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}
        {successMsg && (
          <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">
            {successMsg}
          </div>
        )}

        {tab === 'user_signin' && (
          <form onSubmit={handleUserSignIn} className="space-y-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-stone-700 dark:text-slate-300">Email Address</span>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full min-h-[44px] px-3.5 py-2 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-sm"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-stone-700 dark:text-slate-300">Password</span>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full min-h-[44px] pl-3.5 pr-11 py-2 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-sm"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] flex items-center justify-center text-stone-500"
                  aria-label="Toggle password visibility"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </label>

            <div className="flex items-center justify-between text-xs">
              <button
                type="button"
                onClick={() => setTab('forgot_password')}
                className="text-amber-700 dark:text-amber-400 hover:underline"
              >
                Forgot Password?
              </button>
              {registrationEnabled && (
                <button
                  type="button"
                  onClick={() => setTab('user_register')}
                  className="text-stone-600 dark:text-slate-300 hover:underline"
                >
                  Create Account
                </button>
              )}
            </div>

            {needs2faInput && (
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-stone-700 dark:text-slate-300">
                  Admin 2FA Verification Code (6 digits)
                </span>
                <input
                  type="text"
                  required
                  maxLength={6}
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  placeholder="000000"
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-sm font-mono-tabular"
                />
              </label>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full min-h-[44px] rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-sm font-semibold"
            >
              {loading ? 'Signing In...' : needs2faInput ? 'Verify 2FA & Sign In' : 'Sign In'}
            </button>
          </form>
        )}

        {tab === 'user_register' && (
          registrationEnabled ? (
            <form onSubmit={handleUserRegister} className="space-y-4">
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-stone-700 dark:text-slate-300">Full Name</span>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Your name"
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-sm"
                />
              </label>
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-stone-700 dark:text-slate-300">Email Address</span>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-sm"
                />
              </label>
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-stone-700 dark:text-slate-300">Password (min 6 chars)</span>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full min-h-[44px] pl-3.5 pr-11 py-2 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] flex items-center justify-center text-stone-500"
                    aria-label="Toggle password visibility"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </label>
              <button
                type="submit"
                disabled={loading}
                className="w-full min-h-[44px] rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-sm font-semibold inline-flex items-center justify-center gap-2"
              >
                <UserPlus className="w-4 h-4" />
                <span>{loading ? 'Creating Account...' : 'Create Member Account'}</span>
              </button>
            </form>
          ) : (
            <div className="text-sm text-stone-600 dark:text-slate-300 py-4 text-center">
              Public registration is currently disabled by the administrator.
            </div>
          )
        )}

        {tab === 'otp_signin' && (
          otpStep === 'request' ? (
            <form onSubmit={handleRequestOtp} className="space-y-4">
              <div className="text-sm font-semibold text-stone-900 dark:text-slate-100">
                Sign In or Sign Up with Email OTP
              </div>
              <p className="text-xs text-stone-600 dark:text-slate-400">
                Enter your email address. We will generate a 6-digit verification code for instant sign in or sign up.
              </p>
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-stone-700 dark:text-slate-300">Full Name (optional for new accounts)</span>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Your Name"
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-sm"
                />
              </label>
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-stone-700 dark:text-slate-300">Email Address</span>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-sm"
                />
              </label>
              <button
                type="submit"
                disabled={loading}
                className="w-full min-h-[44px] rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-sm font-semibold"
              >
                {loading ? 'Sending OTP...' : 'Send OTP Verification Code'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleVerifyOtp} className="space-y-4">
              <div className="text-sm font-semibold text-stone-900 dark:text-slate-100">
                Enter 6-Digit OTP Code
              </div>
              {demoOtpNotice && (
                <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs font-mono-tabular text-amber-900 dark:text-amber-300">
                  Demo OTP Code for {email}: <strong className="text-sm">{demoOtpNotice}</strong>
                </div>
              )}
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-stone-700 dark:text-slate-300">6-Digit OTP</span>
                <input
                  type="text"
                  required
                  maxLength={6}
                  value={otpCodeInput}
                  onChange={(e) => setOtpCodeInput(e.target.value)}
                  placeholder="123456"
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-sm font-mono-tabular tracking-widest text-center text-lg"
                />
              </label>
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setOtpStep('request')}
                  className="text-xs text-stone-500 hover:underline"
                >
                  Change Email
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="min-h-[44px] px-6 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-sm font-semibold"
                >
                  {loading ? 'Verifying...' : 'Verify & Sign In'}
                </button>
              </div>
            </form>
          )
        )}

        {tab === 'forgot_password' && (
          resetStep === 'request' ? (
            <form onSubmit={handleForgotPassword} className="space-y-4">
              <div className="text-sm font-semibold text-stone-900 dark:text-slate-100">
                Reset Your Password
              </div>
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-stone-700 dark:text-slate-300">Account Email</span>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-sm"
                />
              </label>
              <button
                type="submit"
                disabled={loading}
                className="w-full min-h-[44px] rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-sm font-semibold"
              >
                Send Reset Code
              </button>
            </form>
          ) : (
            <form onSubmit={handleResetPassword} className="space-y-4">
              {demoCodeNotice && (
                <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs font-mono-tabular">
                  Reset code: {demoCodeNotice}
                </div>
              )}
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-stone-700 dark:text-slate-300">6-Digit Reset Code</span>
                <input
                  type="text"
                  required
                  value={resetCode}
                  onChange={(e) => setResetCode(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-sm font-mono-tabular"
                />
              </label>
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-stone-700 dark:text-slate-300">New Password</span>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-sm"
                />
              </label>
              <button
                type="submit"
                disabled={loading}
                className="w-full min-h-[44px] rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-sm font-semibold"
              >
                Update Password
              </button>
            </form>
          )
        )}

        {tab === 'admin_signin' && (
          !hasConfiguredAdmin ? (
            <form onSubmit={handleAdminBootstrap} className="space-y-4">
              <div className="flex items-start gap-2.5 text-xs text-stone-600 dark:text-slate-300 bg-stone-100 dark:bg-slate-800 p-3 rounded-lg">
                <Shield className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                <span>
                  First-time Administrator Setup: Create the primary administrator credentials and configure 2FA. Public member registration can never create admin accounts.
                </span>
              </div>
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-stone-700 dark:text-slate-300">Admin Name</span>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Primary Administrator"
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-sm"
                />
              </label>
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-stone-700 dark:text-slate-300">Admin Email</span>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@nepalibiblequiz.org"
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-sm"
                />
              </label>
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-stone-700 dark:text-slate-300">Admin Password (min 8 chars)</span>
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-sm"
                />
              </label>
              <button
                type="submit"
                disabled={loading}
                className="w-full min-h-[44px] rounded-lg bg-stone-900 dark:bg-amber-700 text-white text-sm font-semibold inline-flex items-center justify-center gap-2"
              >
                <KeyRound className="w-4 h-4" />
                <span>Initialize Primary Administrator</span>
              </button>
            </form>
          ) : (
            <form onSubmit={handleAdminLogin} className="space-y-4">
              <div className="flex items-center gap-2 text-xs text-stone-600 dark:text-slate-300">
                <ShieldCheck className="w-4 h-4 text-amber-700 dark:text-amber-400" />
                <span>Server-verified RBAC &amp; Rate-Limited Admin Portal</span>
              </div>
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-stone-700 dark:text-slate-300">Admin Email</span>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-sm"
                />
              </label>
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-stone-700 dark:text-slate-300">Password</span>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full min-h-[44px] pl-3.5 pr-11 py-2 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] flex items-center justify-center text-stone-500"
                    aria-label="Toggle password visibility"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </label>

              {needs2faInput && (
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-stone-700 dark:text-slate-300">
                    2FA Verification Code (6 digits)
                  </span>
                  <input
                    type="text"
                    required
                    maxLength={6}
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value)}
                    placeholder="000000"
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-sm font-mono-tabular"
                  />
                </label>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full min-h-[44px] rounded-lg bg-stone-900 dark:bg-amber-700 text-white text-sm font-semibold"
              >
                {loading ? 'Verifying...' : needs2faInput ? 'Verify 2FA & Sign In' : 'Admin Sign In'}
              </button>
            </form>
          )
        )}
      </div>
    </div>
  );
};
