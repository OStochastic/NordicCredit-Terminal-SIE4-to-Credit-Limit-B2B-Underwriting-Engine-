import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "NordicCredit Terminal // Swedish SIE4 B2B Credit Underwriting Engine",
  description:
    "Institutional B2B corporate card underwriting terminal for Swedish Aktiebolag. Deterministic SIE4 parser, BAS 2024/2026 reconstruction, Altman Z''-score, ABL 25:13 KBR checks, and Fortnox OAuth2 live sync.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`dark ${inter.variable} ${jetbrainsMono.variable}`}>
      <body className="font-sans bg-[#0B0F14] text-slate-200 selection:bg-sky-500/30 selection:text-sky-100">
        {children}
      </body>
    </html>
  );
}
