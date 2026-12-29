'use client';

import { useState } from 'react';
import { Lock, LogOut, ShieldCheck, X, Loader2 } from 'lucide-react';
import type { AuthState } from '@/src/types/social.ts';

interface AdminAuthModalProps {
  auth: AuthState;
  onAuthenticated: (token: string, auth: AuthState) => void;
  onSignedOut: () => void;
  onClose: () => void;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

export default function AdminAuthModal({
  auth,
  onAuthenticated,
  onSignedOut,
  onClose,
  onNotify,
}: AdminAuthModalProps) {
  const [mode, setMode] = useState<'passcode' | 'supabase'>(
    auth.supabaseAuthEnabled && !auth.passcodeAuthEnabled && !auth.needsAdminSetup
      ? 'supabase'
      : 'passcode'
  );
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (auth.needsAdminSetup && mode === 'passcode') {
        const res = await fetch('/api/social/auth/setup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: email.trim(), password }),
        });
        const data = await res.json();
        if (!res.ok) {
          setError(data.error || 'Could not complete admin setup.');
          return;
        }
        onAuthenticated(data.token as string, data.auth as AuthState);
        onNotify('Admin account created. You can now manage shared templates.');
        onClose();
        return;
      }

      const payload =
        mode === 'supabase'
          ? { mode: 'supabase', email: email.trim(), password }
          : { mode: 'passcode', passcode: password };

      const res = await fetch('/api/social/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Sign-in failed. Please check your credentials.');
        return;
      }
      const nextAuth = data.auth as AuthState;
      onAuthenticated(data.token as string, nextAuth);
      if (nextAuth.isAdmin) {
        onNotify('Signed in as administrator.');
      } else {
        onNotify('Signed in with read-only access to shared templates.');
      }
      onClose();
    } catch {
      setError('Network error while contacting authentication server.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignOut = async () => {
    onSignedOut();
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-auth-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-100 text-slate-800">
              {auth.isAdmin ? (
                <ShieldCheck className="h-5 w-5 text-emerald-600" />
              ) : (
                <Lock className="h-5 w-5" />
              )}
            </div>
            <div>
              <h2 id="admin-auth-title" className="text-base font-semibold text-slate-900">
                {auth.authenticated
                  ? auth.isAdmin
                    ? 'Administrator Session'
                    : 'Signed In (Read-Only)'
                  : auth.needsAdminSetup
                    ? 'Set Up Admin Access'
                    : 'Admin Sign In'}
              </h2>
              <p className="text-xs text-slate-500">
                {auth.authenticated
                  ? `Signed in as ${auth.actor || 'user'}`
                  : 'Required to upload, edit, replace, or delete shared templates'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {auth.authenticated ? (
          <div className="mt-5 space-y-4">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-600">
              {auth.isAdmin ? (
                <p>
                  You have administrator permission to upload new screenshot templates, edit titles
                  and categories, replace images, save text coordinates, and delete templates in
                  Supabase.
                </p>
              ) : (
                <p>
                  Your account can view and select shared templates to generate screenshots, but
                  cannot upload, edit, replace, or delete shared templates.
                </p>
              )}
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-10 items-center rounded-lg border border-slate-300 px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign out
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            {auth.supabaseAuthEnabled && (
              <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1 text-xs font-medium">
                <button
                  type="button"
                  onClick={() => {
                    setMode('passcode');
                    setError(null);
                  }}
                  className={`h-8 rounded-md transition-colors ${
                    mode === 'passcode'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {auth.needsAdminSetup ? 'Set Admin Password' : 'Admin Password'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('supabase');
                    setError(null);
                  }}
                  className={`h-8 rounded-md transition-colors ${
                    mode === 'supabase'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Supabase Login
                </button>
              </div>
            )}

            {auth.needsAdminSetup && mode === 'passcode' && (
              <p className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
                No admin password has been set yet. Create one now (at least 8 characters) to lock
                template uploads, edits, and deletions to authorized administrators.
              </p>
            )}

            {(mode === 'supabase' || auth.needsAdminSetup) && (
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  {mode === 'supabase' ? 'Supabase email' : 'Admin label / email (optional)'}
                </label>
                <input
                  type="email"
                  required={mode === 'supabase'}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="h-11 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                />
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                {auth.needsAdminSetup && mode === 'passcode'
                  ? 'Create admin password'
                  : 'Password'}
              </label>
              <input
                type="password"
                required
                minLength={auth.needsAdminSetup && mode === 'passcode' ? 8 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={
                  auth.needsAdminSetup && mode === 'passcode'
                    ? 'At least 8 characters'
                    : 'Enter password'
                }
                autoComplete={auth.needsAdminSetup ? 'new-password' : 'current-password'}
                className="h-11 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
              />
            </div>

            {error && (
              <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {error}
              </p>
            )}

            <p className="text-[11px] text-slate-500">
              Ordinary users can browse shared templates and generate screenshots without signing in.
              Session stays in memory for this tab only.
            </p>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-10 items-center rounded-lg border border-slate-300 px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
              >
                {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {auth.needsAdminSetup && mode === 'passcode' ? 'Set Up Admin' : 'Sign In'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
