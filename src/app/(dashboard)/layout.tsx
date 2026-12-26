import Sidebar from "@/components/layout/Sidebar";
import Header from "@/components/layout/Header";
import { Toaster } from "@/components/ui/toast";
import { Dialogs } from "@/components/ui/dialogs";
import AccessGate from "@/components/layout/AccessGate";
import MobileNav from "@/components/layout/MobileNav";
import { SIDEBAR_BOOT } from "@/lib/sidebarMode";
import TestEnvBanner from "@/components/layout/TestEnvBanner";

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="h-full relative">
      {/* the stored sidebar mode (full / icons / hidden) before the first paint — no jump on load */}
      <script dangerouslySetInnerHTML={{ __html: SIDEBAR_BOOT }} />
      <Sidebar />
      <div className="dashboard-content">
        <TestEnvBanner />
        <Header />
        <main className="dashboard-main flex-1 overflow-y-auto min-h-0"><AccessGate>{children}</AccessGate></main>
      </div>
      <MobileNav />
      <Toaster />
      <Dialogs />
    </div>
  );
}
