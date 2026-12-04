import { Navigate, Route, Routes } from "react-router-dom";
import { Sidebar } from "@/components/layout/Sidebar";
import { BacktestsPage } from "@/pages/BacktestsPage";
import { DashboardPage } from "@/pages/DashboardPage";
import { FootballHubPage } from "@/pages/FootballHubPage";
import { Happy8Page } from "@/pages/Happy8Page";
import { HistoryPage } from "@/pages/HistoryPage";
import { LedgerHubPage } from "@/pages/LedgerHubPage";
import { PromptsPage } from "@/pages/PromptsPage";
import { SettingsPage } from "@/pages/SettingsPage";
import { WorldCupPage } from "@/pages/WorldCupPage";

export default function App(): JSX.Element {
  return (
    <div className="flex min-h-[100dvh] w-full flex-col bg-background text-foreground md:flex-row">
      <Sidebar />
      <main className="min-w-0 flex-1 overflow-x-hidden">
        <div className="mx-auto max-w-7xl px-3.5 pb-24 pt-4 sm:px-6 md:pb-10 md:pt-6 lg:px-8 lg:py-10">
          <Routes>
            <Route path="/" element={<Happy8Page />} />
            <Route path="/football" element={<FootballHubPage />} />
            <Route path="/ssq-dlt" element={<DashboardPage />} />
            <Route path="/records" element={<LedgerHubPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            {/* 保留原独立路由兼容 */}
            <Route path="/history" element={<HistoryPage />} />
            <Route path="/backtests" element={<BacktestsPage />} />
            <Route path="/worldcup" element={<WorldCupPage />} />
            <Route path="/prompts" element={<PromptsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </div>
      </main>
    </div>
  );
}
