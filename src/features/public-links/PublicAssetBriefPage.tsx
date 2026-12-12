// The page a creator or talent opens from an asset's brief link (US-007): www.verdanote.com/brief/<token>,
// no login. It shows the asset title, its client and the ClickUp brief (Goal / Angle, Examples, the
// Brief grid and the "For the creator" section) laid out as readable sections. The brief is read on
// every load, so a ClickUp edit shows without a new link. Nothing internal reaches this page: the
// public-link function returns the title, client name, brief text and upload link only. View only.
// US-017: when staff pasted a Rolka upload link (for this creator's row or for the asset), an
// "Upload your footage here" section sits above the brief. With no upload link there is none.
import { useParams } from "react-router-dom";
import { BriefView } from "@/features/home/TaskFields";
import { PublicLinkFailure } from "./PublicLinkFailure";
import { PublicShell } from "./PublicShell";
import { usePublicLink } from "./usePublicLink";

interface AssetBrief {
  title: string;
  client_name: string;
  brief: string | null;
  upload_link?: string | null;
}

/** Only a plain web address becomes a button. */
function uploadHref(v: unknown): string | null {
  return typeof v === "string" && /^https?:\/\/\S+$/i.test(v.trim()) ? v.trim() : null;
}

function UploadSection({ href }: { href: string }) {
  return (
    <section className="mt-4 rounded-xl border-2 border-primary/40 bg-primary/5 p-4" aria-labelledby="upload-heading" data-testid="brief-upload">
      <h2 id="upload-heading" className="text-lg font-semibold">Upload your footage here</h2>
      <p className="mt-1 text-sm text-muted-foreground">When your footage is ready, send every clip through this link. No login needed.</p>
      <a href={href} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex items-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">Upload your footage</a>
      <p className="mt-2 break-all text-xs text-muted-foreground">{href}</p>
    </section>
  );
}

export default function PublicAssetBriefPage() {
  const { token = "" } = useParams<{ token: string }>();
  const { data, failure, reload } = usePublicLink<AssetBrief>("brief", token);
  if (failure && !data) return <PublicLinkFailure failure={failure} onRetry={() => void reload()} />;
  if (!data) return <PublicShell title="Loading"><p role="status" className="text-muted-foreground">Loading your brief</p></PublicShell>;
  const upload = uploadHref(data.upload_link);
  return (
    <PublicShell title={data.title || "Your brief"}>
      {data.client_name && <p className="text-sm text-muted-foreground" data-testid="brief-client">Brief for {data.client_name}</p>}
      {upload && <UploadSection href={upload} />}
      <section className="mt-4 rounded-xl border bg-card p-4 shadow-sm" aria-label="Brief" data-testid="public-brief">
        {data.brief?.trim() ? <BriefView text={data.brief} fullHeight /> : <p className="text-muted-foreground">The brief has not been written yet. Check back soon, or ask your Goodo contact.</p>}
      </section>
      <p className="mt-6 text-xs text-muted-foreground">Questions about the brief? Reply to your Goodo contact.</p>
    </PublicShell>
  );
}
