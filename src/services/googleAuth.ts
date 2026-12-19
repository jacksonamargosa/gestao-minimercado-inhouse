import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import type { AuthUserSession } from '../types/finance';

export const GOOGLE_AUTH_SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.metadata.readonly',
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/userinfo.profile',
  'https://www.googleapis.com/auth/userinfo.email',
] as const;

const SESSION_STORAGE_KEY = 'inhouse_minimercado_session_v2';
export const ACTIVE_GOOGLE_CLIENT_ID = firebaseConfig.oAuthClientId || '';

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);

const googleProvider = new GoogleAuthProvider();
for (const scope of GOOGLE_AUTH_SCOPES) {
  googleProvider.addScope(scope);
}

// In-memory OAuth token cache ONLY (never persisted to localStorage or sessionStorage)
let cachedAccessToken: string | null = null;
let cachedTokenExpiresAt = 0;
let isSigningIn = false;

export function getPersistedSession(): AuthUserSession | null {
  try {
    const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AuthUserSession>;
    if (!parsed.email || !parsed.displayName) return null;
    return {
      uid: parsed.uid || parsed.email.toLowerCase(),
      email: parsed.email.trim().toLowerCase(),
      displayName: parsed.displayName,
      photoURL: parsed.photoURL || null,
      authMethod: 'firebase',
      signedInAt: parsed.signedInAt || new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

function persistSession(session: AuthUserSession): void {
  try {
    window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage quota errors
  }
}

function clearPersistedSession(): void {
  try {
    window.localStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function getCachedAccessToken(): string | null {
  if (cachedAccessToken && Date.now() < cachedTokenExpiresAt) {
    return cachedAccessToken;
  }
  return null;
}

export function clearCachedAccessToken(): void {
  cachedAccessToken = null;
  cachedTokenExpiresAt = 0;
}

/**
 * Non-blocking check for a live in-memory Workspace OAuth token.
 * Never opens a popup in the background (popups are only opened on explicit user click).
 */
export async function ensureWorkspaceAccessToken(_hintEmail?: string): Promise<string | null> {
  return getCachedAccessToken();
}

export function initGoogleSession(
  onAuthenticated: (session: AuthUserSession, accessToken: string | null) => void,
  onSignedOut: () => void
): () => void {
  const saved = getPersistedSession();
  if (saved) {
    onAuthenticated(saved, getCachedAccessToken());
  }

  const unsubscribe = onAuthStateChanged(auth, (fbUser) => {
    if (fbUser && fbUser.email) {
      const session: AuthUserSession = {
        uid: fbUser.uid,
        email: fbUser.email.trim().toLowerCase(),
        displayName: fbUser.displayName || fbUser.email,
        photoURL: fbUser.photoURL || null,
        authMethod: 'firebase',
        signedInAt: new Date().toISOString(),
      };
      persistSession(session);
      onAuthenticated(session, getCachedAccessToken());
      return;
    }

    if (!isSigningIn && !getPersistedSession()) {
      clearCachedAccessToken();
      onSignedOut();
    }
  });

  return unsubscribe;
}

/**
 * Interactive "Entrar com Google (Gmail)" + Drive/Sheets Workspace authorization.
 * Calls Firebase signInWithPopup synchronously inside the user's click gesture
 * so browsers do not block the OAuth popup window.
 */
export async function signInWithGoogleGmail(): Promise<{
  session: AuthUserSession;
  accessToken: string | null;
}> {
  isSigningIn = true;
  try {
    googleProvider.setCustomParameters({ prompt: 'select_account' });
    const result = await signInWithPopup(auth, googleProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);

    if (credential?.accessToken) {
      cachedAccessToken = credential.accessToken;
      cachedTokenExpiresAt = Date.now() + 50 * 60 * 1000;
    }

    const email = (result.user.email || '').trim().toLowerCase();
    if (!email) {
      throw new Error('Sua conta Google não retornou um endereço de e-mail.');
    }

    const session: AuthUserSession = {
      uid: result.user.uid,
      email,
      displayName: result.user.displayName || email,
      photoURL: result.user.photoURL || null,
      authMethod: 'firebase',
      signedInAt: new Date().toISOString(),
    };
    persistSession(session);
    return { session, accessToken: cachedAccessToken };
  } catch (error: unknown) {
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code)
        : '';
    if (code === 'auth/popup-blocked') {
      throw new Error(
        'O navegador bloqueou a janela de login do Google. Permita pop-ups para este site e clique novamente.'
      );
    }
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      throw new Error('Login cancelado. Clique novamente em "Entrar com Google" para continuar.');
    }
    throw error;
  } finally {
    isSigningIn = false;
  }
}

export async function signOutGoogleGmail(): Promise<void> {
  clearCachedAccessToken();
  clearPersistedSession();

  try {
    await signOut(auth);
  } catch {
    // Ignore Firebase signOut errors
  }
}
