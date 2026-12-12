// The ClickUp information of a task, shown and edited in the task modal (TaskSidePanel).
//   Brief          the ClickUp description (markdown), or the app's own brief for a task made here.
//                  Shown formatted (tables, headings, lists) with empty template parts left out;
//                  "Edit" opens the markdown text.
//   Details        due date, start date, priority, strategist, producer, editor, plus what ClickUp
//                  only reports: its assignees, tags, creator, creation date, time estimate, list.
//   ClickUp fields every custom field of the task (os_tasks.clickup_fields), grouped (ad names and
//                  links, production, dates, people). Empty fields sit behind "Show N empty fields".
// Every value reads as text first ("Sep 18, 2026", names instead of emails, links as links).
// Clicking a value or its pencil opens the input with Save and Cancel; a save says "Saved" or
// shows the error. A read-only task (an ended client) shows the same values with no inputs.
// Edits of a ClickUp task are queued for write-back by the database; that is off until it is
// switched on, so they are saved in the app only (docs/staging.md, OS-017).
import { Fragment, useEffect, useState } from "react";
import { Check, ChevronDown, ChevronRight, Copy, ExternalLink, Pencil } from "lucide-react";
import { fmtDateTime } from "@/components/page-kit";
import type { TaskDetail } from "@/hooks/useMyWork";
import { useSetTaskField, useStaffPeople, useUpdateTask } from "@/hooks/useTaskEdit";
import { parseBrief, parseInline, type BriefBlock } from "@/lib/briefMarkdown";
import {
  briefOf,
  briefUpdate,
  FIELD_GROUPS,
  fieldGroup,
  formatEstimate,
  isEditableField,
  isEmptyField,
  isWebLink,
  knownPeople,
  linkHost,
  peopleText,
  PRIORITY_CHOICES,
  personText,
  readableDate,
  toFieldEntries,
  type FieldEntry,
} from "@/lib/taskFields";

type Input = "text" | "textarea" | "number" | "date" | "select" | "checkbox" | "url" | "email";

interface EditorProps {
  label: string;
  testId: string;
  value: string;
  input: Input;
  options?: Array<{ value: string; label: string }>;
  /** No inputs: the value is shown as text. */
  readOnly: boolean;
  onSave: (value: string) => Promise<void>;
  /** A long text, such as the brief: full width, tall, and the box can be dragged taller. */
  tall?: boolean;
  /** What the field shows when it is not being edited. Defaults to the value, formatted for its type. */
  display?: React.ReactNode;
  /** Adds a Copy button next to the value (ad names). */
  copyable?: boolean;
}

const fieldClass = "w-full rounded-md border border-border bg-card px-2 py-1 text-sm";
const rowClass = "grid gap-1 sm:grid-cols-[10rem_1fr] sm:items-start";
const notSet = <span className="text-muted-foreground">Not set</span>;
const looksLikeId = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(v);

/** The value of a field as people read it: a date as "Sep 18, 2026", a choice by its label. */
function shownValue(value: string, input: Input, options?: Array<{ value: string; label: string }>): React.ReactNode {
  if (input === "checkbox") return value === "true" ? "Yes" : "No";
  if (!value) return notSet;
  if (input === "date") return readableDate(value);
  if (input === "select") return options?.find((o) => o.value === value)?.label ?? (looksLikeId(value) ? "Former team member" : value);
  return value;
}

