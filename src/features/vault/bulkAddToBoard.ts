import { supabase } from "@/integrations/supabase/client";

export interface BulkAddResult {
  /** Items newly put on the board. */
  added: number;
  /** Items that were already on the board and were left alone. */
  skipped: number;
}

/**
 * Puts every item on the board. Items already on it are skipped and counted, never duplicated:
 * the board's current items are read first, and the insert ignores a duplicate that lands in
 * between (board_items is unique on board_id + item_id).
 */
export async function bulkAddToBoard(boardId: string, itemIds: string[]): Promise<BulkAddResult> {
  const ids = [...new Set(itemIds)];
  if (ids.length === 0) return { added: 0, skipped: 0 };

  const { data: existing, error: readError } = await supabase
    .from("board_items")
    .select("item_id")
    .eq("board_id", boardId)
    .in("item_id", ids);
  if (readError) throw readError;
  const onBoard = new Set((existing ?? []).map((r: { item_id: string }) => r.item_id));
  const toAdd = ids.filter((id) => !onBoard.has(id));
  if (toAdd.length === 0) return { added: 0, skipped: ids.length };

  const { data: inserted, error } = await supabase
    .from("board_items")
    .upsert(
      toAdd.map((item_id) => ({ board_id: boardId, item_id })),
      { onConflict: "board_id,item_id", ignoreDuplicates: true },
    )
    .select("item_id");
  if (error) throw error;
  const added = (inserted ?? []).length;
  return { added, skipped: ids.length - added };
}

/** The toast after a bulk add, for example "4 items added to Hook Inspiration (1 already there)". */
export function bulkAddMessage(result: BulkAddResult, boardName: string): string {
  const { added, skipped } = result;
  const plural = (n: number) => `${n} item${n === 1 ? "" : "s"}`;
  if (added === 0) return `All ${plural(skipped)} were already on ${boardName}`;
  const base = `${plural(added)} added to ${boardName}`;
  return skipped > 0 ? `${base} (${skipped} already there)` : base;
}
