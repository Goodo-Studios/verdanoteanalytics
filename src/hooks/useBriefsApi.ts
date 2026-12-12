import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { fetchSharedBrief } from "@/lib/publicShareLookups";
import { toast } from "sonner";

/* ── Types ────────────────────────────────── */

export interface BriefTemplate {
  id: string;
  account_id: string | null;
  name: string;
  format: string | null;
  sections: any[];
  created_by: string | null;
  created_at: string;
}

export interface Brief {
  id: string;
  account_id: string;
  template_id: string | null;
  name: string;
  status: string;
  assignee_name: string | null;
  due_date: string | null;
  reference_ad_ids: string[];
  vault_item_id?: string | null;
  ad_studio_reference_ids?: string[];
  content: Record<string, any>;
  share_token: string;
  created_by: string | null;
  created_at: string;
}

/* ── Hooks ────────────────────────────────── */

export function useBriefs(accountId?: string) {
  return useQuery<Brief[]>({
    queryKey: ["briefs", accountId],
    queryFn: async () => {
      let q = supabase.from("briefs" as any).select("*").order("created_at", { ascending: false });
      if (accountId && accountId !== "all") q = q.eq("account_id", accountId);
      const { data, error } = await q;
      if (error) throw error;
      return (data as any[]) || [];
    },
  });
}

export function useBriefTemplates() {
  return useQuery<BriefTemplate[]>({
    queryKey: ["brief_templates"],
    queryFn: async () => {
      const { data, error } = await supabase.from("brief_templates" as any).select("*").order("created_at", { ascending: false });
      if (error) throw error;
      return (data as any[]) || [];
    },
  });
}

export function useBriefById(id: string | null) {
  return useQuery<Brief | null>({
    queryKey: ["briefs", "by-id", id],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await supabase.from("briefs" as any).select("*").eq("id", id!).maybeSingle();
      if (error) throw error;
      return data as Brief | null;
    },
  });
}

export function useBriefByShareToken(token: string | undefined) {
  return useQuery<Brief | null>({
    queryKey: ["brief_share", token],
    enabled: !!token,
    queryFn: async () => {
      // One-row lookup by token (audit 1.3); see src/lib/publicShareLookups.ts.
      return ((await fetchSharedBrief(token as string)) as unknown as Brief) || null;
    },
  });
}

export function useCreateBrief() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (brief: Partial<Brief>) => {
      const { data, error } = await supabase.from("briefs" as any).insert(brief as any).select().single();
      if (error) throw error;
      return data as unknown as Brief;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["briefs"] });
      toast.success("Brief created");
    },
    onError: (e: any) => toast.error("Failed to create brief", { description: e.message }),
  });
}

export function useUpdateBrief() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...updates }: Partial<Brief> & { id: string }) => {
      const { data, error } = await supabase.from("briefs" as any).update(updates as any).eq("id", id).select("id").maybeSingle();
      if (error) throw error;
      if (!data) throw new Error("This brief could not be saved.");
    },
    onSuccess: (_result, { id, ...updates }) => {
      qc.setQueryData<Brief | null>(["briefs", "by-id", id], (row) => row ? { ...row, ...updates } : row);
      qc.invalidateQueries({ queryKey: ["briefs"] });
    },
    onError: (e: any) => toast.error("Failed to update brief", { description: e.message }),
  });
}

export function useDeleteBrief() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("briefs" as any).delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["briefs"] });
      toast.success("Brief deleted");
    },
    onError: (e: any) => toast.error("Failed to delete brief", { description: e.message }),
  });
}