function LinkValue({ href }: { href: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" title={href} className="inline-flex min-w-0 max-w-full items-center gap-1 text-sm underline">
      <span className="truncate">{linkHost(href)}</span>
      <ExternalLink className="h-3 w-3 shrink-0" aria-hidden />
    </a>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-secondary"
      aria-label={`Copy ${label.toLowerCase()}`}
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      {copied ? <Check className="h-3 w-3" aria-hidden /> : <Copy className="h-3 w-3" aria-hidden />}
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

/**
 * One value, shown as text first. Clicking it (or its pencil) turns it into an input with Save and
 * Cancel; a successful save goes back to the text and says "Saved". A read-only task shows text only.
 */
function FieldEditor({ label, testId, value, input, options, readOnly, onSave, tall, display, copyable }: EditorProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  // The value last saved or loaded: the Save button shows only while the draft differs from it.
  const [base, setBase] = useState(value);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    setDraft(value);
    setBase(value);
  }, [value]);

  const link = !tall && isWebLink(base) ? base : null;
  const shown = display ?? (link ? <LinkValue href={link} /> : shownValue(base, input, options));
  const copy = copyable && base ? <CopyButton text={base} label={label} /> : null;

  if (readOnly) {
    if (tall) return <div data-testid={testId}>{shown}</div>;
    return (
      <div className={rowClass} data-testid={testId}>
        <span className="text-sm text-muted-foreground">{label}</span>
        <div className="flex min-w-0 items-start gap-2">
          <span className="min-w-0 whitespace-pre-wrap break-words text-sm">{shown}</span>
          {copy}
        </div>
      </div>
    );
  }

  if (!editing) {
    const start = () => {
      setDraft(base);
      setError(null);
      setSaved(false);
      setEditing(true);
    };
    const savedNote = saved ? <span className="shrink-0 pt-0.5 text-xs text-muted-foreground" role="status">Saved</span> : null;
    if (tall) {
      return (
        <div className="space-y-2" data-testid={testId}>
          <div className="flex items-center justify-end gap-2">
            {savedNote}
            <button
              type="button"
              className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-0.5 text-xs hover:bg-secondary"
              onClick={start}
              aria-label={`Edit ${label.toLowerCase()}`}
            >
              <Pencil className="h-3 w-3" aria-hidden />
              Edit
            </button>
          </div>
          {shown}
        </div>
      );
    }
    return (
      <div className={rowClass} data-testid={testId}>
        <span className="pt-0.5 text-sm text-muted-foreground">{label}</span>
        <div className="flex min-w-0 items-start gap-1">
          {link || copy ? (
            <span className="min-w-0 break-words pt-0.5 text-sm">{shown}</span>
          ) : (
            <button
              type="button"
              tabIndex={-1}
              onClick={start}
              className="-mx-1 min-w-0 whitespace-pre-wrap break-words rounded-md px-1 py-0.5 text-left text-sm hover:bg-secondary"
            >
              {shown}
            </button>
          )}
          {copy}
          <button
            type="button"
            className="shrink-0 rounded-md p-1 text-muted-foreground opacity-50 hover:bg-secondary hover:opacity-100 focus:opacity-100"
            aria-label={`Edit ${label.toLowerCase()}`}
            onClick={start}
          >
            <Pencil className="h-3.5 w-3.5" aria-hidden />
          </button>
          {savedNote}
        </div>
      </div>
    );
  }

  const dirty = draft !== base;
  const inputId = `${testId}-input`;
  const save = async () => {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await onSave(draft);
      setBase(draft);
      setSaved(true);
      setEditing(false);
    } catch (e) {
      setError(`Could not save ${label.toLowerCase()}: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  const change = (next: string) => {
    setDraft(next);
    setSaved(false);
    setError(null);
  };

  return (
    <div className={tall ? "grid gap-1" : rowClass} data-testid={testId}>
      <label htmlFor={inputId} className={tall ? "sr-only" : "pt-1 text-sm text-muted-foreground"}>{label}</label>
      <div className="space-y-1">
        <div className={tall ? "space-y-2" : "flex items-start gap-2"}>
          {input === "textarea" ? (
            <textarea
              autoFocus
              id={inputId}
              className={`${fieldClass} ${tall ? "min-h-[24rem] resize-y font-mono text-xs leading-relaxed" : "min-h-[5rem]"}`}
              value={draft}
              onChange={(e) => change(e.target.value)}
              disabled={busy}
            />
          ) : input === "select" ? (
            <select autoFocus id={inputId} className={fieldClass} value={draft} onChange={(e) => change(e.target.value)} disabled={busy}>
              <option value="">None</option>
              {draft && !options?.some((o) => o.value === draft) ? <option value={draft}>{looksLikeId(draft) ? "Former team member" : draft}</option> : null}
              {(options ?? []).map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          ) : input === "checkbox" ? (
            <input autoFocus id={inputId} type="checkbox" className="mt-1.5 h-4 w-4" checked={draft === "true"} onChange={(e) => change(e.target.checked ? "true" : "false")} disabled={busy} />
          ) : (
            <input autoFocus id={inputId} type={input} step={input === "number" ? "any" : undefined} className={fieldClass} value={draft} onChange={(e) => change(e.target.value)} disabled={busy} />
          )}
          <div className="flex shrink-0 items-center justify-end gap-1">
            {dirty || busy ? (
              <button
                type="button"
                className="rounded-md bg-primary px-3 py-1 text-sm text-primary-foreground disabled:opacity-50"
                onClick={() => void save()}
                disabled={busy}
              >
                {busy ? "Saving…" : "Save"}
              </button>
            ) : null}
            <button
              type="button"
              className="rounded-md px-2 py-1 text-sm text-muted-foreground hover:bg-secondary disabled:opacity-50"
              onClick={() => {
                setDraft(base);
                setError(null);
                setEditing(false);
              }}
              disabled={busy}
            >
              Cancel
            </button>
          </div>
        </div>
        {error ? <p className="text-sm text-[var(--gos-late)]" role="alert">{error}</p> : null}
      </div>
    </div>
  );
}

function Plain({ label, testId, children }: { label: string; testId: string; children: React.ReactNode }) {
  return (
    <div className={rowClass} data-testid={testId}>
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className="break-words text-sm">{children}</span>
    </div>
  );
}

const inputFor = (f: FieldEntry): Input => {
  switch (f.type) {
    case "text":
      return "textarea";
    case "number":
    case "currency":
      return "number";
    case "date":
      return "date";
    case "drop_down":
      return "select";
    case "checkbox":
      return "checkbox";
    case "url":
      return "url";
    case "email":
      return "email";
    default:
      return "text";
  }
};

/** One line of brief text with bold, italic, code and links; line breaks kept. */
function Inline({ text }: { text: string }) {
  return (
    <>
      {parseInline(text).map((p, i) => {
        switch (p.kind) {
          case "bold":
            return <strong key={i} className="font-semibold">{p.text}</strong>;
          case "italic":
            return <em key={i}>{p.text}</em>;
          case "code":
            return <code key={i} className="rounded bg-secondary px-1 text-[0.85em]">{p.text}</code>;
          case "link":
            return (
              <a key={i} href={p.href} target="_blank" rel="noopener noreferrer" className="break-all underline">
                {p.text}
              </a>
            );
          default:
            return <Fragment key={i}>{p.text}</Fragment>;
        }
      })}
    </>
  );
}

function BriefBlockView({ block }: { block: BriefBlock }) {
  switch (block.kind) {
    case "heading":
      return (
        <h4 className={block.level <= 2 ? "pt-1 text-base font-semibold" : "pt-1 text-sm font-semibold"}>
          <Inline text={block.text} />
        </h4>
      );
    case "paragraph":
      return (
        <p className="whitespace-pre-wrap break-words">
          <Inline text={block.text} />
        </p>
      );
    case "list": {
      const List = block.ordered ? "ol" : "ul";
      return (
        <List className={`${block.ordered ? "list-decimal" : "list-disc"} space-y-1 pl-5`}>
          {block.items.map((item, i) => (
            <li key={i} className="whitespace-pre-wrap break-words">
              <Inline text={item} />
            </li>
          ))}
        </List>
      );
    }
    case "rule":
      return <hr className="border-border/60" />;
    case "table": {
      // The first column of a script table is a short beat label (Hook, Body, CTA).
      const labelled = block.header.length > 1 && block.rows.every((r) => r[0].length <= 24);
      return (
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full border-collapse text-left text-sm">
            {block.header.some(Boolean) ? (
              <thead className="bg-secondary/60">
                <tr>
                  {block.header.map((c, i) => (
                    <th key={i} className="border-b border-border px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      <Inline text={c} />
                    </th>
                  ))}
                </tr>
              </thead>
            ) : null}
            <tbody>
              {block.rows.map((r, ri) => (
                <tr key={ri} className="border-b border-border/60 align-top last:border-b-0">
                  {r.map((c, ci) => (
                    <td
                      key={ci}
                      className={
                        labelled && ci === 0
                          ? "w-24 whitespace-nowrap px-3 py-2 text-xs font-semibold text-muted-foreground"
                          : "min-w-[10rem] whitespace-pre-wrap break-words px-3 py-2 leading-relaxed"
                      }
                    >
                      <Inline text={c} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
  }
}

/** The brief laid out: headings, paragraphs, lists and the script and copy tables. */
export function BriefView({ text, fullHeight = false }: { text: string; fullHeight?: boolean }) {
  const blocks = parseBrief(text);
  if (blocks.length === 0) return <p className="text-sm text-muted-foreground">No brief yet.</p>;
  return (
    <div className={fullHeight ? "space-y-3 text-sm leading-relaxed" : "max-h-[36rem] space-y-3 overflow-y-auto text-sm leading-relaxed"} data-testid="task-panel-brief-view">
      {blocks.map((b, i) => (
        <BriefBlockView key={i} block={b} />
      ))}
    </div>
  );
}

/** The brief: ClickUp's description for a ClickUp task, the app's brief otherwise. */
export function BriefEditor({ taskId, detail, readOnly }: { taskId: string; detail: TaskDetail | null; readOnly: boolean }) {
  const update = useUpdateTask();
  const clickup = !!detail?.clickup_task_id;
  const text = briefOf(detail);
  return (
    <FieldEditor
      label="Brief"
      testId="task-panel-brief-editor"
      value={text}
      input="textarea"
      tall
      readOnly={readOnly}
      display={<BriefView text={text} />}
      onSave={(v) => update.mutateAsync({ id: taskId, values: briefUpdate(clickup, v) })}
    />
  );
}

/** Due date, start date, priority and the three roles, then the facts only ClickUp reports. */
export function TaskDetails({ taskId, detail, readOnly, fallbackDue }: { taskId: string; detail: TaskDetail | null; readOnly: boolean; fallbackDue: string | null }) {
  const update = useUpdateTask();
  // Always load the team: a read-only task still shows its strategist, producer and editor by name.
  const staff = useStaffPeople(true);
  if (!detail) return null;
  const people = (staff.data ?? []).map((p) => ({ value: p.user_id, label: p.name }));
  const nameOf = (id: string | null | undefined) => people.find((p) => p.value === id)?.label ?? (id ? "Unknown person" : "");
  const save = (column: string) => (v: string) => update.mutateAsync({ id: taskId, values: { [column]: v || null } });
  const due = (detail.due_date ?? fallbackDue ?? "").slice(0, 10);
  const estimate = formatEstimate(detail.time_estimate_ms);
  const assignees = (detail.assignees ?? []).map(personText).filter(Boolean).join(", ");
  const tags = (detail.clickup_tags ?? []).join(", ");

  const role = (label: string, column: "strategist_id" | "producer_id" | "editor_id", testId: string) => {
    const id = detail[column] ?? "";
    return readOnly ? (
      <Plain label={label} testId={testId}>{nameOf(id) || <span className="text-muted-foreground">Nobody</span>}</Plain>
    ) : (
      <FieldEditor label={label} testId={testId} value={id} input="select" options={people} readOnly={false} onSave={save(column)} />
    );
  };

  return (
    <div className="space-y-1.5">
      <FieldEditor label="Due date" testId="task-field-due" value={due} input="date" readOnly={readOnly} onSave={save("due_date")} />
      <FieldEditor label="Start date" testId="task-field-start" value={(detail.start_date ?? "").slice(0, 10)} input="date" readOnly={readOnly} onSave={save("start_date")} />
      <FieldEditor label="Priority" testId="task-field-priority" value={detail.priority ?? ""} input="select" options={PRIORITY_CHOICES.map((p) => ({ ...p }))} readOnly={readOnly} onSave={save("priority")} />
      {role("Strategist", "strategist_id", "task-field-strategist")}
      {role("Producer", "producer_id", "task-field-producer")}
      {role("Editor", "editor_id", "task-field-editor")}
      {assignees ? <Plain label="ClickUp assignees" testId="task-field-assignees">{assignees}</Plain> : null}
      {tags ? <Plain label="Tags" testId="task-field-tags">{tags}</Plain> : null}
      {detail.clickup_list_name ? <Plain label="ClickUp list" testId="task-field-list">{detail.clickup_list_name}</Plain> : null}
      {detail.raw_status ? <Plain label="ClickUp status" testId="task-field-raw-status">{detail.raw_status}</Plain> : null}
      {personText(detail.clickup_creator) ? <Plain label="Created by" testId="task-field-creator">{personText(detail.clickup_creator)}</Plain> : null}
      {detail.clickup_created_at ? <Plain label="Created" testId="task-field-created">{fmtDateTime(detail.clickup_created_at)}</Plain> : null}
      {estimate ? <Plain label="Time estimate" testId="task-field-estimate">{estimate}</Plain> : null}
    </div>
  );
}

/** Every ClickUp custom field, grouped; empty ones folded away under "Show N empty fields". */
export function CustomFields({
  taskId,
  detail,
  readOnly,
  commentAuthors = [],
}: {
  taskId: string;
  detail: TaskDetail | null;
  readOnly: boolean;
  /** The authors of the task's comments: ClickUp names for people with no Verdanote login. */
  commentAuthors?: Array<{ name?: string | null; username?: string | null; email?: string | null } | null>;
}) {
  const setField = useSetTaskField();
  const staff = useStaffPeople(true);
  const [showEmpty, setShowEmpty] = useState(false);
  const fields = toFieldEntries(detail?.clickup_fields);
  if (fields.length === 0) {
    return <p className="text-sm text-muted-foreground">No ClickUp fields stored for this task yet. They arrive with the next ClickUp sync.</p>;
  }
  const team = knownPeople(staff.data ?? [], [...(detail?.assignees ?? []), detail?.clickup_creator, ...commentAuthors]);

  const fieldRow = (f: FieldEntry) => {
    const testId = `task-cf-${f.id}`;
    if (!isEditableField(f.type)) {
      const text = f.display ? (f.type === "users" ? peopleText(f.display, team) : f.display) : "";
      return (
        <Plain key={f.id} label={f.name} testId={testId}>
          {text ? (isWebLink(text) ? <LinkValue href={text} /> : text) : notSet}
        </Plain>
      );
    }
    return (
      <FieldEditor
        key={f.id}
        label={f.name}
        testId={testId}
        value={f.display ?? (f.type === "checkbox" ? "false" : "")}
        input={inputFor(f)}
        options={(f.options ?? []).map((o) => ({ value: o.name, label: o.name }))}
        readOnly={readOnly}
        copyable={/\bad name\b/i.test(f.name)}
        onSave={(v) => setField.mutateAsync({ id: taskId, fieldId: f.id, value: v })}
      />
    );
  };

  const filled = fields.filter((f) => !isEmptyField(f));
  const empty = fields.filter(isEmptyField);
  return (
    <div className="space-y-4">
      {filled.length === 0 ? <p className="text-sm text-muted-foreground">No ClickUp field has a value yet.</p> : null}
      {FIELD_GROUPS.map((g) => {
        const inGroup = filled.filter((f) => fieldGroup(f) === g);
        if (inGroup.length === 0) return null;
        return (
          <div key={g} className="space-y-1.5" data-testid={`task-cf-group-${g.toLowerCase().replace(/\W+/g, "-")}`}>
            <h4 className="text-xs font-medium text-muted-foreground/80">{g}</h4>
            {inGroup.map(fieldRow)}
          </div>
        );
      })}
      {empty.length > 0 ? (
        <div className="space-y-1.5">
          <button
            type="button"
            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            aria-expanded={showEmpty}
            onClick={() => setShowEmpty((s) => !s)}
          >
            {showEmpty ? <ChevronDown className="h-3 w-3" aria-hidden /> : <ChevronRight className="h-3 w-3" aria-hidden />}
            {showEmpty ? "Hide" : "Show"} {empty.length} empty {empty.length === 1 ? "field" : "fields"}
          </button>
          {showEmpty ? empty.map(fieldRow) : null}
        </div>
      ) : null}
    </div>
  );
}
