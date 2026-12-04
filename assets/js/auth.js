
import { sb } from './supabase-client.js';
import { clearDailyLogin } from './daily-session.js';
import { siteBase } from './app-settings.js';

export const signIn = async (email, password) => {
  const result = await sb.auth.signInWithPassword({ email, password });

  if (result.error) return result;

  const { data: sessionStarted, error: sessionError } = await sb.rpc('start_work_session');

  if (sessionError || sessionStarted !== true) {
    await sb.auth.signOut();
    return { data: result.data, error: sessionError };
  }

  return result;
};

// After signing out, go back to the sign-in page (the home page has no login links any more).
export const signOut = async (loginPage = 'staff-login.html') => {
  clearDailyLogin();
  await sb.rpc('end_work_session', { p_reason: 'manual' });
  await sb.auth.signOut();
  location.href = loginPage;
};

export const resetPassword = email =>
  sb.auth.resetPasswordForEmail(email, {
    redirectTo: siteBase() + 'change-password.html?mode=reset'
  });
