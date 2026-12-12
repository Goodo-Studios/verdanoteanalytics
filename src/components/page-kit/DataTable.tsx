import { useMemo, useState } from "react";
import type { KeyboardEvent, MouseEvent, ReactNode } from "react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SortableTableHead, type SortConfig } from "@/components/SortableTableHead";
import { cn } from "@/lib/utils";

export interface DataColumn<T> {
  key: string;
  /** Column title. Pass an empty string and `srOnlyHeader` for an actions column. */
  header: string;
  cell: (row: T) => ReactNode;
  /** Makes the column sortable. Return the value to compare, `null` sorts last. */
  sortValue?: (row: T) => string | number | null | undefined;
  /** Shows a sort header for a table sorted by its page (controlled `sort`), without a sortValue. */
  sortable?: boolean;
  align?: "left" | "right";
  className?: string;
  /** Hide the title visually but keep it for screen readers. */
  srOnlyHeader?: boolean;
}

interface DataTableProps<T> {
  columns: DataColumn<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  /** The accessible name of the table. */
  label: string;
  onRowClick?: (row: T) => void;
  rowTestId?: (row: T) => string;
  rowClassName?: (row: T) => string | undefined;
  /** Shown in one full-width row when there are no rows. */
  empty?: ReactNode;
  stickyHeader?: boolean;
  /** Start sorted by this column. */
  defaultSort?: SortConfig;
  /**
   * Controlled sort: the page sorts the rows itself (for example the whole list
   * before paging) and the table only draws the headers and reports clicks.
   */
  sort?: SortConfig;
  onSort?: (key: string) => void;
  /** Minimum width before the table scrolls sideways, as a Tailwind class. */
  minWidthClass?: string;
  className?: string;
}

/**
 * Table styling shared with tables that cannot use DataTable (editable grids, virtual lists):
 * sticky header row, 1px row lines and the small uppercase header type.
 */
export const KIT_STICKY_HEADER = "[&_th]:sticky [&_th]:top-0 [&_th]:z-10 [&_th]:bg-muted";
export const KIT_ROW_LINES = "[&_tr]:border-b [&_tr]:border-border-light";
export const KIT_HEAD_CELL = "font-label text-[11px] font-semibold uppercase tracking-[0.04em] text-slate";
/** Right-aligned tabular numbers for number cells. */
export const KIT_NUM_CELL = "text-right tabular-nums";

const INTERACTIVE = "a,button,input,select,textarea,label,[role=button],[role=checkbox]";

function compare(a: string | number | null | undefined, b: string | number | null | undefined): number {
  const aNone = a === null || a === undefined || a === "";
  const bNone = b === null || b === undefined || b === "";
  if (aNone && bNone) return 0;
  if (aNone) return 1;
  if (bNone) return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), "en", { numeric: true, sensitivity: "base" });
}

/**
 * The one table for staff pages. It wraps `ui/table`, scrolls sideways on small screens
 * instead of squashing, can sort, can make rows clickable, and shows an empty row.
 */
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  label,
  onRowClick,
  rowTestId,
  rowClassName,
  empty = "Nothing to show yet.",
  stickyHeader = false,
  defaultSort,
  sort: controlledSort,
  onSort,
  minWidthClass = "min-w-[40rem]",
  className,
}: DataTableProps<T>) {
  const [ownSort, setSort] = useState<SortConfig>(defaultSort ?? { key: "", direction: null });
  const controlled = controlledSort !== undefined;
  const sort = controlledSort ?? ownSort;

  const shown = useMemo(() => {
    if (controlled) return rows;
    const col = columns.find((c) => c.key === sort.key);
    if (!col?.sortValue || !sort.direction) return rows;
    const get = col.sortValue;
    const dir = sort.direction === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => {
      const ca = get(a);
      const cb = get(b);
      // Empty values stay last in both directions.
      const aNone = ca === null || ca === undefined || ca === "";
      const bNone = cb === null || cb === undefined || cb === "";
      if (aNone || bNone) return compare(ca, cb);
      return dir * compare(ca, cb);
    });
  }, [rows, columns, sort, controlled]);

  const toggle = (key: string) =>
    onSort ? onSort(key) : setSort((s) => (s.key !== key ? { key, direction: "asc" } : s.direction === "asc" ? { key, direction: "desc" } : { key: "", direction: null }));

  const clickable = (row: T) =>
    onRowClick
      ? {
          tabIndex: 0,
          className: "cursor-pointer",
          onClick: (e: MouseEvent) => {
            if ((e.target as HTMLElement).closest(INTERACTIVE)) return;
            onRowClick(row);
          },
          onKeyDown: (e: KeyboardEvent) => {
            if (e.key === "Enter" && e.target === e.currentTarget) onRowClick(row);
          },
        }
      : {};

  return (
    <div data-testid="data-table" className={cn(stickyHeader && "[&>div]:max-h-[70vh]", className)}>
      <Table aria-label={label} className={cn(KIT_ROW_LINES, minWidthClass)}>
        <TableHeader className={cn(stickyHeader && KIT_STICKY_HEADER)}>
          <TableRow>
            {columns.map((c) =>
              c.sortValue || c.sortable ? (
                <SortableTableHead
                  key={c.key}
                  label={c.header}
                  sortKey={c.key}
                  currentSort={sort}
                  onSort={toggle}
                  className={c.align === "right" ? "text-right" : undefined}
                />
              ) : (
                <TableHead
                  key={c.key}
                  className={cn("font-label text-[11px] font-semibold uppercase tracking-[0.04em] text-slate", c.align === "right" && "text-right")}
                >
                  {c.srOnlyHeader ? <span className="sr-only">{c.header}</span> : c.header}
                </TableHead>
              ),
            )}
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.length === 0 ? (
            <TableRow>
              <TableCell colSpan={columns.length} className="py-8 text-center text-sm text-muted-foreground">
                {empty}
              </TableCell>
            </TableRow>
          ) : (
            shown.map((row) => {
              const extra = clickable(row);
              return (
                <TableRow
                  key={rowKey(row)}
                  data-testid={rowTestId?.(row)}
                  {...extra}
                  className={cn(extra.className, rowClassName?.(row))}
                >
                  {columns.map((c) => (
                    <TableCell key={c.key} className={cn("align-top text-sm", c.align === "right" && KIT_NUM_CELL, c.className)}>
                      {c.cell(row)}
                    </TableCell>
                  ))}
                </TableRow>
              );
            })
          )}
        </TableBody>
      </Table>
    </div>
  );
}
