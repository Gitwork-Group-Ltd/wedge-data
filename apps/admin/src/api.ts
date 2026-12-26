import { useCallback, useEffect, useState, useRef } from "react";
import type { ClaimValue, Issue, LengthUnit, PublishedValue, Role, RootType, Snapshot, SourceKind, SourceReviewState } from "@hub/schema";

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: any) {
    super(message);
  }
}

export async function api<T = any>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/admin/api${path}`, {
      method: init?.method ?? (init?.body ? "POST" : "GET"),
      headers: init?.body ? { "content-type": "application/json" } : undefined,
      body: init?.body ? JSON.stringify(init.body) : undefined,
      redirect: "manual", // Access answers an expired session with a redirect to sign-in
    });
  } catch {
    throw new ApiError(0, "network", "Can't reach the hub. Check your connection and try again.");
  }
  if (res.type === "opaqueredirect") throw new ApiError(401, "unauthorised", "Your session has ended");
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, json?.error?.code ?? "error", json?.error?.message ?? "Something went wrong", json?.error?.details);
  return json as T;
}

export interface Load<T> {
  data: T | null;
  error: ApiError | null;
  loading: boolean;
  reload: () => Promise<void>;
}

/** Keeps a page that stays open up to date: every 30 seconds while it's in view, and at once when you come back to it. */
export function useFresh(...loads: { reload: () => unknown }[]) {
  const ref = useRef(loads);
  ref.current = loads;
  useEffect(() => {
    const go = () => { if (document.visibilityState === "visible") for (const l of ref.current) void l.reload(); };
    const t = setInterval(go, 30_000);
    document.addEventListener("visibilitychange", go);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", go); };
  }, []);
}

/** Loads a path, and again when it changes. An empty path loads nothing. */
export function useLoad<T>(path: string): Load<T> {
  const [state, set] = useState<{ path: string; data: T | null; error: ApiError | null; loading: boolean }>({ path, data: null, error: null, loading: true });
  const reload = useCallback(async () => {
    try {
      const data = await api<T>(path);
      set({ path, data, error: null, loading: false });
    } catch (e) {
      set((s) => ({ path, data: s.path === path ? s.data : null, error: e as ApiError, loading: false }));
    }
  }, [path]);
  useEffect(() => {
    let live = true;
    set({ path, data: null, error: null, loading: path !== "" });
    if (!path) return;
    api<T>(path).then(
      (data) => live && set({ path, data, error: null, loading: false }),
      (error) => live && set({ path, data: null, error, loading: false }),
    );
    return () => { live = false; };
  }, [path]);
  return { ...state, reload };
}

export interface Me { kind: "user"; email: string; role: Role }
export interface Claim {
  id: string; entity_type: string; entity_id: string; label: string; field: string; value: ClaimValue; unit: LengthUnit | null;
  status: "pending" | "approved" | "rejected" | "superseded"; review_reason: string | null; current: PublishedValue | null;
  source: { id: string; name: string; kind: SourceKind; licence: string; publishable: boolean };
  record: { id: string; url: string | null; title: string | null; fetched_at: string };
  observed_at: string; evidence: string | null; conflict: boolean;
  other_proposals: { proposal_id: string; title: string; value: ClaimValue; unit: string | null; source: string }[];
}
export interface ProposalDetail {
  proposal: { id: string; root_type: RootType; root_id: string; title: string; state: string; created_via: string; created_at: string; decided_by: string | null; decided_at: string | null; decision_note: string | null; is_fixture: number };
  venue: { id: string; name: string | null } | null;
  base_version: number;
  base: Snapshot | null;
  claims: Claim[];
  issues: Issue[];
}
export interface Waiting { id: string; title: string; root_type: string; is_fixture: number; created_at: string; n: number; source: string; reasons: { kind: string; text: string }[]; advised_at: string | null; advice: { verdict: "publish" | "reject" | "unsure"; why: string; picks: string[] } | null }
export interface ReviewData {
  /** The AI does all of this by itself. */ pilot: boolean;
  done: { id: string; title: string; state: "approved" | "rejected"; decided_at: string; note: string | null }[];
  look: Waiting[]; ready: Waiting[]; left: number;
  kept: { source: string; root_type: string; n: number; approved: number }[];
  also: { lists: number; list_venues: number; a_day: number; sources: number; requests: number; kinds: number };
}
export interface ProposalSummary { id: string; root_type: string; title: string; created_via: string; created_at: string; claim_count: number; source_count: number; decided_by: string | null; decided_at: string | null; is_fixture: number }
export interface Source {
  id: string; name: string; kind: SourceKind; licence: string; terms_url: string; date_checked: string; attribution: string;
  can_store: number; can_redistribute: number; can_use_with_ai: number; share_alike: number; max_cache_days: number | null;
  origin: "known" | "unknown"; review_status: SourceReviewState; reviewed_by: string | null; notes: string | null;
}
export interface MapHole { n: number | null; ref: string | null; par: number | null; si: number | null; course: string | null; line: string }
export interface OsmCourse { id: string; name: string | null; grade: "A" | "B" | "C" | "D"; holes: number; holes_par: number; holes_si: number; greens: number; tees: number; latitude: number; longitude: number; data_date: string; /** Metres each green is above its tee, in the order of holes_list. */ climbs?: (number | null)[] | null; holes_list: MapHole[]; shapes: Record<string, string[] | undefined> }
export interface OpenCard {
  id: string; name: string; club: string | null; holes: number; par: number | null; data_date: string;
  card: { par: number[]; si: number[] | null; par_w?: number[]; si_w?: number[]; tees: { name: string; yards: number; lengths: number[]; pars?: Record<string, number>; ratings: { who: "men" | "women" | null; rating: number | null; slope: number | null }[] }[] };
}
export interface LicCourse { id: string; name: string | null; holes_count: number | null; par_total: number | null; has_card: 0 | 1; greens: number; problems: string | null }
export interface Licensed { club: { id: string; name: string; country_code: string | null; region: string | null; locality: string | null; latitude: number | null; longitude: number | null; address: string | null; postcode: string | null; website: string | null; phone: string | null; maybe_id: string | null; linked: number }; courses: LicCourse[] }
type Pair<T> = { men: T; women: T };
export interface CardDetail {
  course: LicCourse & { club_name: string; wedge_id: string; updated_at: string; card: { unit: "yards" | "metres"; par: Pair<(number | null)[]>; si: Pair<(number | null)[]>; tees: { name: string | null; colour: string | null; lengths: (number | null)[]; rating: Pair<number | null>; slope: Pair<number | null> }[] } };
  osm: OsmCourse[];
}
export interface Place {
  yards: number | null; par: number | null; holes: number | null;
  cards: number; greens: number; licensed: boolean; score: number; band: "green" | "amber" | "red"; own: boolean;
  id: string; name: string | null; english_name?: string | null; country_code: string | null; region: string | null; locality: string | null; status: string; version: number | null;
  courses: { id: string; name: string | null; holes_count: number | null; par_total: number | null; version: number | null }[];
}
export interface Richness { score: number; band: "green" | "amber" | "red"; own: boolean; with_provider: number; parts: { key: string; label: string; from: "wedge" | "provider" | null }[] }
export interface Picture { id: string | null; kind: "photo" | "aerial"; url: string; title: string; credit: string; licence: string; licence_url: string | null; page_url: string | null }
export interface Counts { all: number; wedge: number; paid: number; both: number; only_wedge: number; only_paid: number; coming: number; courses: { all: number; wedge: number; paid: number; only_wedge: number; only_paid: number }; wedge_cards: number; paid_cards: number }
export interface Places { places: Place[]; total: number; page: number; countries: { code: string; n: number }[]; suggested: boolean }
export interface ImportBatch {
  id: string; source_id: string; source_name: string; licence: string; attribution: string; title: string; state: "uploading" | "needs_review" | "publishing" | "done" | "rejected";
  venues: number; published: number; linked: number; changed: number; held: number; created_at: string; created_by: string; decided_by: string | null; decided_at: string | null; note: string | null;
}
export interface CourseSummary { id: string; name: string | null; status: string; holes_count: number | null; par_total: number | null; venue_name: string | null; country_code: string | null; version: number | null; published_at: string | null }
export interface EquipmentSummary { id: string; brand: string | null; name: string | null; category: string | null; model_year: number | null; status: string; natural_key: string; family: string | null; variants: number | null; version: number | null; published_at: string | null; waiting: 0 | 1; named?: true }
export interface ClubRow { model_id: string; key: string; values: Record<string, string | number | null> }
export interface CourseDetail {
  /** Only for equipment that isn't live: what we hold, for people who sign in. */
  kept?: { snapshot: Snapshot; proposal_id: string; source: string; can_publish: boolean } | null;
  current: { snapshot: Snapshot; version: number; publication_id: string } | null;
  history: { id: string; version: number; published_by: string; published_at: string; note: string | null; rollback_of: string | null; proposal_id: string | null }[];
}
export interface AuditEntry { id: string; at: string; actor: string; action: string; entity_type: string | null; entity_id: string | null; detail_json: string | null }
export type MapTone = "on" | "partly" | "off";
export interface DataMapData {
  checked_at: string;
  inputs: { id: string; label: string; to: "agent" | "review" | "hub" | "osm" | "licensed" | "notes"; tag: string; tone: MapTone; status: string }[];
  agent: { keys: number; last_seen: string | null; queued: number; reading: number; tone: MapTone };
  review: { proposals: number; values: number; lists: number };
  hub: { venues: number; courses: number; equipment: number };
  osm: { courses: number; linked: number; holes: number; greens: number };
  licensed: { clubs: number; linked: number; maybe: number; courses: number; cards: number; greens: number; problems: number };
  notes: { count: number; tone: MapTone };
  outputs: { id: string; label: string; tone: MapTone }[];
  keys: number;
  records_30_days: number;
}
export interface Integration {
  id: string; name: string; kind: "api" | "rss" | "page" | "push"; purpose: "import" | "compare"; source_id: string; source_name: string; source_status: string;
  url: string | null; auth_type: "none" | "bearer" | "header"; auth_header: string | null; secret_name: string | null; secret_set: boolean | null; provides: string | null;
  every_hours: number; mapping_json: string | null; roster: 0 | 1; course_id: string | null; course_name: string | null; waiting: number; last_run_at: string | null; last_run_ok: 0 | 1 | null; last_run_detail: string | null;
  enabled: 0 | 1; tone: MapTone; status: string; last_check_at: string | null; last_check_ok: 0 | 1 | null; last_check_detail: string | null; records: number; last_record_at: string | null;
}
export interface ApiKey { id: string; name: string; scope: string; expires_at: string | null; revoked_at: string | null; last_used_at: string | null; created_at: string; signed_in: 0 | 1; platform: string | null }
/** Who has a key and who is told about changes, without naming keys or addresses. */
export interface Platforms { keys: { platform: string; keys: number; last_used_at: string | null }[]; hooks: { style: "events" | "slack"; on: number; failing: number; last_at: string | null }[] }
export interface WorkItem { id: string; url: string; title: string | null; state: "queued" | "reading" | "done" | "nothing" | "failed"; detail: string | null; updated_at: string; integration: string }

export interface Hook { id: string; name: string; site: string; style: "events" | "slack"; roots: string[]; enabled: 0 | 1; sent: number; last_at: string | null; last_ok: 0 | 1 | null; last_detail: string | null }
export interface NoteShelf { id: string; name: string; about: string; synced_at: string; notes: number; newest: string | null; kinds: string }
export interface NoteHit { id: string; shelf: string; shelf_name: string; kind: string; title: string; url: string | null; date: string | null; passage: string; summary?: string | null }
export interface Tally { same: number; of: number }
/** One of our scorecards held against the provider's card for the same club. */
export interface SecondOpinion { verdict: "agrees" | "differs" | "none"; course: string | null; pars: Tally; stroke_indexes: Tally; lengths: Tally; differences: string[]; ready: boolean; golfers: number }

export interface Tournament { id: string; name: string; series: string | null; year: number; starts_on: string | null; ends_on: string | null; winners: string | null; place: string; country_code: string | null }
