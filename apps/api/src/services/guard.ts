/**
 * The data-rights gate. Every write path calls this before touching data.
 * Fails closed: a missing, unreviewed, rejected or non-storable source is refused.
 */
import { forbidden, notFound } from "../lib/errors.js";
import type { SourceRow } from "../repo/sources.js";

export type SourcePurpose = "store" | "publish" | "ai";

export function assertSourceUsable(source: SourceRow | null, purpose: SourcePurpose): SourceRow {
  if (!source) throw notFound("Source is not in the registry");
  if (source.review_status !== "approved") throw forbidden(`Source "${source.name}" has not been approved in the registry`);
  if (source.share_alike === 1) {
    throw forbidden(`Source "${source.name}" is share-alike (ODbL). It belongs in the OSM database, never in core.`);
  }
  if (source.can_store !== 1) throw forbidden(`Source "${source.name}" does not allow storage`);
  if (purpose === "publish") {
    if (source.can_redistribute !== 1) throw forbidden(`Source "${source.name}" does not allow redistribution`);
    if (source.origin === "unknown") throw forbidden(`Source "${source.name}" has unknown origin and cannot be published`);
  }
  if (purpose === "ai" && source.can_use_with_ai !== 1) throw forbidden(`Source "${source.name}" does not allow AI use`);
  return source;
}
