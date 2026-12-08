import Link from "next/link";
import { STAFF_APP_PRODUCT_NAME } from "@wayfinder/branding";
import { SiteFooter } from "@/components/SiteFooter";

const WAYFINDER_PRO_URL =
  process.env.NEXT_PUBLIC_STAFF_APP_URL?.replace(/\/$/, "") ||
  "https://wayfinder-pro.thejoshuatree.org";

type Props = {
  children: React.ReactNode;
  /** Compact top bar for authenticated staff pages. */
  showStaffNav?: boolean;
  /** Hide schedule setup nav (rare). Default true when staff nav is on. */
  showAdminSetup?: boolean;
  /** Nav label for /admin — "Admin Setup" or "My Schedule & Booking Links". */
  scheduleNavLabel?: string;
  signOutSlot?: React.ReactNode;
};

export function AppShell({
  children,
  showStaffNav = false,
  showAdminSetup = true,
  scheduleNavLabel = "My Schedule & Booking Links",
  signOutSlot,
}: Props) {
  return (
    <div className="rv-atmosphere flex min-h-screen flex-col">
      {showStaffNav ? (
        <header className="relative z-10 border-b border-[color:var(--rv-line)] bg-white/40 backdrop-blur-md">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
            <Link href="/" className="rv-brand text-2xl sm:text-3xl">
              Rendezvous
            </Link>
            <nav className="flex flex-wrap items-center justify-end gap-3 sm:gap-5">
              <a
                href={WAYFINDER_PRO_URL}
                className="rv-nav-link"
                target="_blank"
                rel="noopener noreferrer"
              >
                {STAFF_APP_PRODUCT_NAME}
              </a>
              <Link href="/calendar" className="rv-nav-link">
                Team Calendar
              </Link>
              {showAdminSetup ? (
                <Link href="/admin" className="rv-nav-link">
                  {scheduleNavLabel}
                </Link>
              ) : null}
              {signOutSlot}
            </nav>
          </div>
        </header>
      ) : null}
      <div className="relative z-10 flex-1">{children}</div>
      <SiteFooter />
    </div>
  );
}
