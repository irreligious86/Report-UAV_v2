# Stock (warehouse) tracking — design

Date: 2026-12-24 · Version: 2.2 · Status: approved by the owner

## Intent

The crew records every sortie with «Готово». Each sortie consumes one drone
and its ammunition. Today the remaining stock is counted by hand. The app
should keep a running balance per drone and per ammo item, so that at the
next recount the expected numbers are already there and any shortfall is
visible.

Stock is entered manually after each arrival or recount; everything else is
derived from reports.

## Goals

- A new screen «Склад» with a balance per stock item.
- Manual movements: **arrival** (+N), **recount** (set the exact counted
  number; the difference to the computed balance is shown and recorded),
  **correction** (±N with a mandatory reason).
- Automatic write-off on «Готово»: always −1 drone and −1 per ammo component.
- History per item: arrivals, recounts, corrections, write-offs by report,
  reversals.
- A block «Використано поза складом» listing consumption that matched no stock
  item, with a way to assign it to the right item.

## Non-goals

- Syncing stock to Google Sheets; a shared stock across phones; low-stock
  thresholds or alerts.
- Write-offs for reports created before stock tracking existed.

## Anti-goals (would make this a failure even if it works)

- **Rolling back to 2.1 must keep working.** Nothing in the reports database
  (`report_uav_db_v2`, `DB_VERSION = 1`), the report object, the report text,
  the Google Sheets payload, the sync queue, the service worker cache or the
  existing localStorage keys may change in an incompatible way.
- A sortie must never be blocked by the stock: «Готово» works with zero or
  negative balance and with items that are not in stock.
- A failure in stock code must never break report saving.

## Rules

1. **Stock items** are the entries of the drone and ammo lists (config +
   the user's list overrides), identified by kind (`drone` | `ammo`) and exact
   name. An item exists in stock once it has at least one movement.
2. **Write-off on «Готово»**, after the report is stored:
   - drone: −1 for the report's `drone` value;
   - ammo: the value is split on `+` (trimmed); each non-empty part is −1;
     «ЗБ Терміт (1200) + Напалм 1л» → −1 «ЗБ Терміт (1200)», −1 «Напалм 1л».
     The same split applies to free text typed via long-press.
   - a part that matches no stock item is recorded as **off-stock usage**,
     not as a stock movement; a toast says so.
3. **Single report deletion** (trash icon, journal or map) reverses that
   report's write-offs.
4. **Report edit** (draft edit or post-send correction) that changes drone or
   ammo reverses the old write-offs and applies new ones. Other field edits do
   not touch stock.
5. **Backup import** does not touch stock; imported reports create no
   write-offs.
6. **Balance** = sum of movements since (and including) the latest recount of
   that item; a recount sets the balance absolutely. Negative balances are
   allowed and shown in red.
7. **Off-stock usage** can be assigned to a stock item: the units become
   write-offs of that item (marked "assigned manually") and leave the
   off-stock list.
8. **Undo** of an arrival, recount or correction from the history, with the
   two-step confirmation. Write-offs are never edited directly — they follow
   their report (rules 3–4) or are reassigned (rule 7).

## Storage

A **separate IndexedDB database** `report_uav_stock_v1` with one store,
`movements` (keyPath `id`), indexes on `itemKey` and `reportId`.

Movement:

```
{ id, at (ISO), kind: "drone"|"ammo", name, itemKey: "<kind>:<name>",
  type: "arrival"|"recount"|"correction"|"writeoff"|"reversal"|"offstock",
  qty,            // signed delta; for recount the counted number
  reportId?,      // writeoff / reversal / offstock
  reason?,        // correction, assigned writeoff
  undone?: true   // arrival / recount / correction undone by the user
}
```

`offstock` rows are not counted in any balance; assigning them turns each into
a `writeoff` of the chosen item.

Why a separate database: adding a store to `report_uav_db_v2` would require
`DB_VERSION = 2`, and 2.1 opening a version-2 database fails with
`VersionError` — the rollback would not start at all. A separate database is
invisible to 2.1.

## Backup

The encrypted export keeps `kind: "uav-reports-export-v2"` and `version: 2`
and gains an optional `stock: [...movements]` field; 2.1 ignores unknown
fields (to be verified by a test). Import merges movements by `id`.

## UI

- Menu: «Склад» right after «Налаштування списків».
- Screen: two tabs (Дрони / Боєприпаси), each a list of items with balance
  (red when ≤ 0) and buttons «Прихід», «Переоблік», «Коригування»; tapping an
  item opens its history with «Скасувати» on manual movements.
- Block «Використано поза складом»: name — count (report numbers), button
  «Прив'язати до позиції…».
- Dialogs use the existing in-page dialog style; no `prompt`/`alert`.

## Approaches considered

- **A. Movement ledger (chosen):** full history, edits and deletes are exact,
  recount shows the discrepancy. More code, one new database.
- **B. Plain counters:** least code, no history; edits and deletes cannot be
  reconciled. Rejected.
- **C. Derive from reports:** no write-off records, but archive cleanup and the
  1000-report limit would silently "return" stock. Rejected.

## Left to the builder

Exact layout of the stock screen, dialog wording, toast texts, module split.

## Changes after approval (owner's feedback, same day)

- «Корекція» became «− Списати» (positive N subtracted) with the reason
  prefilled «Використано за призначенням».
- The off-stock pile was dropped: a name unknown to the stock becomes a new
  position at −1 on «Готово».
- Typos are fixed with ✏️ rename / merge on the position; editing a report's
  drone / ammo withdraws the old write-off and drops a position left empty.
- The stock is primary for the drone / ammo lists (names are added and
  removed accordingly).
- The journal summary shows «Відпрацьовано» for the period and «Залишки на
  складі (зараз)».
