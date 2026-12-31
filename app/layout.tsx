import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Nexovue · Quant Intelligence",
  icons: { icon: "/nexovue.svg" },
  description:
    "Cross-sector AI intelligence platform. Ingest global market data, discover hidden correlations between Crypto, Equities, Macro & Commodities using vector embeddings and LLM reasoning.",
  keywords: ["finance", "AI", "trading signals", "crypto", "equities", "macro", "intelligence"],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}

