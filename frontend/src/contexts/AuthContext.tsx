import React, { createContext, useContext, useState, useCallback, useEffect } from 'react';
import {
  canSectionFor,
  fallbackFor,
  isCacheable,
  meErrorClass,
  parseMeResponse,
  readCachedMe,
  retryDelayMs,
  retryableErrorClass,
  serializeMe,
  shouldRetry,
  EMPTY_SNAPSHOT,
  ME_CACHE_KEY,
  ME_HTTP_PREFIX,
  type MeFallback,
  type MeSnapshot,
  type MeStatus,
} from './adminSectionAccess';

interface AuthContextType {
  token: string | null;
  isAuthenticated: boolean;
  login: (token: string) => void;
  logout: () => void;
  // Management-portal RBAC: the admin sidebar SECTIONS this login may see, the
  // management role (null for legacy admins), and whether /me has resolved yet.
  // The backend is authoritative (it also enforces per-section); these gate the UI.
  sections: string[];
  mgmtRole: string | null;
  // admin_users.role for this login ('super_admin' | 'admin' | 'sales'), from
  // /me's JWT claims. `sections` covers nav gating; this exists so the shell can
  // recognise a narrowly-scoped rep and deny-by-default on routes that have no
  // nav entry (see ProtectedRoute) without changing behaviour for anyone else.
  adminRole: string | null;
  // Whether this login has a connected staff/portal account to bridge into
  // ("AI Training" nav link) — true for a bridge-minted session OR a direct
  // login whose email is linked to a staff CommunityMember. Deliberately
  // separate from `mgmtRole`, which (also) narrows admin section access.
  hasPortalAccount: boolean;
  meLoaded: boolean;
  canSection: (section: string) => boolean;
  // Whether this menu is one we could not confirm, and why: 'permissive' when
  // /me never answered, 'cached' when we are showing the last confirmed menu.
  // The shell renders this rather than degrading quietly; see adminSectionAccess.ts.
  meFallback: MeFallback;
  // Ask /me again, for the Retry control on that notice.
  retryMe: () => void;
}

const AuthContext = createContext<AuthContextType>({
  token: null,
  isAuthenticated: false,
  login: () => {},
  logout: () => {},
  sections: [],
  mgmtRole: null,
  adminRole: null,
  hasPortalAccount: false,
  meLoaded: false,
  canSection: () => true,
  meFallback: null,
  retryMe: () => {},
});

function clearMeCache() {
  try { localStorage.removeItem(ME_CACHE_KEY); } catch { /* storage can throw; nothing to do */ }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [token, setToken] = useState<string | null>(() =>
    localStorage.getItem('admin_token')
  );
  const [me, setMe] = useState<MeSnapshot>(EMPTY_SNAPSHOT);
  const [meStatus, setMeStatus] = useState<MeStatus>('loading');
  const [fromCache, setFromCache] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);

  // Resolve the caller's allowed sections from the backend whenever the token
  // changes. Legacy admins get every section; a scoped mgmt login gets only its
  // role's sections. Raw fetch (not the axios instance) to avoid an import cycle.
  //
  // Failure handling lives in adminSectionAccess.ts and matters more than it
  // looks: before 2026-12-03 a failed or non-2xx /me set `sections: []` and
  // called it resolved, which told the shell this admin may see nothing. That
  // emptied the sidebar AND, through ProtectedRoute's identical `canSection`,
  // redirected every admin route to /admin/change-password.
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;

    if (!token) {
      setMe(EMPTY_SNAPSHOT);
      setMeStatus('loading');
      setFromCache(false);
      return;
    }
    setMeStatus('loading');
    setFromCache(false);

    // Out of attempts. Prefer the last confirmed menu over the permissive one:
    // a reload during a backend blip is the common case, and the real menu is
    // better than every link on offer.
    const fallBack = (errorClass: string) => {
      if (!live) return;
      let cached: MeSnapshot | null = null;
      try { cached = readCachedMe(localStorage.getItem(ME_CACHE_KEY)); } catch { cached = null; }
      // Loud on purpose. A silent degrade is the failure this change exists to fix.
      console.warn(JSON.stringify({
        level: 'warn',
        service: 'admin-shell',
        event: 'admin_me_unresolved',
        outcome: 'partial',
        error_class: errorClass,
        context: { fallback: cached ? 'cached' : 'permissive' },
      }));
      if (cached) {
        setMe(cached);
        setFromCache(true);
        setMeStatus('resolved');
        return;
      }
      setMe(EMPTY_SNAPSHOT);
      setFromCache(false);
      setMeStatus('failed');
    };

    const attempt = (n: number) => {
      fetch('/api/admin/me', { headers: { Authorization: `Bearer ${token}` } })
        .then((r) => {
          // A non-2xx used to slide through as `null` and be read as an empty
          // grant. Throw instead, so it reaches the same path as a dropped
          // connection and carries its status for classification.
          if (!r.ok) throw new Error(`${ME_HTTP_PREFIX}${r.status}`);
          return r.json();
        })
        .then((d) => {
          if (!live) return;
          const snapshot = parseMeResponse(d);
          setMe(snapshot);
          setFromCache(false);
          setMeStatus('resolved');
          if (isCacheable(snapshot)) {
            try { localStorage.setItem(ME_CACHE_KEY, serializeMe(snapshot)); } catch { /* ignore */ }
          }
        })
        .catch((err) => {
          if (!live) return;
          const errorClass = meErrorClass(err);
          if (retryableErrorClass(errorClass) && shouldRetry(n)) {
            timer = setTimeout(() => { if (live) attempt(n + 1); }, retryDelayMs(n));
            return;
          }
          fallBack(errorClass);
        });
    };

    attempt(0);
    return () => { live = false; if (timer) clearTimeout(timer); };
  }, [token, retryNonce]);

  const login = useCallback((newToken: string) => {
    // Drop any previous admin's cached menu before the next one resolves, so a
    // second login on this browser can never inherit the first's sections.
    clearMeCache();
    localStorage.setItem('admin_token', newToken);
    setToken(newToken);
  }, []);

  const logout = useCallback(() => {
    clearMeCache();
    localStorage.removeItem('admin_token');
    setToken(null);
  }, []);

  const retryMe = useCallback(() => setRetryNonce((n) => n + 1), []);

  // Gate strictly only when the server actually answered. 'loading' stays
  // permissive (no nav flash for legacy admins, who are the common case) and so
  // does 'failed': "could not find out" is not "may see nothing".
  const canSection = useCallback(
    (section: string) => canSectionFor(meStatus, me.sections, section),
    [meStatus, me.sections],
  );

  return (
    <AuthContext.Provider
      value={{
        token,
        isAuthenticated: !!token,
        login,
        logout,
        sections: me.sections,
        mgmtRole: me.mgmtRole,
        adminRole: me.adminRole,
        hasPortalAccount: me.hasPortalAccount,
        meLoaded: meStatus !== 'loading',
        canSection,
        meFallback: fallbackFor(meStatus, fromCache),
        retryMe,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
