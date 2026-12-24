import type { Metadata } from "next";
import { IBM_Plex_Sans, JetBrains_Mono, Space_Grotesk } from "next/font/google";
import "./globals.css";
import { NavBar } from "@/components/NavBar";

const ibmPlexSans = IBM_Plex_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-ibm-plex",
  display: "swap",
});

const spaceGrotesk = Space_Grotesk({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  variable: "--font-space-grotesk",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "pgtune | PostgreSQL & pgvector EXPLAIN Lab",
  description:
    "Interactive PostgreSQL and pgvector EXPLAIN (ANALYZE, BUFFERS) experiment lab comparing B-Tree, GIN, GiST, HNSW iterative_scan, covering indexes, and vector RAM sizing.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${ibmPlexSans.variable} ${spaceGrotesk.variable} ${jetbrainsMono.variable}`}
    >
      <body className="antialiased flex flex-col min-h-screen">
        <NavBar />
        <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
          {children}
        </main>
        <footer className="border-t border-[var(--rule)] bg-[var(--bg-surface)] mt-12">
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs text-[var(--muted)]">
            <span className="font-mono">pgtune · Allowlisted read-only EXPLAIN (ANALYZE, BUFFERS) workbench</span>
            <span>PostgreSQL 17 · pgvector HNSW · Zero arbitrary SQL execution</span>
          </div>
        </footer>
      </body>
    </html>
  );
}
