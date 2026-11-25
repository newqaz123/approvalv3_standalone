# Admin inline request archive

**Goal:** Let an admin remove one specific request from the normal Requests list without using a date range.

**Behavior:** On `/requests`, admins see a visible, neutral **Archive** button in the rightmost Actions column on desktop and in a separate footer on each mobile card. The chosen visible button is easier to discover than a three-dot menu and takes one fewer click. Non-admins see neither the button nor the Actions column. The confirmation names the request and explains that it can be restored from Admin → Retention. On success, only that request disappears and the active filters remain applied. On cancel or failure, the request stays visible; failures are reported.

**Approaches:** Use the existing reversible archive flow (chosen), consistent with the current date-range action. Moving the row to Deleted Requests would introduce a separate removal lifecycle and expose a permanent-delete path; do not implement it here.

**Constraints:** Reuse the existing single-request server action, database-backed admin authorization, and audit trail. No schema change, production migration, changes to bulk or permanent deletion, or new action on My Actions. Localize new copy in English and Thai. Support keyboard and touch without opening request details when activating Archive.
