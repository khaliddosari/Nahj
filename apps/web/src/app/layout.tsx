import type { Metadata, Viewport } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "نهج",
  description:
    "دليل غير رسمي لاختيار المقررات الاختيارية لطلاب الحاسب وأنظمة المعلومات بجامعة الإمام",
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
