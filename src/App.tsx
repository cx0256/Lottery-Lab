import { Navigate, Route, Routes } from "react-router-dom";
import { Sidebar } from "@/components/layout/Sidebar";
import { FootballHubPage } from "@/pages/FootballHubPage";
import { Happy8Page } from "@/pages/Happy8Page";
import { LedgerHubPage } from "@/pages/LedgerHubPage";
import { SettingsPage } from "@/pages/SettingsPage";

export default function App(): JSX.Element {
  return (
    <div className="flex min-h-[100dvh] w-full flex-col bg-background text-foreground md:flex-row">
      <Sidebar />
      <main className="min-w-0 flex-1 overflow-x-hidden">
        <div className="mx-auto max-w-7xl px-3.5 pb-24 pt-3 sm:px-6 md:pb-10 md:pt-6 lg:px-8 lg:py-10">
          <Routes>
            <Route path="/" element={<Happy8Page />} />
            <Route path="/football" element={<FootballHubPage />} />
            <Route path="/records" element={<LedgerHubPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            {/* 兼容历史独立路由并统一跳转到新入口 */}
            <Route path="/ssq-dlt" element={<Navigate to="/?game=ssq" replace />} />
            <Route path="/history" element={<Navigate to="/records" replace />} />
            <Route path="/backtests" element={<Navigate to="/records?view=stats" replace />} />
            <Route path="/worldcup" element={<Navigate to="/football?tab=worldcup" replace />} />
            <Route path="/prompts" element={<Navigate to="/settings?section=prompts" replace />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </div>
      </main>
    </div>
  );
}
