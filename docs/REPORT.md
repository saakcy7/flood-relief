# Design and test notes (draft for the final report)

## Architecture
Browser (coordinator or volunteer) -> Express website and REST API -> PostgreSQL.
Development uses PGlite (PostgreSQL embedded in Node); production uses managed PostgreSQL.

## Design decisions
- Stock leaves the warehouse when a delivery is assigned, so it cannot be promised twice. Cancelling returns it.
- A database CHECK constraint forbids negative stock.
- The household row is locked during assignment; a delivery cannot exceed the need still open.
- Phone numbers are unique. A matching name in the same ward is flagged and needs confirmation.
- Editing needs uses a version number, so a stale edit is refused.
- The ledger is append-only through the API (receipt, dispatch, delivered, return).
- Passwords are hashed with scrypt; sessions use HttpOnly, SameSite cookies.
- Volunteers see only their own deliveries, and a phone number only while the delivery is open.

## API
    POST /api/login, /api/logout          GET /api/me, /api/dashboard, /api/lookups
    GET, POST /api/households             PUT /api/households/:id/needs
    POST /api/items, /api/warehouses, /api/volunteers
    GET /api/stock, /api/ledger           POST /api/stock/receipts
    GET, POST /api/deliveries             POST /api/deliveries/:id/confirm, /cancel

## Test results
12 of 12 system tests passed on PGlite and on PostgreSQL 16. They cover duplicate households, negative stock,
bad logins, access by role, concurrent assignment and confirmation, cancellation and stale edits.
A scripted browser run covered registration, assignment, volunteer confirmation and the dashboard.

## Simulated duplicate-aid comparison
200 families, 257 reports (about a quarter reported twice), 400 simultaneous assignment attempts.

| | Duplicate-aid cases |
|---|---|
| Paper list, every report served (assumed) | 57 |
| This system | 0 |

Read with care: the paper-list figure follows from the assumption, and the repeated reports carry the same phone
number, the easiest case to detect. A misspelt name with no phone number would get through. This shows the
checks work as designed; it is not a measure of real-world effect.

## Limitations
- Not yet deployed or load-tested; the Dockerfile has not been built.
- Needs an internet connection; there is no offline mode, which matters in flooded areas.
- English interface only.
- No password change or reset, account removal, or editing of household details other than needs.
- Lists are not paginated (the ledger shows the latest 200 entries).
- Tests are system-level through the API, not separate unit tests per module.
- The workflow has not been reviewed with ward or municipal staff.
