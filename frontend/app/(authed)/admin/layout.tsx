import type { ReactNode } from "react";
import { AdminSidebar } from "@/components/admin/AdminSidebar";
import { AdminMobileBar } from "@/components/admin/AdminMobileBar";
import { AdminSeasonProvider } from "@/components/admin/AdminSeason";

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <AdminSeasonProvider>
      <div className="flex h-screen overflow-hidden bg-canvas">
        <div className="hidden h-full md:flex md:w-[18%] md:min-w-55 md:max-w-70">
          <AdminSidebar />
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          <AdminMobileBar />
          <main className="no-scrollbar flex-1 overflow-y-auto px-5 py-6 pb-16 md:px-8 md:py-8">
            <div className="mx-auto w-full max-w-300">{children}</div>
          </main>
        </div>
      </div>
    </AdminSeasonProvider>
  );
}
