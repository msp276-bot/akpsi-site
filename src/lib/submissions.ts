import { getSupabase, isSupabaseConfigured } from "@/lib/supabase";
import { listMembers } from "@/lib/roles";
import { shrinkImage } from "@/lib/image";

/**
 * Points & service-hours submissions.
 *
 * Two kinds of submission (see db/submissions.sql), tallied separately:
 *  - type "points": links a `point_events` catalog entry. The point value is
 *    decided SERVER-SIDE by the event (the client-sent value is ignored).
 *  - type "service_hours": free-form (org/what + hours). Counted as hours.
 *
 * Dual implementation:
 *  - Supabase mode: rows in `submissions`, proof photos in the `proofs` bucket.
 *    Read/write is enforced by Row-Level Security, NOT this client.
 *  - Mock mode: localStorage, per-browser (a behaviour demo, not shared).
 */

export type SubmissionStatus = "pending" | "approved" | "denied";
export type SubmissionType = "service_hours" | "points";

export interface Submission {
  id: string;
  submitterEmail: string;
  submitterName: string;
  type: SubmissionType;
  /** Linked event (points submissions) or null (service hours). */
  eventId: string | null;
  /** Event title for display (joined in Supabase; carried in mock). */
  eventTitle: string | null;
  /** Service: what/where. Points: optional note. */
  eventDescription: string;
  hours: number | null;
  points: number;
  /** Mock mode only: proof as a data URL. In Supabase mode use getProofUrl(). */
  proof: string | null;
  proofPath: string | null;
  status: SubmissionStatus;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
  /** Reviewer who credited these points directly (null = member submitted). */
  addedBy: string | null;
}

export interface NewSubmission {
  submitterEmail: string;
  submitterName: string;
  type: SubmissionType;
  /** points only: the chosen event. */
  eventId: string | null;
  /** points only: title + value, used for the mock store and optimistic UI. */
  eventTitle: string | null;
  pointsValue: number;
  eventDescription: string;
  /** service only. */
  hours: number | null;
  proofFile: File | null;
}

const MOCK_KEY = "akpsi.ot.submissions";
const PROOF_BUCKET = "proofs";

