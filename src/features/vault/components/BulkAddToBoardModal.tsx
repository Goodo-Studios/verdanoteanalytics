import { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { X, Loader2, Check, Plus } from "lucide-react";
import { toast } from "sonner";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { CreateBoardModal } from "./CreateBoardModal";
import { bulkAddToBoard, bulkAddMessage } from "../bulkAddToBoard";

interface Board {
  id: string;
  name: string;
}

interface Props {
  itemIds: string[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Runs after the items are added (the library clears its selection). */
  onDone?: () => void;
}

/** Adds every selected vault item to one board, picked from the user's boards or made new. */
export function BulkAddToBoardModal({ itemIds, open, onOpenChange, onDone }: Props) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [boardId, setBoardId] = useState<string | null>(null);

  const { data: boards = [], isLoading } = useQuery<Board[]>({
    queryKey: ["vault-boards", user?.id],
    enabled: !!user && open,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("boards")
        .select("*")
        .eq("user_id", user!.id)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as Board[];
    },
  });

  const close = (next: boolean) => {
    if (!next) setBoardId(null);
    onOpenChange(next);
  };

  const add = useMutation({
    mutationFn: (id: string) => bulkAddToBoard(id, itemIds),
    onSuccess: (result, id) => {
      const name = boards.find((b) => b.id === id)?.name ?? "the board";
      toast.success(bulkAddMessage(result, name));
      qc.invalidateQueries({ queryKey: ["vault-board-items", id] });
      qc.invalidateQueries({ queryKey: ["vault-board-membership"] });
      qc.invalidateQueries({ queryKey: ["vault-boards", user?.id] });
      close(false);
      onDone?.();
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Could not add the items"),
  });

  const count = itemIds.length;

  return (
    <>
      <Dialog.Root open={open} onOpenChange={close}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 bg-black/50 z-40 animate-in fade-in" />
          <Dialog.Content className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-full max-w-sm bg-background rounded-xl shadow-2xl p-6 animate-in zoom-in-95">
            <div className="flex items-center justify-between mb-1">
              <Dialog.Title className="text-lg font-semibold">Add to board</Dialog.Title>
              <Dialog.Close className="p-1 rounded hover:bg-muted transition-colors" aria-label="Close">
                <X className="w-4 h-4" />
              </Dialog.Close>
            </div>
            <Dialog.Description className="text-sm text-muted-foreground mb-4">
              {count} item{count === 1 ? "" : "s"} selected. Pick a board.
            </Dialog.Description>

            {isLoading ? (
              <div className="flex justify-center py-6">
                <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />
              </div>
            ) : boards.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-4">No boards yet. Make one below.</p>
            ) : (
              <div className="space-y-1 max-h-56 overflow-y-auto mb-4" role="listbox" aria-label="Boards">
                {boards.map((board) => {
                  const selected = boardId === board.id;
                  return (
                    <button
                      key={board.id}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onClick={() => setBoardId(selected ? null : board.id)}
                      className={`w-full flex items-center justify-between px-3 py-2 rounded-lg transition-colors text-left border ${
                        selected ? "bg-primary/10 border-primary/30" : "border-transparent hover:bg-muted"
                      }`}
                    >
                      <span className="text-sm font-medium">{board.name}</span>
                      {selected && <Check className="w-4 h-4 text-primary shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="space-y-2">
              <button
                type="button"
                onClick={() => boardId && add.mutate(boardId)}
                disabled={!boardId || add.isPending || count === 0}
                className="w-full flex items-center justify-center gap-2 bg-primary text-primary-foreground rounded-lg px-4 py-2 text-sm font-medium hover:bg-primary/90 disabled:opacity-50 transition-colors"
              >
                {add.isPending && <Loader2 className="w-4 h-4 animate-spin" />}
                Add {count} item{count === 1 ? "" : "s"}
              </button>
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="w-full flex items-center justify-center gap-1.5 border border-dashed border-border rounded-lg px-3 py-2 text-sm text-muted-foreground hover:text-foreground hover:border-primary/50 transition-colors"
              >
                <Plus className="w-3.5 h-3.5" /> New board
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      <CreateBoardModal
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={(id) => {
          qc.invalidateQueries({ queryKey: ["vault-boards", user?.id] });
          setBoardId(id);
        }}
      />
    </>
  );
}
