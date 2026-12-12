/**
 * The browser side of the reference library's long jobs (US-010 fix). The server functions each do
 * a small, bounded piece so they stay inside the edge worker limits; these loops call them until
 * the job is done:
 *
 *   importInRounds   calls ad-studio-reference-import while it says stopped_early (at most
 *                    MAX_IMPORT_ROUNDS calls), reporting "imported N of M" as it goes.
 *   describeMissing  calls ad-studio-reference-describe for each row with no description, two at
 *                    a time, reporting "described N of M".
 *   embedMissing     calls ad-studio-reference-describe in embed mode for each row that has a
 *                    description but is not indexed for search yet (US-011), two at a time.
 */
import { describeReference, embedReference, importStoreReferences, type ReferenceRow } from "@/lib/adStudioReferences";

export const MAX_IMPORT_ROUNDS = 10;
export const DESCRIBE_CONCURRENCY = 2;

export interface ImportSummary {
  /** New images saved over all rounds. */
  imported: number;
  /** New images the store had when the import started (found minus already saved). */
  total: number;
  /** Images that were already saved before this import. */
  alreadySaved: number;
  /** Images that still failed in the last round. */
  failed: number;
  found: number;
  rounds: number;
  /** False when it stopped with images left (round cap, or a round that saved nothing). */
  finished: boolean;
  newIds: string[];
}

export async function importInRounds(
  accountId: string,
  storeUrl: string,
  onProgress?: (imported: number, total: number) => void,
): Promise<ImportSummary> {
  const summary: ImportSummary = { imported: 0, total: 0, alreadySaved: 0, failed: 0, found: 0, rounds: 0, finished: false, newIds: [] };
  for (let round = 0; round < MAX_IMPORT_ROUNDS; round++) {
    const r = await importStoreReferences(accountId, storeUrl);
    summary.rounds++;
    if (round === 0) {
      summary.found = r.found;
      summary.alreadySaved = r.skipped;
      summary.total = Math.max(0, r.found - r.skipped);
    }
    summary.imported += r.imported;
    summary.failed = r.failed;
    summary.newIds.push(...(r.new_ids ?? []));
    onProgress?.(summary.imported, summary.total);
    if (!r.stopped_early) {
      summary.finished = true;
      break;
    }
    // A round that saved nothing would only retry the same failing images.
    if (r.imported === 0) break;
  }
  return summary;
}

export interface DescribeSummary {
  described: number;
  failed: number;
  errors: string[];
}

/** Describe each row, DESCRIBE_CONCURRENCY at a time. Failures are counted, not thrown. */
export async function describeMissing(
  rows: Pick<ReferenceRow, "id">[],
  onDescribed: (id: string, result: { description: string; tags: string[] }) => void,
  onProgress?: (done: number, total: number) => void,
): Promise<DescribeSummary> {
  const summary: DescribeSummary = { described: 0, failed: 0, errors: [] };
  let next = 0;
  let done = 0;
  onProgress?.(0, rows.length);
  const worker = async () => {
    while (next < rows.length) {
      const row = rows[next++];
      try {
        onDescribed(row.id, await describeReference(row.id));
        summary.described++;
      } catch (e) {
        summary.failed++;
        if (summary.errors.length < 3) summary.errors.push(e instanceof Error ? e.message : String(e));
      }
      onProgress?.(++done, rows.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(DESCRIBE_CONCURRENCY, rows.length) }, worker));
  return summary;
}

export interface EmbedSummary {
  embedded: number;
  failed: number;
  errors: string[];
}

/**
 * Index already described rows for search (US-011), one row per call, DESCRIBE_CONCURRENCY at a
 * time. Failures are counted, not thrown.
 */
export async function embedMissing(ids: string[], onProgress?: (done: number, total: number) => void): Promise<EmbedSummary> {
  const summary: EmbedSummary = { embedded: 0, failed: 0, errors: [] };
  let next = 0;
  let done = 0;
  onProgress?.(0, ids.length);
  const worker = async () => {
    while (next < ids.length) {
      const id = ids[next++];
      try {
        await embedReference(id);
        summary.embedded++;
      } catch (e) {
        summary.failed++;
        if (summary.errors.length < 3) summary.errors.push(e instanceof Error ? e.message : String(e));
      }
      onProgress?.(++done, ids.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(DESCRIBE_CONCURRENCY, ids.length) }, worker));
  return summary;
}
