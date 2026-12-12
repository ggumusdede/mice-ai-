// M-1 store app glue inside the router (renders nothing; no-op in the browser): native start-up and the role's home screen —
// the app opens straight to Karar kutusu (admin / team) or Saha (field), no menus to dig through.
import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { isNative, nativeHomePath } from '../lib/platform';

export function NativeBridge() {
  const nav = useNavigate();
  const loc = useLocation();
  const { status, user } = useAuth();
  const navRef = useRef(nav);
  navRef.current = nav;
  useEffect(() => {
    if (!isNative()) return;
    void import('../lib/native/bootstrap').then((m) => m.bootstrapNative((p) => navRef.current(p))).catch(() => undefined);
  }, []);
  const homed = useRef(false);
  useEffect(() => {
    if (!isNative() || status !== 'authenticated' || homed.current) return;
    homed.current = true;
    const home = nativeHomePath(user?.role);
    if (loc.pathname === '/' && home !== '/') nav(home, { replace: true });
  }, [status, user?.role, loc.pathname, nav]);
  return null;
}
