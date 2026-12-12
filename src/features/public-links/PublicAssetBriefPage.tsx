// The page a creator or talent opens from an asset's brief link (US-007): www.verdanote.com/brief/<token>,
// no login. It shows the asset title, its client and the ClickUp brief (Goal / Angle, Examples, the
// Brief grid and the "For the creator" section) laid out as readable sections. The brief is read on
// every load, so a ClickUp edit shows without a new link. Nothing internal reaches this page: the
// public-link function returns the title, client name and brief text only. View only.
import { useParams } from "react-router-dom";
import { BriefView } from "@/features/home/TaskFields";
import { PublicLinkFailure } from "./PublicLinkFailure";
import { PublicShell } from "./PublicShell";
import { usePublicLink } from "./usePublicLink";

interface AssetBrief {
  title: string;
  client_name: string;
  brief: string | null;
}

export default function PublicAssetBriefPage() {
  const { token = "" } = useParams<{ token: string }>();
  const { data, failure, reload } = usePublicLink<AssetBrief>("brief", token);
  if (failure && !data) return <PublicLinkFailure failure={failure} onRetry={() => void reload()} />;
  if (!data) return <PublicShell title="Loading"><p role="status" className="text-muted-foreground">Loading your brief</p></PublicShell>;
  return (
    <PublicShell title={data.title || "Your brief"}>
      {data.client_name && <p className="text-sm text-muted-foreground" data-testid="brief-client">Brief for {data.client_name}</p>}
      <section className="mt-4 rounded-xl border bg-card p-4 shadow-sm" aria-label="Brief" data-testid="public-brief">
        {data.brief?.trim() ? <BriefView text={data.brief} fullHeight /> : <p className="text-muted-foreground">The brief has not been written yet. Check back soon, or ask your Goodo contact.</p>}
      </section>
      <p className="mt-6 text-xs text-muted-foreground">Questions about the brief? Reply to your Goodo contact.</p>
    </PublicShell>
  );
}
