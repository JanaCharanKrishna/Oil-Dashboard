import { Outlet } from "react-router-dom"
import { AppSidebar } from "@/components/app-sidebar"
import { SidebarProvider, SidebarInset } from "@/components/ui/sidebar"

const MainLayout = () => {
  return (
    <SidebarProvider>
      <AppSidebar />
      <SidebarInset>
        <SidebarInset className="bg-slate-100 min-h-screen">
  <div className="p-6">
    <Outlet />
  </div>
</SidebarInset>

      </SidebarInset>
    </SidebarProvider>
  )
}

export default MainLayout
