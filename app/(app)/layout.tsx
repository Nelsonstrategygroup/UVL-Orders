import AppShell from "@/components/AppShell";
import { requireUser } from "@/lib/auth/current-user";
import { getTrendsAccess } from "@/lib/pnl/trendsAccess";

// Every screen after login. The proxy has already checked the session,
// the 3:00 AM rule, and which screens this person may open.
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  // P&L Trends: open to admins or owners, as the database decides (can_view_pl_trends()).
  const trends = await getTrendsAccess();
  return (
    <AppShell userId={user.id} role={user.role} perms={user.perms} displayName={user.displayName} trends={trends.show} trendsPreview={trends.preview}>
      {children}
    </AppShell>
  );
}
