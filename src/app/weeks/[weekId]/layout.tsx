import { WeekNavigation } from "@/components/WeekNavigation";
import { getWeeks } from "@/lib/week-data";
import { WeekSyncStatus } from "@/components/SyncStatus";
import { isLocalDataMode } from "@/lib/data-mode";
import { publishedId } from "@/lib/sync/projection";

export default async function WeekLayout({ children, params }: { children: React.ReactNode; params: Promise<{ weekId: string }> }) {
  const { weekId } = await params;
  const weeks = getWeeks().slice().reverse();

  return (
    <>
      <WeekNavigation weekId={weekId} weeks={weeks} />
      {isLocalDataMode() && <div className="mb-4"><WeekSyncStatus id={publishedId("week", weekId)} /></div>}
      {children}
    </>
  );
}
