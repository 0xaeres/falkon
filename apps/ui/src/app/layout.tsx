import type { Metadata } from "next";
import localFont from "next/font/local";
import { Suspense } from "react";
import { Messages } from "@/components/layout/shell/messages";
import "./globals.css";
const mona = localFont({
  src: "../../public/fonts/MonaSans-latin.woff2",
  variable: "--font-mona",
  weight: "200 900",
  declarations: [{ prop: "font-stretch", value: "75% 125%" }],
  display: "swap",
});
const mono = localFont({
  src: "../../node_modules/geist/dist/fonts/geist-mono/GeistMono-Variable.woff2",
  variable: "--font-geist-mono",
  display: "swap",
  preload: false,
});
export const metadata: Metadata = {
  title: { default: "Falkon", template: "%s · Falkon" },
  description: "Product-scoped code context, backed by source evidence.",
  icons: { icon: "/brand/falkon-app-icon.svg" },
};
export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${mona.variable} ${mono.variable}`}>
      <body>
        <a
          className="fixed top-2 left-2 z-[100] -translate-y-[150%] rounded-lg bg-primary px-4 py-2.5 text-primary-foreground focus:translate-y-0"
          href="#main"
        >
          Skip to content
        </a>
        {children}
        {/* Above every page, so leaving the workspace keeps a pending Undo. The path is request data while prerendering. */}
        <Suspense fallback={null}>
          <Messages />
        </Suspense>
      </body>
    </html>
  );
}
