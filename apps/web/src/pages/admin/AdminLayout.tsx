import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../../auth/AuthContext';
import { useT } from '../../i18n';
import { PageHeader } from '../../components/AppShell';
import { Callout, useActiveTabInView } from '../../components/ui';
import { v6 } from '../../i18n/v06ui';
import { pv } from '../../i18n/v06privacy';

export function AdminLayout() {
  const t = useT();
  const { isAdmin } = useAuth();
  const tabsRef = useActiveTabInView<HTMLElement>(useLocation().pathname);
  const links = [
    ['kurallar', t.admin.rules],
    ['kullanicilar', t.admin.users],
    ['vekalet', t.admin.delegations],
    ['otomasyon', t.admin.automation],
    ['kontrol-listesi', t.admin.checklist],
    ['tedarikciler', t.admin.suppliers],
    ['musteriler', t.admin.customers],
    ['kisiler', pv.nav.contacts],
    ['veri-aktarimi', v6.adminNav.import],
    ['ekip-performansi', t.teamPerf.nav],
    ['ekip', v6.adminNav.team],
    ['devir', v6.adminNav.handover],
  ] as const;
  return (
    <div className="page">
      <PageHeader title={t.admin.title} />
      {!isAdmin ? <Callout tone="warning" icon="shield">{t.admin.adminOnly}</Callout> : null}
      <nav ref={tabsRef} className="tabs" aria-label={t.admin.title}>
        {links.map(([to, label]) => (
          <NavLink key={to} to={`/yonetim/${to}`} className={({ isActive }) => `tabs__tab ${isActive ? 'is-active' : ''}`}>
            {label}
          </NavLink>
        ))}
      </nav>
      <div className="admin__body">
        <Outlet />
      </div>
    </div>
  );
}
