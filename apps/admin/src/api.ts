import { useCallback, useEffect, useState } from "react";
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
    set({ path, data: null, error: null, loading: true });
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
export interface ProposalSummary { id: string; root_type: string; title: string; created_via: string; created_at: string; claim_count: number; source_count: number; decided_by: string | null; decided_at: string | null; is_fixture: number }
export interface Source {
  id: string; name: string; kind: SourceKind; licence: string; terms_url: string; date_checked: string; attribution: string;
  can_store: number; can_redistribute: number; can_use_with_ai: number; share_alike: number; max_cache_days: number | null;
  origin: "known" | "unknown"; review_status: SourceReviewState; reviewed_by: string | null; notes: string | null;
}
export interface Place {
  id: string; name: string | null; country_code: string | null; region: string | null; locality: string | null; status: string; version: number | null;
  courses: { id: string; name: string | null; holes_count: number | null; par_total: number | null; version: number | null }[];
}
export interface Places { places: Place[]; total: number; page: number; countries: { code: string; n: number }[]; suggested: boolean }
export interface ImportBatch {
  id: string; source_id: string; source_name: string; licence: string; attribution: string; title: string; state: "uploading" | "needs_review" | "publishing" | "done" | "rejected";
  venues: number; published: number; linked: number; held: number; created_at: string; created_by: string; decided_by: string | null; decided_at: string | null; note: string | null;
}
export interface CourseSummary { id: string; name: string | null; status: string; holes_count: number | null; par_total: number | null; venue_name: string | null; country_code: string | null; version: number | null; published_at: string | null }
export interface EquipmentSummary { id: string; brand: string | null; name: string | null; category: string | null; model_year: number | null; status: string; natural_key: string; variants: number | null; version: number | null; published_at: string | null }
export interface CourseDetail {
  current: { snapshot: Snapshot; version: number; publication_id: string } | null;
  history: { id: string; version: number; published_by: string; published_at: string; note: string | null; rollback_of: string | null; proposal_id: string | null }[];
}
export interface AuditEntry { id: string; at: string; actor: string; action: string; entity_type: string | null; entity_id: string | null; detail_json: string | null }
export type MapTone = "on" | "partly" | "off";
export interface DataMapData {
  checked_at: string;
  inputs: { id: string; label: string; to: "agent" | "review" | "hub" | "osm"; tag: string; tone: MapTone; status: string }[];
  agent: { keys: number; last_seen: string | null; queued: number; reading: number; tone: MapTone };
  review: { proposals: number; values: number };
  hub: { venues: number; courses: number; equipment: number };
  osm: { features: number };
  outputs: { id: string; label: string; tone: MapTone }[];
  keys: number;
  records_30_days: number;
}
export interface Integration {
  id: string; name: string; kind: "api" | "rss" | "page" | "push"; purpose: "import" | "compare"; source_id: string; source_name: string; source_status: string;
  url: string | null; auth_type: "none" | "bearer" | "header"; auth_header: string | null; secret_name: string | null; secret_set: boolean | null; provides: string | null;
  every_hours: number; course_id: string | null; course_name: string | null; waiting: number; last_run_at: string | null; last_run_ok: 0 | 1 | null; last_run_detail: string | null;
  enabled: 0 | 1; tone: MapTone; status: string; last_check_at: string | null; last_check_ok: 0 | 1 | null; last_check_detail: string | null; records: number; last_record_at: string | null;
}
export interface ApiKey { id: string; name: string; scope: string; expires_at: string | null; revoked_at: string | null; last_used_at: string | null; created_at: string }
export interface WorkItem { id: string; url: string; title: string | null; state: "queued" | "reading" | "done" | "nothing" | "failed"; detail: string | null; updated_at: string; integration: string }
