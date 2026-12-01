import type { Metadata } from "next";
import { Suspense } from "react";
import "@fontsource/ibm-plex-sans-jp/400.css";
import "@fontsource/ibm-plex-sans-jp/500.css";
import "@fontsource/ibm-plex-sans-jp/600.css";
import "./globals.css";
import { Sidebar, type SidebarData } from "@/components/app/sidebar";
import { readStore } from "@/lib/store";

export const metadata: Metadata = {
  title: "Tsugite",
  description: "チームに散らばった知識を集めて、Clay が新人に教える",
};

export const dynamic = "force-dynamic";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const s = readStore();
  const published = s.lessons.filter((l) => l.status === "published");
  const data: SidebarData = {
    team: s.team.name,
    company: s.team.company,
    courses: s.courses
      .filter((c) => c.status === "published")
      .map((c) => ({ id: c.id, title: c.title, count: published.filter((l) => l.courseId === c.id).length }))
      .filter((c) => c.count > 0),
    reviewCount: s.cards.filter((c) => c.status === "unverified").length,
    watched: s.progress.filter((p) => published.some((l) => l.id === p.lessonId)).length,
    total: published.length,
    extractor: s.extractor,
    lastRunAt: s.lastRunAt,
  };
  return (
    <html lang="ja">
      <body className="min-h-dvh">
        <div className="flex min-h-dvh md:h-dvh">
          <Suspense>
            <Sidebar data={data} />
          </Suspense>
          <main className="min-w-0 flex-1 pt-12 md:p-2 md:pl-0">
            <div className="min-h-[calc(100dvh-3rem)] bg-island md:h-full md:min-h-0 md:overflow-y-auto md:rounded-island">{children}</div>
          </main>
        </div>
      </body>
    </html>
  );
}
