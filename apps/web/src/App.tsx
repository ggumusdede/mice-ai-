import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './auth/AuthContext';
import { AppShell } from './components/AppShell';
import { Button, Loading } from './components/ui';
import { useLang, useT } from './i18n';
import { Fragment } from 'react';
import { LoginPage, SsoReturnPage } from './pages/Login';
import { BonusPage } from './pages/BonusPage';
import { useAuth as useAuthV05b } from './auth/AuthContext';
import { DecisionInboxPage } from './pages/DecisionInbox';
import { ProjectsPage } from './pages/Projects';
import { IntakePage } from './pages/Intake';
import { ProjectPage } from './pages/project/ProjectPage';
import { FieldPanelPage } from './pages/FieldPanel';
import { WeeklyReportPage } from './pages/WeeklyReport';
import { DepositExceptionsPage } from './pages/DepositExceptions';
import { FinancePage } from './pages/FinancePage';
import { AdminLayout } from './pages/admin/AdminLayout';
import { RulesPage } from './pages/admin/RulesPage';
import { UsersPage } from './pages/admin/UsersPage';
import { DelegationsPage } from './pages/admin/DelegationsPage';
import { AutomationPage } from './pages/admin/AutomationPage';
import { ChecklistPage } from './pages/admin/ChecklistPage';
import { SuppliersPage } from './pages/admin/SuppliersPage';
import { CustomersPage } from './pages/admin/CustomersPage';
import { ContactsPage } from './pages/admin/ContactsPage';
import { DataImportPage } from './pages/admin/DataImportPage';
import { TeamPerformancePage } from './pages/admin/TeamPerformancePage';
import { SupplierRfqPage } from './pages/public/SupplierRfqPage';
import { CustomerQuotePage } from './pages/public/CustomerQuotePage';
import { RoomingPage } from './pages/public/RoomingPage';
import { ExtraApprovalPage } from './pages/public/ExtraApprovalPage';
import { SurveyPage } from './pages/public/SurveyPage';
import { InvitePage } from './pages/public/InvitePage';
import { EmptyState } from './components/ui';
import { TeamPage } from './pages/admin/TeamPage';
import { HandoverPage } from './pages/admin/HandoverPage';
import { HandoverDetailPage } from './pages/HandoverDetail';
import { MyDashboardPage } from './pages/MyDashboard';
import { TransparencyPage } from './pages/Transparency';
import { ForwardToProjectPage } from './pages/ForwardToProject';

function RequireAuth() {
  const { status, refresh } = useAuth();
  const t = useT();
  const loc = useLocation();
  if (status === 'loading') {
    return (
      <div className="center-screen">
        <Loading />
        <Button variant="ghost" size="sm" onClick={() => void refresh()}>{t.common.retry}</Button>
      </div>
    );
  }
  if (status === 'anonymous') return <Navigate to="/giris" replace state={{ from: loc.pathname + loc.search }} />;
  return <Outlet />;
}

export function App() {
  const { lang } = useLang();
  const t = useT();
  return (
    // v0.6 L-1: keyed by language → every screen re-reads its dictionaries after a switch (auth / router state stay mounted)
    <Fragment key={lang}>
    <Routes>
      {/* Public token pages — no login, minimal layout (§10, §7 Adım 4/6/8, §17.7, §17.9) */}
      <Route path="/s/rfq/:token" element={<SupplierRfqPage />} />
      <Route path="/q/:token" element={<CustomerQuotePage />} />
      <Route path="/r/:token" element={<RoomingPage />} />
      <Route path="/e/:token" element={<ExtraApprovalPage />} />
      <Route path="/survey/:token" element={<SurveyPage />} />
      {/* pilot: staff invite / first-admin setup link (single use) */}
      <Route path="/davet/:token" element={<InvitePage />} />

      <Route path="/giris" element={<LoginPage />} />
      <Route path="/giris/sso" element={<SsoReturnPage />} />

      <Route element={<RequireAuth />}>
        <Route element={<AppShell />}>
          <Route index element={<HomeRoute />} />
          <Route path="projeler" element={<ProjectsPage />} />
          <Route path="projeler/yeni" element={<IntakePage />} />
          <Route path="projeler/:id/:tab?" element={<ProjectPage />} />
          <Route path="saha" element={<FieldPanelPage />} />
          <Route path="rapor" element={<WeeklyReportPage />} />
          <Route path="kapora-istisnalari" element={<DepositExceptionsPage />} />
          <Route path="finans" element={<FinancePage />} />
          <Route path="benim" element={<MyDashboardPage />} />
          <Route path="prim" element={<BonusPage />} />
          <Route path="olcum" element={<TransparencyPage />} />
          <Route path="ilet" element={<ForwardToProjectPage />} />
          <Route path="devir/:id" element={<HandoverDetailPage />} />
          <Route path="yonetim" element={<AdminLayout />}>
            <Route index element={<Navigate to="kurallar" replace />} />
            <Route path="kurallar" element={<RulesPage />} />
            <Route path="kullanicilar" element={<UsersPage />} />
            <Route path="vekalet" element={<DelegationsPage />} />
            <Route path="otomasyon" element={<AutomationPage />} />
            <Route path="kontrol-listesi" element={<ChecklistPage />} />
            <Route path="tedarikciler" element={<SuppliersPage />} />
            <Route path="musteriler" element={<CustomersPage />} />
            <Route path="kisiler" element={<ContactsPage />} />
            <Route path="veri-aktarimi" element={<DataImportPage />} />
            <Route path="ekip-performansi" element={<TeamPerformancePage />} />
            <Route path="ekip" element={<TeamPage />} />
            <Route path="devir" element={<HandoverPage />} />
          </Route>
          <Route path="*" element={<EmptyState icon="info" title={t.common.pageNotFound} />} />
        </Route>
      </Route>
    </Routes>
    </Fragment>
  );
}

/** v0.5 §20.13: the read-only accountant has no decision inbox — its start page is Finance. */
function HomeRoute() {
  const { user } = useAuthV05b();
  if (user?.role === 'accountant') return <Navigate to="/finans" replace />;
  return <DecisionInboxPage />;
}
