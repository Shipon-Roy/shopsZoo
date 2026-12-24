import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Script from "next/script";
import "./globals.css";

import { dashboardThemeInitScript } from "@/lib/dashboard-theme";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// Runs before paint on dashboard routes only (see the helper): restores a
// saved light/dark preference onto <html> without a light flash.
const DASHBOARD_THEME_INIT = dashboardThemeInitScript();

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXTAUTH_URL ?? "http://localhost:3000"),
  title: {
    default: "ShopsZoo — online shopping for fashion, electronics, home & more",
    template: "%s | ShopsZoo",
  },
  description: "ShopsZoo — online shopping for fashion, electronics, home & more",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      // The pre-paint script may add `dark` before hydration; this element
      // is the only one whose class can legitimately differ from the server HTML.
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        {children}
        <Script
          id="dashboard-theme-init"
          strategy="beforeInteractive"
          dangerouslySetInnerHTML={{ __html: DASHBOARD_THEME_INIT }}
        />
      </body>
    </html>
  );
}