function newId(): string {
  return `sub_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

// --- Mock store ------------------------------------------------------------

function readMock(): Submission[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(MOCK_KEY);
    return raw ? (JSON.parse(raw) as Submission[]) : [];
  } catch {
    return [];
  }
}

function writeMock(rows: Submission[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(MOCK_KEY, JSON.stringify(rows));
  } catch {
    /* storage may be full (data-url proofs are large) */
  }
}

function byNewest(a: Submission, b: Submission) {
  return b.createdAt.localeCompare(a.createdAt);
}

// --- Supabase row mapping --------------------------------------------------

type Row = {
  id: string;
  submitter_email: string;
  submitter_name: string;
  type: SubmissionType;
  event_id: string | null;
  event_description: string;
  hours: number | null;
  points: number;
  proof_path: string | null;
  status: SubmissionStatus;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
  added_by?: string | null;
  point_events: { title: string } | null;
};

// Select list including the joined event title.
const SELECT = "*, point_events(title)";

// Signed URLs are unique per request, so a fresh one makes the browser download
// the photo again. Reuse each until shortly before it expires.
const PROOF_URL_TTL_S = 60 * 60;
const proofUrls = new Map<string, { url: string; expires: number }>();

/** Displayable URL for one proof photo. Call on demand, never for a whole list. */
export async function getProofUrl(
  s: Pick<Submission, "proof" | "proofPath">
): Promise<string | null> {
  if (s.proof) return s.proof;
  if (!s.proofPath) return null;
  const hit = proofUrls.get(s.proofPath);
  if (hit && hit.expires > Date.now()) return hit.url;
  const supabase = getSupabase();
  if (!supabase) return null;
  const { data, error } = await supabase.storage
    .from(PROOF_BUCKET)
    .createSignedUrl(s.proofPath, PROOF_URL_TTL_S);
  if (error || !data) return null;
  proofUrls.set(s.proofPath, {
    url: data.signedUrl,
    expires: Date.now() + (PROOF_URL_TTL_S - 300) * 1000,
  });
  return data.signedUrl;
}

function mapRow(row: Row): Submission {
  return {
    id: row.id,
    submitterEmail: row.submitter_email,
    submitterName: row.submitter_name,
    type: row.type,
    eventId: row.event_id,
    eventTitle: row.point_events?.title ?? null,
    eventDescription: row.event_description,
    hours: row.hours,
    points: Number(row.points),
    proof: null, // loaded on demand, see getProofUrl
    proofPath: row.proof_path,
    status: row.status,
    reviewedBy: row.reviewed_by,
    reviewedAt: row.reviewed_at,
    createdAt: row.created_at,
    addedBy: row.added_by ?? null,
  };
}

// --- Public API ------------------------------------------------------------

export async function createSubmission(input: NewSubmission): Promise<Submission> {
  const email = normalizeEmail(input.submitterEmail);
  const isPoints = input.type === "points";

  if (!isSupabaseConfigured) {
    const proof = input.proofFile ? await fileToDataUrl(input.proofFile) : null;
    const record: Submission = {
      id: newId(),
      submitterEmail: email,
      submitterName: input.submitterName,
      type: input.type,
      eventId: isPoints ? input.eventId : null,
      eventTitle: isPoints ? input.eventTitle : null,
      eventDescription: input.eventDescription.trim(),
      hours: isPoints ? null : input.hours,
      points: isPoints ? input.pointsValue : 0,
      proof,
      proofPath: null,
      status: "pending",
      reviewedBy: null,
      reviewedAt: null,
      createdAt: new Date().toISOString(),
      addedBy: null,
    };
    writeMock([record, ...readMock()]);
    return record;
  }

  const supabase = getSupabase();
  if (!supabase) throw new Error("Backend unavailable.");

  let proofPath: string | null = null;
  if (input.proofFile) {
    const photo = await shrinkImage(input.proofFile, 1600);
    const ext = photo.name.split(".").pop() || "jpg";
    proofPath = `${email}/${newId()}.${ext}`;
    const { error: upErr } = await supabase.storage
      .from(PROOF_BUCKET)
      .upload(proofPath, photo, { upsert: false, cacheControl: "31536000" });
    if (upErr) throw upErr;
  }

  // points/status are computed by the server-side trigger; we don't send them.
  const { data, error } = await supabase
    .from("submissions")
    .insert({
      submitter_email: email,
      submitter_name: input.submitterName,
      type: input.type,
      event_id: isPoints ? input.eventId : null,
      event_description: input.eventDescription.trim(),
      hours: isPoints ? null : input.hours,
      proof_path: proofPath,
    })
    .select(SELECT)
    .single();
  if (error) throw error;
  return mapRow(data as Row);
}

export async function listMySubmissions(email: string): Promise<Submission[]> {
  const address = normalizeEmail(email);
  if (!isSupabaseConfigured) {
    return readMock()
      .filter((s) => s.submitterEmail === address)
      .sort(byNewest);
  }
  const supabase = getSupabase();
  if (!supabase) return [];
  const { data, error } = await supabase
    .from("submissions")
    .select(SELECT)
    .eq("submitter_email", address)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []).map((r) => mapRow(r as Row));
}

/** Reviewer view: every submission. RLS restricts this to managers/VP-Ops. */
export async function listAllSubmissions(): Promise<Submission[]> {
  if (!isSupabaseConfigured) {
    return readMock().sort(byNewest);
  }
  const supabase = getSupabase();
  if (!supabase) return [];
  const { data, error } = await supabase
    .from("submissions")
    .select(SELECT)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []).map((r) => mapRow(r as Row));
}

export async function reviewSubmission(
  id: string,
  status: Exclude<SubmissionStatus, "pending">,
  reviewerEmail: string
): Promise<void> {
  const reviewer = normalizeEmail(reviewerEmail);
  if (!isSupabaseConfigured) {
    const rows = readMock();
    const row = rows.find((s) => s.id === id);
    if (row) {
      row.status = status;
      row.reviewedBy = reviewer;
      row.reviewedAt = new Date().toISOString();
      writeMock(rows);
    }
    return;
  }
  const supabase = getSupabase();
  if (!supabase) throw new Error("Backend unavailable.");
  // reviewer/time are stamped by the server-side trigger.
  const { error } = await supabase.from("submissions").update({ status }).eq("id", id);
  if (error) throw error;
}

export interface AwardPointsInput {
  /** Members to credit (login emails). */
  emails: { email: string; name: string }[];
  /** A catalog event (its point value is used), or null for a custom amount. */
  eventId: string | null;
  eventTitle: string | null;
  /** Used only when eventId is null. */
  points: number;
  note: string;
}

/**
 * E-board credits points to members directly - no submission or proof from the
 * member. Stored as already-approved points submissions. In Supabase mode the
 * `award_points` RPC (db/manual-points.sql) checks the caller is a reviewer,
 * reads the event's point value server-side, and skips anyone who already has a
 * pending/approved submission for that event. Returns how many were credited.
 */
export async function awardPoints(
  input: AwardPointsInput,
  reviewerEmail: string
): Promise<number> {
  const reviewer = normalizeEmail(reviewerEmail);
  if (!input.eventId && !(input.points > 0)) {
    throw new Error("Enter a positive number of points.");
  }
  if (!input.eventId && !input.note.trim()) {
    throw new Error("Add a short note saying what the points are for.");
  }

  if (!isSupabaseConfigured) {
    const rows = readMock();
    const now = new Date().toISOString();
    let n = 0;
    for (const m of input.emails) {
      const email = normalizeEmail(m.email);
      if (
        input.eventId &&
        rows.some(
          (s) =>
            s.submitterEmail === email &&
            s.eventId === input.eventId &&
            s.status !== "denied"
        )
      ) {
        continue;
      }
      rows.unshift({
        id: newId(),
        submitterEmail: email,
        submitterName: m.name,
        type: "points",
        eventId: input.eventId,
        eventTitle: input.eventTitle,
        eventDescription: input.note.trim(),
        hours: null,
        points: input.points,
        proof: null,
        proofPath: null,
        status: "approved",
        reviewedBy: reviewer,
        reviewedAt: now,
        createdAt: now,
        addedBy: reviewer,
      });
      n += 1;
    }
    writeMock(rows);
    return n;
  }

  const supabase = getSupabase();
  if (!supabase) throw new Error("Backend unavailable.");
  const { data, error } = await supabase.rpc("award_points", {
    p_emails: input.emails.map((m) => normalizeEmail(m.email)),
    p_event_id: input.eventId,
    p_points: input.eventId ? null : input.points,
    p_note: input.note.trim() || null,
  });
  if (error) throw error;
  return Number(data ?? 0);
}

/** Undo a decision: send an approved/denied submission back to Pending. */
export async function reopenSubmission(id: string): Promise<void> {
  if (!isSupabaseConfigured) {
    const rows = readMock();
    const row = rows.find((s) => s.id === id);
    if (row) {
      row.status = "pending";
      row.reviewedBy = null;
      row.reviewedAt = null;
      writeMock(rows);
    }
    return;
  }
  const supabase = getSupabase();
  if (!supabase) throw new Error("Backend unavailable.");
  // Setting status back to 'pending' makes the trigger clear the review stamp.
  const { error } = await supabase
    .from("submissions")
    .update({ status: "pending" })
    .eq("id", id);
  if (error) throw error;
}

/** Approved POINTS (points-type submissions only). */
export function approvedPoints(submissions: Submission[]): number {
  return submissions
    .filter((s) => s.status === "approved" && s.type === "points")
    .reduce((sum, s) => sum + s.points, 0);
}

/** Approved SERVICE HOURS (service-type submissions only). */
export function approvedServiceHours(submissions: Submission[]): number {
  return submissions
    .filter((s) => s.status === "approved" && s.type === "service_hours")
    .reduce((sum, s) => sum + (s.hours ?? 0), 0);
}

export function pendingCount(submissions: Submission[]): number {
  return submissions.filter((s) => s.status === "pending").length;
}

/** One member's totals for the chapter-wide leaderboard (no raw submissions). */
export interface StandingRow {
  email: string;
  fullName: string;
  role: string;
  points: number;
  hours: number;
}

/**
 * Chapter-wide leaderboard totals, readable by ANY signed-in member. In Supabase
 * mode this calls the `chapter_standings()` SECURITY DEFINER function (see
 * db/chapter-standings.sql), which returns only per-member approved totals - not
 * the raw submissions (proof photos / notes stay reviewer-only via RLS). In mock
 * mode it aggregates the local store so the preview still works.
 */
export async function listChapterStandings(): Promise<StandingRow[]> {
  const sortRows = (rows: StandingRow[]) =>
    rows.sort(
      (a, b) =>
        b.points - a.points ||
        b.hours - a.hours ||
        (a.fullName || a.email).localeCompare(b.fullName || b.email)
    );

  if (!isSupabaseConfigured) {
    const members = await listMembers();
    const subs = readMock();
    const byEmail = new Map<string, Submission[]>();
    for (const s of subs) {
      const arr = byEmail.get(s.submitterEmail) ?? [];
      arr.push(s);
      byEmail.set(s.submitterEmail, arr);
    }
    return sortRows(
      members.map((m) => {
        const mine = byEmail.get(m.email) ?? [];
        return {
          email: m.email,
          fullName: m.fullName,
          role: m.role,
          points: approvedPoints(mine),
          hours: approvedServiceHours(mine),
        };
      })
    );
  }

  const supabase = getSupabase();
  if (!supabase) return [];
  const { data, error } = await supabase.rpc("chapter_standings");
  if (error) throw error;
  type RpcRow = {
    email: string;
    full_name: string | null;
    role: string;
    points: number | string;
    hours: number | string;
  };
  return sortRows(
    ((data ?? []) as RpcRow[]).map((r) => ({
      email: r.email,
      fullName: r.full_name ?? "",
      role: r.role,
      points: Number(r.points),
      hours: Number(r.hours),
    }))
  );
}
