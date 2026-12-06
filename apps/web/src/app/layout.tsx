import type { Metadata, Viewport } from "next";
import Link from "@/components/link";
import type { ReactNode } from "react";
import { COHORT } from "@/lib/cohort";
import { SITE_NAME, siteUrl } from "@/lib/site";

import "./globals.css";

export const metadata: Metadata = {
  metadataBase: siteUrl(),
  title: { default: SITE_NAME, template: `%s | ${SITE_NAME}` },
  description: `دليل غير رسمي لاختيار المقررات الاختيارية لطلاب دفعة ${COHORT} في الحاسب وأنظمة المعلومات بجامعة الإمام`,
  applicationName: SITE_NAME,
  // Said in the metadata as well as on the page, because a link preview is
  // often the only thing someone reads before forming an impression.
  openGraph: {
    type: "website",
    locale: "ar_SA",
    siteName: SITE_NAME,
    title: SITE_NAME,
    description: `دليل طلابي غير رسمي وتطوعي لاختيار المقررات الاختيارية، لدفعة ${COHORT} حالياً. غير تابع لجامعة الإمام.`,
  },
  twitter: { card: "summary" },
  // Mirrors robots.ts: the catalog is indexable, instructor pages are not.
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ar" dir="rtl">
      <body className="min-h-dvh">
        <header className="sticky top-0 z-10 border-b border-primary/10 bg-card/70 backdrop-blur-xl backdrop-saturate-150">
          <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:flex-nowrap sm:px-6">
            <Link href="/" className="font-brand text-2xl leading-none font-black text-primary">
              نهج
            </Link>
            {/* Never presented as official. A hard constraint, not a preference. */}
            <span className="ms-auto text-xs text-muted-foreground sm:order-last">غير رسمي</span>
            {/* Six links and the logo do not fit one line at 360px. Below sm
                the links take a row of their own and scroll sideways rather
                than wrap into a third. */}
            <nav className="-mx-4 flex w-[calc(100%+2rem)] items-center gap-2.5 overflow-x-auto px-4 text-sm whitespace-nowrap sm:mx-0 sm:w-auto sm:gap-4 sm:overflow-visible sm:px-0">
              <Link className="text-muted-foreground hover:text-foreground" href="/plan">
                ماذا أسجّل
              </Link>
              <Link className="text-muted-foreground hover:text-foreground" href="/programmes">
                الخطط
              </Link>
              <Link className="text-muted-foreground hover:text-foreground" href="/courses">
                المقررات
              </Link>
              <Link className="text-muted-foreground hover:text-foreground" href="/prerequisites">
                المتطلبات
              </Link>
              <Link className="text-muted-foreground hover:text-foreground" href="/instructors">
                المدرّسون
              </Link>
              <Link className="text-muted-foreground hover:text-foreground" href="/policy">
                السياسة
              </Link>
            </nav>
          </div>
        </header>
        {children}
      </body>
    </html>
  );
}
