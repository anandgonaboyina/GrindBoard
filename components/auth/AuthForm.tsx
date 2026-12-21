'use client';

import { useState, useEffect } from 'react';
import { User as UserIcon, Loader2, Eye, EyeOff, KeyRound, Mail, Lock, ArrowLeft } from 'lucide-react';
import { clearDemoSessionStorage } from '@/lib/demoSession';
import { isTauriDesktop, tauriInvoke } from '@/lib/desktopOverlay';
import { isFastUnlockEnabled, saveFastUnlockVerifier } from '@/lib/fastUnlock';

interface AuthFormProps {
  initialMode?: 'login' | 'register';
  variant?: 'card' | 'modal';
}

export default function AuthForm({ initialMode = 'login', variant = 'card' }: AuthFormProps = {}) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  const [isRegisterMode, setIsRegisterMode] = useState(() => {
    if (initialMode === 'register') return true;
    if (typeof window !== 'undefined' && window.location.search.includes('mode=register')) {
      return true;
    }
    return false;
  });
  const [registerStep, setRegisterStep] = useState(1);
  const [isForgotMode, setIsForgotMode] = useState(false);
  const [forgotStep, setForgotStep] = useState(1);
  const [resetCode, setResetCode] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    setIsRegisterMode(initialMode === 'register');
    setIsForgotMode(false);
    setRegisterStep(1);
    setForgotStep(1);
    setError('');
    setSuccessMsg('');
  }, [initialMode]);

  // --- MEGA CLEANUP FUNCTION ---
  // Safely wipes all Grindboard local data before logging in a new user
  const wipePreviousLocalData = () => {
    clearDemoSessionStorage();
    const keysToWipe = [
      'dashboard-storage',
      'dashboard_last_modified',
      'notes-storage',
      'settings-storage',
      'settings_offline_queue',
      'tasks-storage',
      'timer_last_active',
      'dashboard_token',
      'dashboard_sync_token',
      'dashboard_username',
      'dashboard_role',
      'demo_session_start',
      'grindboard_newly_registered',
      'grindboard_has_seen_onboarding',
      'grindboard_wakeup_date',
      'grindboard_wakeup_offline_dismissed_date',
    ];
    keysToWipe.forEach(key => localStorage.removeItem(key));
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError('');
    setSuccessMsg('');

    try {
      // ==========================================
      // FORGOT PASSWORD FLOW
      // ==========================================
      if (isForgotMode) {
        if (forgotStep === 1) {
          const res = await fetch('/api/auth/forgot-password', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username })
          });
          const data = await res.json();
          if (res.ok) {
            setSuccessMsg(data.message);
            setForgotStep(2);
          } else {
            setError(data.error);
          }
        } else if (forgotStep === 2) {
          if (password.length < 8) {
            setError('Password must be at least 8 characters long');
            setIsLoading(false);
            return;
          }
          if (password !== confirmPassword) {
            setError('Passwords do not match');
            setIsLoading(false);
            return;
          }
          const res = await fetch('/api/auth/reset-password', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, resetCode, newPassword: password, confirmPassword })
          });
          const data = await res.json();
          if (res.ok) {
            setSuccessMsg('Password successfully reset! You can now log in.');
            setForgotStep(1);
            setIsForgotMode(false);
            setPassword('');
            setConfirmPassword('');
            setResetCode('');
          } else {
            setError(data.error);
          }
        }
        setIsLoading(false);
        return;
      }

      // ==========================================
      // REGISTRATION FLOW
      // ==========================================
      if (isRegisterMode) {
        if (registerStep === 1) {
          const res = await fetch('/api/auth/register/send-otp', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, email })
          });
          const data = await res.json();
          if (res.ok) {
            setSuccessMsg(data.message);
            setRegisterStep(2);
          } else {
            setError(data.error);
          }
        } else if (registerStep === 2) {
          if (password.length < 8) {
            setError('Password must be at least 8 characters long');
            setIsLoading(false);
            return;
          }
          if (password !== confirmPassword) {
            setError('Passwords do not match');
            setIsLoading(false);
            return;
          }
          const res = await fetch('/api/auth/register', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, email, password, confirmPassword, otp: resetCode })
          });
          const data = await res.json();
          if (res.ok && data.token) {
            setSuccessMsg('Registration successful! Logging you in...');
            setTimeout(() => {
              // PRE-LOGIN CLEANUP
              wipePreviousLocalData();
              localStorage.setItem('grindboard_newly_registered', '1');
              localStorage.setItem('dashboard_token', data.token);
              localStorage.setItem('dashboard_sync_token', data.token);
              localStorage.setItem('dashboard_username', data.username || username);
              window.location.replace('/dashboard');
            }, 1000);
          } else {
            setError(data.error || 'Registration failed');
          }
        }
      } 
      // ==========================================
      // STANDARD LOGIN FLOW
      // ==========================================
      else {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, password })
        });

        const data = await res.json();

        if (res.ok && data.token) {
          // PRE-LOGIN CLEANUP
          wipePreviousLocalData();

          localStorage.setItem('dashboard_token', data.token);
          localStorage.setItem('dashboard_sync_token', data.token);
          localStorage.setItem('dashboard_username', data.username || username);

          // Cache PBKDF2 Fast Unlock verifier from account sign-in password (local only)
          try {
            await saveFastUnlockVerifier(password, isFastUnlockEnabled());
          } catch {}

          if (data.role === 'admin') {
            localStorage.setItem('dashboard_role', 'admin');
            if (isTauriDesktop()) {
              void tauriInvoke('open_admin_window');
              window.location.replace('/dashboard');
            } else {
              window.location.replace('/admin');
            }
          } else {
            window.location.replace('/dashboard');
          }
        } else {
          setError(data.error || 'Invalid credentials');
        }
      }
    } catch (err) {
      setError('Failed to connect to server');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div
      className={
        variant === 'modal'
          ? 'w-full relative'
          : 'w-full bg-slate-900/80 border border-slate-800 rounded-3xl p-5 sm:p-7 backdrop-blur-2xl relative shadow-[0_24px_60px_rgba(0,0,0,0.65)]'
      }
    >
      {variant !== 'modal' && (
        <div className="absolute inset-0 bg-gradient-to-br from-sky-500/[0.06] via-transparent to-emerald-500/[0.05] rounded-3xl pointer-events-none" />
      )}

      <div className="flex flex-col items-center justify-center gap-1 mb-5 text-center relative z-10">
        <h2
          id="auth-modal-title"
          className="text-xl sm:text-2xl font-bold tracking-tight text-slate-50"
        >
          {isForgotMode ? 'Recover Account' : (isRegisterMode ? 'Create Your Account' : 'Sign In to GrindBoard')}
        </h2>
        <p className="text-slate-400 text-xs font-medium min-h-[2rem] flex items-center justify-center">
          {isForgotMode
            ? 'Reset your password to regain access.'
            : isRegisterMode
              ? 'Sync quests, notes, and focus timers across Web & Windows.'
              : 'Welcome back. Pick up right where your focus left off.'}
        </p>
      </div>

      {!isForgotMode && (
        <div className="grid grid-cols-2 gap-1 bg-slate-950/90 p-1 rounded-xl w-full mb-5 border border-slate-800 relative z-10">
          <button
            type="button"
            onClick={() => { setIsRegisterMode(false); setError(''); setSuccessMsg(''); }}
            className={`py-2 rounded-lg text-xs font-semibold border transition-colors duration-150 cursor-pointer ${
              !isRegisterMode
                ? 'bg-slate-800 text-white shadow-sm border-slate-700'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => { setIsRegisterMode(true); setError(''); setSuccessMsg(''); setRegisterStep(1); }}
            className={`py-2 rounded-lg text-xs font-semibold border transition-colors duration-150 cursor-pointer ${
              isRegisterMode
                ? 'bg-slate-800 text-white shadow-sm border-slate-700'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            Create Account
          </button>
        </div>
      )}

      <form onSubmit={handleLogin} className="flex flex-col gap-3 sm:gap-3.5 relative z-10">
        <div className="flex flex-col gap-3 sm:gap-3.5 min-h-[232px]">

          {(error || successMsg) && (
            <div className={`p-2.5 border text-[10px] sm:text-xs rounded-lg text-center font-bold shadow-sm animate-in zoom-in-95 ${successMsg ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300' : 'bg-red-500/10 border-red-500/30 text-red-300'}`}>
              {error || successMsg}
            </div>
          )}

          {isForgotMode && (
            <div className="p-3 bg-blue-500/10 border border-blue-500/20 rounded-xl text-left shadow-sm">
              <h3 className="text-xs sm:text-sm font-bold text-blue-300 flex items-center gap-1.5 mb-1.5">
                <KeyRound className="w-3.5 h-3.5" /> Password Recovery
              </h3>
              <p className="text-[10px] sm:text-[11px] text-white/70 leading-relaxed font-medium">
                {forgotStep === 1
                  ? "Enter your registered username below. We'll send a secure 6-digit reset code to your linked email address."
                  : "Check your email inbox for the 6-digit code. Enter it below along with your new password to restore access."}
              </p>
            </div>
          )}

          {(!isRegisterMode || (isRegisterMode && registerStep === 1)) && (
            <div className="flex flex-col gap-1">
              <label className="text-[10px] sm:text-xs font-bold text-white/70 ml-1 uppercase tracking-wider">{isForgotMode ? 'Account Username' : 'Username'}</label>
              <div className="relative group/input">
                <UserIcon className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-white/40 group-focus-within/input:text-blue-400 transition-colors" />
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder={`Enter your username ${isForgotMode ? "or registered Email" : ""}`}
                  className="w-full bg-black/40 border border-white/10 focus:bg-black/60 rounded-xl py-2.5 sm:py-3 pl-10 pr-4 text-xs sm:text-sm outline-none focus:border-blue-500/50 transition-all placeholder:text-white/30 font-medium shadow-inner"
                  required
                  disabled={isForgotMode && forgotStep === 2}
                />
              </div>
            </div>
          )}

          {isRegisterMode && registerStep === 1 && (
            <div className="flex flex-col gap-1">
              <label className="text-[10px] sm:text-xs font-bold text-white/70 ml-1 uppercase tracking-wider">Email Address</label>
              <div className="relative group/input">
                <Mail className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-white/40 group-focus-within/input:text-blue-400 transition-colors" />
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Enter your email"
                  className="w-full bg-black/40 border border-white/10 focus:bg-black/60 rounded-xl py-2.5 sm:py-3 pl-10 pr-4 text-xs sm:text-sm outline-none focus:border-blue-500/50 transition-all placeholder:text-white/30 font-medium shadow-inner"
                  required
                />
              </div>
            </div>
          )}

          {((isForgotMode && forgotStep === 2) || (isRegisterMode && registerStep === 2)) && (
            <div className="flex flex-col gap-1">
              <label className="text-[10px] sm:text-xs font-bold text-white/70 ml-1 uppercase tracking-wider">6-Digit Verification Code</label>
              <div className="relative group/input">
                <KeyRound className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-white/40 group-focus-within/input:text-blue-400 transition-colors" />
                <input
                  type="text"
                  value={resetCode}
                  onChange={(e) => setResetCode(e.target.value)}
                  placeholder="Enter 6-digit code"
                  className="w-full bg-black/40 border border-white/10 focus:bg-black/60 rounded-xl py-2.5 sm:py-3 pl-10 pr-4 text-xs sm:text-sm outline-none focus:border-blue-500/50 transition-all placeholder:text-white/30 font-mono tracking-widest font-bold shadow-inner"
                  required
                />
              </div>
            </div>
          )}

          {(!isForgotMode || (isForgotMode && forgotStep === 2)) && (!isRegisterMode || (isRegisterMode && registerStep === 2)) && (
            <div className="flex flex-col gap-1">
              <label className="text-[10px] sm:text-xs font-bold text-white/70 ml-1 uppercase tracking-wider">{isForgotMode ? 'New Password' : 'Password'}</label>
              <div className="relative group/input">
                <Lock className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-white/40 group-focus-within/input:text-blue-400 transition-colors" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={isForgotMode ? 'Enter new password' : 'Enter your password'}
                  className="w-full bg-black/40 border border-white/10 focus:bg-black/60 rounded-xl py-2.5 sm:py-3 pl-10 pr-10 text-xs sm:text-sm outline-none focus:border-blue-500/50 transition-all placeholder:text-white/30 font-medium shadow-inner"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-white/40 hover:text-white transition-colors p-1"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>

              {!isRegisterMode && !isForgotMode && (
                <div className="flex justify-end px-1 mt-0.5">
                  <button type="button" onClick={() => { setIsForgotMode(true); setForgotStep(1); setError(''); setSuccessMsg(''); setUsername(''); }} className="text-[10px] sm:text-[11px] font-bold text-blue-400/80 hover:text-blue-300 transition-colors">
                    Forgot Password?
                  </button>
                </div>
              )}
            </div>
          )}

          {((isForgotMode && forgotStep === 2) || (isRegisterMode && registerStep === 2)) && (
            <div className="flex flex-col gap-1">
              <label className="text-[10px] sm:text-xs font-bold text-white/70 ml-1 uppercase tracking-wider">Confirm Password</label>
              <div className="relative group/input">
                <Lock className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-white/40 group-focus-within/input:text-blue-400 transition-colors" />
                <input
                  type={showConfirmPassword ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Confirm your password"
                  className="w-full bg-black/40 border border-white/10 focus:bg-black/60 rounded-xl py-2.5 sm:py-3 pl-10 pr-10 text-xs sm:text-sm outline-none focus:border-blue-500/50 transition-all placeholder:text-white/30 font-medium shadow-inner"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-white/40 hover:text-white transition-colors p-1"
                >
                  {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={isLoading}
            className="w-full mt-2 py-3 sm:py-3.5 disabled:opacity-50 text-slate-950 font-bold tracking-tight rounded-xl text-sm transition-all shadow-lg flex items-center justify-center gap-2 active:scale-[0.98] bg-sky-400 hover:bg-sky-300 border border-sky-300/60 shadow-sky-500/20 cursor-pointer"
          >
            {isLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : (isRegisterMode ? (registerStep === 1 ? 'Continue with Email' : 'Complete Registration') : (isForgotMode ? (forgotStep === 1 ? 'Send Reset Code' : 'Update Password') : 'Sign In'))}
          </button>

          {isForgotMode && (
            <div className="flex justify-center mt-1">
              <button
                type="button"
                onClick={() => { setIsForgotMode(false); setError(''); setSuccessMsg(''); setForgotStep(1); setPassword(''); setResetCode(''); }}
                className="text-[10px] sm:text-xs font-bold text-white/50 hover:text-white transition-colors flex items-center gap-1"
              >
                <ArrowLeft className="w-3 h-3" /> Back to Login
              </button>
            </div>
          )}

        </div>
      </form>
    </div>
  );
}