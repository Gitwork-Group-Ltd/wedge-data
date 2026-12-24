/** Workflow, roles and token scopes shared by the API and the admin app. */

export const PROPOSAL_STATES = ["draft", "needs_review", "approved", "rejected", "superseded"] as const;
export type ProposalState = (typeof PROPOSAL_STATES)[number];

export const CLAIM_STATES = ["pending", "approved", "rejected", "superseded"] as const;
export type ClaimState = (typeof CLAIM_STATES)[number];

/** People, signed in through Cloudflare Access. Role lives in the users table. */
export const ROLES = ["viewer", "reviewer", "admin"] as const;
export type Role = (typeof ROLES)[number];

/** Machine tokens. None of them can approve, publish, roll back or edit sources. */
export const TOKEN_SCOPES = ["pipeline", "agent", "read_api", "osm_loader", "intake"] as const;
export type TokenScope = (typeof TOKEN_SCOPES)[number];

export const SOURCE_KINDS = ["open_data", "venue_site", "maker_site", "user_contributed", "provider_reference", "osm", "fixture"] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

export const SOURCE_REVIEW_STATES = ["unreviewed", "approved", "rejected"] as const;
export type SourceReviewState = (typeof SOURCE_REVIEW_STATES)[number];

export function roleAtLeast(role: Role, needed: Role): boolean {
  return ROLES.indexOf(role) >= ROLES.indexOf(needed);
}

/** The things that are reviewed, versioned and published as a whole. */
export const ROOT_TYPES = ["venue", "course", "equipment"] as const;
export type RootType = (typeof ROOT_TYPES)[number];
