# Admin inline request archive

**Goal:** Let an admin remove one specific request from the normal Requests list without using a date range.

**Behavior:** On `/requests`, each desktop row and mobile card has an admin-only **Archive** action. The confirmation names the request and explains that it can be restored from Admin → Retention. On success, only that request disappears and the active filters remain applied. On cancel or failure, the request stays visible; failures are reported.

**Approaches:** Use the existing reversible archive flow (chosen), consistent with the current date-range action. Moving the row to Deleted Requests would introduce a separate removal lifecycle and expose a permanent-delete path; do not implement it here.

**Constraints:** Reuse the existing single-request server action, database-backed admin authorization, and audit trail. No schema change, production migration, changes to bulk or permanent deletion, or new action on My Actions. Localize new copy in English and Thai. Support keyboard and touch without opening request details when activating Archive.
