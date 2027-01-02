'use client'

import { usePathname } from 'next/navigation'
import { AdminNotices } from './admin-notices'
import { Sidebar } from './sidebar'
import { MobileSidebar } from './mobile-sidebar'
import { Header } from './header'
import { SectionNav } from './section-nav'
import { SidebarProvider } from './sidebar-context'
import { RoleProvider } from './role-context'
import { AIProvider, type AIFeatures } from '@/components/ai/ai-provider'
import { CommandBar } from '@/components/ai/command-bar'
import { ChatWidget } from '@/components/ai/chat-widget'
import { Breadcrumb } from '@/components/ui/breadcrumb'
import { KeyboardShortcutHelp } from '@/components/layout/keyboard-shortcut-help'

interface DashboardShellProps {
  children: React.ReactNode
  user: {
    name: string
    email: string
    role: string
  }
  hospital?: {
    name: string
    plan: string
    logo?: string | null
  }
  /** The installed version, so people can tell whether an update is for them. */
  version?: string
  /** Which parts of the AI assistant are on (Settings → AI). */
  aiFeatures?: AIFeatures
}

export function DashboardShell({
  children,
  user,
  hospital,
  version,
  aiFeatures = { chat: true, commandBar: true },
}: DashboardShellProps) {
  const pathname = usePathname()
  return (
    <AIProvider features={aiFeatures}>
      <SidebarProvider>
        <div className="flex h-screen overflow-hidden">
          {/* Sidebar - hidden on mobile */}
          <aside className="hidden md:flex">
            <Sidebar
              role={user.role}
              hospitalName={hospital?.name}
              hospitalLogo={hospital?.logo}
              plan={hospital?.plan}
              version={version}
            />
          </aside>

          {/* Mobile sidebar overlay */}
          <MobileSidebar
            role={user.role}
            hospitalName={hospital?.name}
            hospitalLogo={hospital?.logo}
            plan={hospital?.plan}
          />

          {/* Main content */}
          <div className="flex flex-1 flex-col overflow-hidden">
            <Header user={user} />
            <main className="flex-1 overflow-auto bg-muted/30 p-4 md:p-6">
              <Breadcrumb className="mb-4" />
              <SectionNav role={user.role} />
              {user.role === 'ADMIN' && pathname === '/dashboard' && <AdminNotices />}
              <RoleProvider value={user.role}>{children}</RoleProvider>
            </main>
          </div>
        </div>
      </SidebarProvider>
      {aiFeatures.commandBar && <CommandBar />}
      {aiFeatures.chat && <ChatWidget />}
      <KeyboardShortcutHelp />
    </AIProvider>
  )
}
