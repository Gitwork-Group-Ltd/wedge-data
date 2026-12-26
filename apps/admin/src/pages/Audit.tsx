import { useLoad, type AuditEntry } from "../api.js";
import { Empty, fmtTime, Loaded, Title } from "../ui.js";

const LABEL: Record<string, string> = {
  "proposal.submitted": "Proposal submitted", "proposal.rejected": "Proposal rejected", "claim.approved": "Value approved", "claim.rejected": "Value rejected",
  "publication.created": "Published", "publication.rolled_back": "Rolled back", "source.created": "Source added", "source.updated": "Source edited",
  "source.reviewed": "Source reviewed", "source_record.created": "Source record stored", "integration.created": "Integration added", "integration.updated": "Integration edited", "integration.tested": "Integration tested", "integration.run": "Integration run", "agent.read": "Page read by the agent", "integration.enabled": "Integration switched on", "integration.disabled": "Integration switched off",
  "business.cost_added": "Business cost added", "business.cost_removed": "Business cost removed", "business.figures_set": "Business figures updated",
  "review.suggestion_accepted": "AI suggestion accepted",
  "autopilot.on": "Autopilot turned on", "autopilot.off": "Autopilot turned off", "venues.sorting_accepted": "AI sorting accepted", "venue.sorted": "Venue kind set", "venue.merged": "Second listing merged", "photo.hidden": "Photo hidden", "token.created": "Token created", "token.revoked": "Token revoked", "user.updated": "User changed",
};

export const actionLabel = (a: string) => LABEL[a] ?? a;

export function Audit() {
  const load = useLoad<{ entries: AuditEntry[] }>("/audit?limit=200");
  return (
    <>
      <Title sub="Every change, newest first. Entries can't be edited or deleted.">Audit</Title>
      <section className="panel"><Loaded load={load}>
        {({ entries }) => entries.length === 0 ? <Empty title="No activity yet" /> : (
          <div className="table-wrap">
            <table className="stack">
              <thead><tr><th scope="col">When</th><th scope="col">What</th><th scope="col">Who</th></tr></thead>
              <tbody>
                {entries.map((e) => (
                  <tr key={e.id}>
                    <td data-label="When"><time dateTime={e.at}>{fmtTime(e.at)}</time></td>
                    <td data-label="What">{actionLabel(e.action)}{e.entity_type && <span className="muted"> on a {e.entity_type.replace("_", " ")}</span>}</td>
                    <td data-label="Who" className="wrap">{e.actor.startsWith("token:") ? "Machine token" : e.actor}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Loaded></section>
    </>
  );
}
