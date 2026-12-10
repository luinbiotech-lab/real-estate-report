import { lazy, Suspense, useEffect, useState } from 'react';
import { Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { Alert, CircularProgress, ThemeProvider } from '@mui/material';
import { applyBrandToDocument, createBrandTheme } from './brand/activeBrand';
import { settingsRepository } from './repositories/propertyRepository';
import type { Settings } from './types';
import Layout from './components/Layout';
import ProductionAuthGate from './components/ProductionAuthGate';
import PropertyList from './pages/PropertyList';
import HomePage from './pages/HomePage';
const PropertyForm = lazy(() => import('./pages/PropertyForm'));
const PropertyDiscoveryPage = lazy(() => import('./pages/PropertyDiscoveryPage'));
const ExcelImport = lazy(() => import('./pages/ExcelImport'));
const BulkIntakePage = lazy(() => import('./pages/BulkIntakePage'));
const AgentOpsPage = lazy(() => import('./pages/AgentOpsPage'));
const AgentControlCenterPage = lazy(() => import('./pages/AgentControlCenterPage'));
const AgentWorkspacePage = lazy(() => import('./pages/AgentWorkspacePage'));
const InteriorWorkspacePage = lazy(() => import('./pages/InteriorWorkspacePage'));
const RoomTwinOperationsPage = lazy(() => import('./pages/RoomTwinOperationsPage'));
const SpatialWorkspacePage = lazy(() => import('./pages/SpatialWorkspacePage'));
const DigitalTwinWorkspacePage = lazy(() => import('./pages/DigitalTwinWorkspacePage'));
const DigitalTwinIntakePage = lazy(() => import('./pages/DigitalTwinIntakePage'));
const ExternalShareCenterPage = lazy(() => import('./pages/ExternalShareCenterPage'));
const RentalIncomeWorkspacePage = lazy(() => import('./pages/RentalIncomeWorkspacePage'));
const ReviewHistoryPage = lazy(() => import('./pages/ReviewHistoryPage'));
const AccessManagementPage = lazy(() => import('./pages/AccessManagementPage'));
const PropertyReadinessCenterPage = lazy(() => import('./pages/PropertyReadinessCenterPage'));
const RiskWorkspacePage = lazy(() => import('./pages/RiskWorkspacePage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const DataBackupCenterPage = lazy(() => import('./pages/DataBackupCenterPage'));
const RemoteMigrationReadinessPage = lazy(() => import('./pages/RemoteMigrationReadinessPage'));
const DocumentPreview = lazy(() => import('./pages/DocumentPreview'));
const PropertyBriefingPage = lazy(() => import('./pages/PropertyBriefingPage'));
const PropertyDataRoomPage = lazy(() => import('./pages/PropertyDataRoomPage'));
const ProfessionalReportSnapshotPage = lazy(() => import('./pages/ProfessionalReportSnapshotPage'));
const ReportHistoryPage = lazy(() => import('./pages/ReportHistoryPage'));
const ExplorePage = lazy(() => import('./pages/ExplorePage'));
const PublicListingPreviewPage = lazy(() => import('./pages/PublicListingPreviewPage'));
const InquiryInboxPage = lazy(() => import('./pages/InquiryInboxPage'));
const GuidePage = lazy(() => import('./pages/GuidePage'));
const AskPage = lazy(() => import('./pages/AskPage'));
const PublicListingPage = lazy(() => import('./pages/PublicListingPage'));
const MarketHome = lazy(() => import('./market/MarketHome'));
const MarketSearch = lazy(() => import('./market/MarketSearch'));
const MarketSell = lazy(() => import('./market/MarketSell'));
import { REMOTE_OPERATIONAL_MODE } from './services/operationalDataMode';

const DAON_MANAGER = '김은미 대표 / 공인중개사';
const DAON_PHONE = '010 9953 1270';
const DAON_EMAIL = 'daonasset.korea@gmail.com';
const DAON_COMPANY = 'DA:ON ASSET';
const DAON_SLOGAN = 'PROPERTY DATA & AGENT PLATFORM';

const defaults: Settings = {
  companyName: DAON_COMPANY,
  brandSlogan: DAON_SLOGAN,
  logo: '',
  defaultManager: DAON_MANAGER,
  phone: DAON_PHONE,
  email: DAON_EMAIL,
  footerText: '본 자료는 매각 검토용 요약자료이며 계약 전 권리관계 및 현장 재확인이 필요합니다.',
  reportContactMode: 'mobile_email_only',
};

// Brand tokens drive the app theme (DA:ON now; LUIN by VITE_APP_BRAND later). Report MASTER styles are separate and locked.
applyBrandToDocument();
const theme = createBrandTheme();

function AppContent() {
  const [ready, setReady] = useState(false);
  const [settings, setSettings] = useState(defaults);
  const [startupError, setStartupError] = useState('');

  useEffect(() => {
    void (async () => {
      try {
        if (__DAON_INCLUDE_LOCAL_BOOTSTRAP__) {
          const { localBootstrapService } = await import('./services/localBootstrapService');
          await localBootstrapService.ensure({
            managerName: DAON_MANAGER,
            managerPhone: DAON_PHONE,
            managerEmail: DAON_EMAIL,
            companyName: DAON_COMPANY,
          });
        }

        const stored = await settingsRepository.get();
        const normalizedSettings: Settings = stored?.companyName === '에셋브리프 부동산중개'
          ? defaults
          : { ...defaults, ...(stored ?? {}), reportContactMode: 'mobile_email_only' };

        if (!REMOTE_OPERATIONAL_MODE && (!stored || JSON.stringify(normalizedSettings) !== JSON.stringify(stored))) {
          await settingsRepository.save(normalizedSettings);
        }

        setSettings(normalizedSettings);
      } catch (reason) {
        setStartupError(reason instanceof Error ? reason.message : '플랫폼 초기 데이터를 불러오지 못했습니다.');
      } finally {
        setReady(true);
      }
    })();
  }, []);

  if (!ready) return <div className="center"><CircularProgress /></div>;
  if (startupError) return <main style={{ padding: 28 }}><Alert severity="error"><strong>플랫폼 초기화 실패</strong> · {startupError}</Alert></main>;

  return <Suspense fallback={<div className="center"><CircularProgress /></div>}><Routes>
    <Route element={<Layout />}>
      {/* 2026-11-13: site main page first, the list moved to /properties. */}
      <Route index element={<HomePage />} />
      <Route path="properties" element={<PropertyList />} />
      {/* 2026-11-15 platform upgrade: buyer-side explore + public listing preview (not published yet). */}
      <Route path="explore" element={<ExplorePage />} />
      <Route path="listing/:id" element={<PublicListingPreviewPage />} />
      <Route path="inquiries" element={<InquiryInboxPage />} />
      <Route path="guide" element={<GuidePage />} />
      <Route path="ask" element={<AskPage />} />
      <Route path="control-center" element={<AgentControlCenterPage />} />
      <Route path="discover" element={<PropertyDiscoveryPage />} />
      <Route path="agents/:agentId" element={<AgentWorkspacePage />} />
      <Route path="property/new" element={<PropertyForm settings={settings} />} />
      {/* One property screen (2026-11-12 redesign). The former Data Room URL redirects with its ?tab= intact. */}
      <Route path="property/:id" element={<PropertyDataRoomPage />} />
      <Route path="property/:id/data-room" element={<LegacyDataRoomRedirect />} />
      <Route path="property/:id/edit" element={<PropertyForm settings={settings} />} />
      <Route path="import" element={<ExcelImport />} />
      <Route path="bulk-intake" element={<BulkIntakePage />} />
      <Route path="readiness" element={<PropertyReadinessCenterPage />} />
      <Route path="interior" element={<InteriorWorkspacePage />} />
      <Route path="room-ops" element={<RoomTwinOperationsPage />} />
      <Route path="spatial" element={<SpatialWorkspacePage />} />
      <Route path="digital-twin-intake" element={<DigitalTwinIntakePage />} />
      <Route path="digital-twin" element={<DigitalTwinWorkspacePage />} />
      <Route path="external-shares" element={<ExternalShareCenterPage />} />
      <Route path="income" element={<RentalIncomeWorkspacePage />} />
      <Route path="review-history" element={<ReviewHistoryPage />} />
      <Route path="access" element={<AccessManagementPage />} />
      <Route path="risk" element={<RiskWorkspacePage />} />
      <Route path="agents" element={<AgentOpsPage />} />
      <Route path="report-history" element={<ReportHistoryPage />} />
      <Route path="backup" element={<DataBackupCenterPage />} />
      <Route path="migration-readiness" element={<RemoteMigrationReadinessPage settings={settings} />} />
      <Route path="settings" element={<SettingsPage settings={settings} onSave={setSettings} />} />
    </Route>
    <Route path="document/:kind/:id" element={<DocumentPreview />} />
    <Route path="properties/:id/briefing" element={<PropertyBriefingPage settings={settings} />} />
    <Route path="professional-report/snapshot/:snapshotId" element={<ProfessionalReportSnapshotPage />} />
    <Route path="*" element={<Navigate to="/" />} />
  </Routes></Suspense>;
}

/** Buyer pages served without the workspace login: the market /p and one listing /p/<public id>. */
function isPublicPath(pathname: string) {
  return pathname === '/p' || pathname.startsWith('/p/');
}

export default function App() {
  const { pathname } = useLocation();
  // Buyer pages (/p/<public id>) are the only screens served without the workspace login (phase 2, 2026-11-18).
  // They read a published snapshot with the anon key and never mount the workspace, its bootstrap or its data.
  // 2026-12-11: /p is the public market (every published listing), the buyer's front door. Same rules as /p/<id>.
  if (isPublicPath(pathname)) {
    return <ThemeProvider theme={theme}>
      <Suspense fallback={<div className="center"><CircularProgress /></div>}><Routes>
        <Route path="p" element={<MarketHome />} />
        <Route path="p/search" element={<MarketSearch />} />
        <Route path="p/sell" element={<MarketSell />} />
        <Route path="p/:publicId" element={<PublicListingPage />} />
      </Routes></Suspense>
    </ThemeProvider>;
  }
  return <ThemeProvider theme={theme}>
    <ProductionAuthGate>
      <AppContent />
    </ProductionAuthGate>
  </ThemeProvider>;
}

/** Old links (/property/:id/data-room?tab=…) open the same property and tab on the unified property screen. */
export function LegacyDataRoomRedirect() {
  const { id = '' } = useParams();
  const { search } = useLocation();
  return <Navigate to={`/property/${encodeURIComponent(id)}${search}`} replace />;
}
