import type { Metadata, Viewport } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { SITE_NAME, siteUrl } from "@/lib/site";

import "./globals.css";

export const metadata: Metadata = {
  metadataBase: siteUrl(),
  title: { default: SITE_NAME, template: `%s | ${SITE_NAME}` },
  description:
    "دليل غير رسمي لاختيار المقررات الاختيارية لطلاب الحاسب وأنظمة المعلومات بجامعة الإمام",
  applicationName: SITE_NAME,
  // Said in the metadata as well as on the page, because a link preview is
  // often the only thing someone reads before forming an impression.
  openGraph: {
    type: "website",
    locale: "ar_SA",
    siteName: SITE_NAME,
    title: SITE_NAME,
    description:
      "دليل طلابي غير رسمي وتطوعي لاختيار المقررات الاختيارية. غير تابع لجامعة الإمام.",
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
          <div className="mx-auto flex w-full max-w-5xl items-center gap-4 px-4 py-3 sm:px-6">
            <Link href="/" className="font-brand text-2xl leading-none font-black text-primary">
              نهج
            </Link>
            <nav className="flex items-center gap-4 text-sm">
              <Link className="text-muted-foreground hover:text-foreground" href="/programmes">
                الخطط
              </Link>
              <Link className="text-muted-foreground hover:text-foreground" href="/courses">
                المقررات
              </Link>
              <Link className="text-muted-foreground hover:text-foreground" href="/instructors">
                المدرّسون
              </Link>
              <Link className="text-muted-foreground hover:text-foreground" href="/policy">
                السياسة
              </Link>
            </nav>
            {/* Never presented as official. A hard constraint, not a preference. */}
            <span className="ms-auto text-xs text-muted-foreground">غير رسمي</span>
          </div>
        </header>
        {children}
      </body>
    </html>
  );
}
