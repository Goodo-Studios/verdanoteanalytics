export interface Pending {
  creator_name: string | null;
  creator_email: string | null;
  contract_link: string | null;
  contract_start: string | null;
  client_slug: string;
}

export function prepareDraft(rows: Pending[]) {
  const byEmail = new Map<string, Set<string>>();
  let incomplete = 0;
  for (const row of rows) {
    const name = row.creator_name?.trim();
    const email = row.creator_email?.trim().toLowerCase();
    const link = row.contract_link?.trim();
    const start = row.contract_start;
    if (!name || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        !link || !/^https:\/\/[^\s]+$/i.test(link) || !start) {
      incomplete++;
      continue;
    }
    const contracts = byEmail.get(email) ?? new Set<string>();
    contracts.add([name, email, row.client_slug, start, link].join(" | ").replace(/[\r\n]+/g, " "));
    byEmail.set(email, contracts);
  }
  const lines = Array.from(byEmail.values(), (contracts) => [...contracts].join(" / "));
  const draft = lines.length && !incomplete
    ? { subject: "Creators to add to Gusto", body: lines.join("\n") }
    : null;
  return { count: rows.length, incomplete, draft };
}

export async function handlePending(
  req: Request,
  permissions: string[],
  role: () => Promise<string | null>,
  page: (from: number, to: number) => Promise<Pending[]>,
) {
  const reply = (data: unknown, status = 200) =>
    Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
  if (req.method !== "GET") return reply({ error: "GET only" }, 405);
  try {
    if (!permissions?.includes("read") || !["builder", "employee"].includes(await role() ?? "")) {
      return reply({ error: "Staff read access required" }, 403);
    }
    const rows: Pending[] = [];
    while (true) {
      const batch = await page(rows.length, rows.length + 499);
      if (!batch.length) break;
      rows.push(...batch);
    }
    return reply(prepareDraft(rows));
  } catch (error) {
    console.error("gusto-pending lookup failed", error instanceof Error ? error.name : "database error");
    return reply({ error: "Could not verify the complete creator list" }, 503);
  }
}
