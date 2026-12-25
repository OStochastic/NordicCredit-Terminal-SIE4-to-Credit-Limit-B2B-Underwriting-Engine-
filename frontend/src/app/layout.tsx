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
  title: "NordicCredit — Institutional B2B Underwriting & Corporate Credit",
  description:
    "Deterministic Swedish SIE4-to-Credit-Limit underwriting engine for Aktiebolag. Real-time Fortnox OAuth2, Open Banking PSD2 1930 reconciliation, Two-Stage BankID, BAS 2024/2026 reconstruction, and ABL 25:13 / 21:1 checks.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="sv" className={`${inter.variable} ${jetbrainsMono.variable}`}>
      <body className="font-sans bg-white text-[#111111] selection:bg-[#E4F629]/50 selection:text-[#111111]">
        {children}
      </body>
    </html>
  );
}
