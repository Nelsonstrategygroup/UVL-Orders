# Shipping routes, standard documents, other invoices and the print center: plan (for review, 12/2/26)

Nothing is built yet and nothing in the database has changed. This is the
plan for every part of the 12/2/26 prompt, and the questions that need
Lucas's answer before any code.

Data in this plan was read from the live database on 12/2/26 (read only).

---

## A. How it works today

### Ships to and distributors
- `consolidation_points` is the distributor list (Setup > Ships to). Two rows:
  **Plymouth Poultry** (short name Plymouth, code PP, carrier text "Peterson",
  cross dock text blank, green) and **Corfini Gourmet** (Corfini, CG, carrier
  blank, red). Carrier and cross dock are typed text, not companies.
- `customers.ships_to_point_id`: Direct (blank) or a distributor. Today:
  all 16 PCC stores, Key City and Port Townsend ship through Plymouth;
  Newport Ave through Corfini; Emerson, McClendons and Seven Feathers are Direct.
- Corfini Gourmet is **also** a customer row (inactive, type Distributor, 5
  inactive stores). That's the duplicate Part 1 cleans up.
- Windy River Livestock is an inactive customer with no invoice code and no
  bill-to.
- `app_settings` holds the ship-from address (blank) and two paperwork
  contacts (blank). These print on the cross dock sheet, labels and manifest.
- `customers.delivery_day` (a weekday) already exists; Key City and Port
  Townsend are Saturday.
- Truck runs can stop at a distributor (`truck_run_stops.point_id` →
  consolidation_points). The Ask assistant has a read view of the table.

### Pallets and scanning
- A **shipment** is a week + a ship-to: a distributor (`ship_to_point_id`)
  or a Direct location (`ship_to_customer_id`). Pallets join shipments
  through `pallet_shipments`. Scanning keys a box's shipment as
  `point:<id>` or `customer:<id>` from the location's Ships to
  (`lib/db/packing.ts`, `lib/calc/routing.ts`), and the phone keeps all this
  offline.
- `pallets.ship_date` exists but is blank on every pallet. Paperwork falls
  back to the Tuesday after packing; Reports shows "No ship date yet".
  Ship date does **not** affect which store or pallet scanning suggests
  (the order's ship date in the ranking is always blank), so filling it in
  won't change scanning.
- Week 3005 (Nov 30) today: P1 49 boxes 1,140.00 lb and P2 51 boxes
  1,159.15 lb (Plymouth), P3 5 boxes 138.65 lb (Corfini). These already
  match Raven's numbers.

### The paperwork (Reports > Shipping)
- **Cross dock sheet**: one page per distributor per ship date: pallets, X
  of Y, stores, cases, weight, totals, Received by. (`Paperwork.tsx`,
  `lib/calc/paperwork.ts`.)
- **Pallet label**: one per pallet, landscape, carrier "to" distributor,
  stores, Pallet X of Y, cases. Two copies. Packing prints these too.
- **Pallet manifest**: per pallet, and per customer: box ID, lot, product,
  net lb, Received by. No prices anywhere.
- All print through the browser's print window ("Save as PDF" there). There
  is no server-side PDF today; `pdf-lib` is installed and used only for
  Avery box labels.

### Invoices
- One live invoice per location per week from packing, plus **New sale (no
  order)** (`sale_no`, numbered 3005-EMER-S1), which bills products only and
  lists active customers only.
- `invoices.customer_id` is required: every invoice is to a customer row.
- Number = week number + the location's invoice code
  (`customer_billing.invoice_code`, 3 to 5 capitals or digits, unique).
- Line kinds: packed, shorted, manual (hand-added, needs a note),
  inventory (sale lines), charge (Mohawk), freight. Hand-added lines store a
  quantity and price and print "N each"; the table already has a
  `price_unit` column (lb, case, each) that hand-added lines don't fill.
- Freight on invoices: `freight_charges` per location or chain (none, per
  pallet, per delivery, per box, per lb). Adds a Freight line at finalize.
  Only Newport has one.
- `invoice_settings`: business name and address, remit-to, default terms
  (live: 7 days), and `invoice_note` (live: blank), which prints at the foot.
  Finalizing copies name, bill-to and business details into `invoices.issued`.
- Rounding: each line to the cent (half up), total = sum of lines. Unchanged.
- Week 3005: 19 draft invoices, none finalized.

### Freight rates: where they live today (P&L Setup)
Freight costs are **P&L expense categories** with dated rates
(`expense_categories` + `expense_category_rates`), each listing the
locations it covers:

| Category | Method | Rate from 10/8/26 | Covers |
|---|---|---|---|
| Freight, Heritage cross-dock | per pallet | $25 | PCC stores |
| Freight, Petersons to Plymouth | per pallet | $100 | PCC stores |
| Freight, Plymouth | per lb, gross (0 lb added per box/pallet so far) | $0.058 | PCC, Key City, Port Townsend |

There's no category for Corfini. There is no "per delivery" freight method.
**Plan: the route legs point at these categories, so the rate stays in one
place (P&L Setup).** See B5.

### The Weekly P&L, income side
Income today is made of:
1. **Invoices**: each location's weekly invoice (finalized = income; packed
   but not finalized = projected).
2. **Sales** (New sale): their own rows, counted **only once finalized**.
3. **Freight on invoices**: freight lines inside 1 and 2. Shown as "Of which
   freight on invoices" and subtracted from Delivery to give **Net delivery
   cost**. Left out of the "sales only" base for a percent of income.
4. **Other income**: entries typed by hand (`pnl_income`), by customer.
5. One-off income lines and adjustments.
6. Into freezer / Out of freezer.

Closed weeks show a saved snapshot, so nothing here changes a closed week.
No week from 11/16 on is closed.

### Roles
Everyone (Lucas, Kathy, Chris, Raven, Adele, Eric) is an Admin today. Role
"office" shows as **Operations lead** ("no money screens"); "billing" is
**Accountant** (invoices). The Office tab holds Invoices, Weekly P&L,
Carcass weights, Truck runs.

### Email
The app can't send email. The only email is a `mailto:` link (cut sheet to
Mohawk). Per the prompt, the Email button stays off.

---

## B. Plan

### B1. Parties (Part 1)

New table **`parties`**: name, short name, code (1 to 5 capitals/digits,
unique; e.g. PP, CG, HER, PET, WIND), address, notes, active, color (kept
from distributors for the colored bands), vendor number (PCC: 212689), email
group (`text[]`). Roles in **`party_roles`** (party, role: customer,
carrier, cross_dock, distributor, other; each with its own active flag, so
Corfini is an inactive customer and an active carrier). Contacts in
**`party_contacts`** (name, phone, email, sort).

Customer locations stay in `customers` with their codes, bill-to and terms
(`customer_billing`). Add **`customers.party_id`**: a top-level customer
(PCC, Newport Ave, Emerson...) points at its party; a store inherits its
chain's party. No customer record is copied.

How the data moves (one migration, nothing deleted):
- Plymouth Poultry and Corfini Gourmet become parties **with the same ids**
  they have in `consolidation_points`, so every shipment and truck-run stop
  that points at them stays valid. Plymouth: distributor. Corfini: carrier
  (active) + customer (inactive), and the Corfini Gourmet customer row gets
  `party_id` = that party (one company, not two).
- New parties: **Heritage** (cross dock), **Peterson** (carrier). Names only;
  addresses and contacts are blank until entered.
- Every active top-level customer gets a party (role customer) with its
  name; its existing invoice code becomes the party code where it fits.
  **PCC** becomes one party, "PCC Community Markets" (name to confirm), with
  its 16 stores under it.
- **Windy River Livestock**: party with roles customer (inactive) and other
  (active), linked to the existing customer row. Code WIND.
- Inactive customers: get a party only when needed (not in bulk), to keep
  the list short. (Question Q2.)
- Foreign keys `shipments.ship_to_point_id` and `truck_run_stops.point_id`
  are moved from `consolidation_points` to `parties`. `consolidation_points`
  and `customers.ships_to_point_id` stay in place, unused, until after the
  release is reviewed; a later cleanup migration drops them (expand, then
  contract, as with earlier changes). The Ask assistant view moves to parties.

**FK check** (the 10/26 outage): parties is a new table. Links added:
customers → parties, invoices → parties (B6), shipments → parties,
truck_run_stops → parties, route tables → parties. None of these pairs has a
link today, and none is two links between the same two tables, so embeds
won't become ambiguous. I'll still load Packing, This week, Invoices and
Truck runs in the browser after the db push.

### B2. Routes (Part 2)

- **`routes`**: name, code (for the BOL number: PP, CG), short name (pallet
  label), color, sort, active. "Direct" is not a route: a location with no
  route is Direct, as today.
- **`route_legs`**: route, leg number (order), to-party, the to-party's role
  on this leg (cross dock, carrier, distributor), ship day (a weekday, or
  days after packing Monday), freight category (B5; blank = none). The
  first leg starts at the ship-from.
- **`customers.route_id`** (default route) replaces `ships_to_point_id`,
  and **`customers.delivery_day`** (already there) is the last step,
  delivery to the location.
- **`week_routes`**: week, location, route (blank = Direct for that week),
  note (required). This week only.
- Every change is in the audit log (who, when, old, new) by the existing
  audit trigger, and shown on Setup > Routes as "Recent changes".

Starting routes (Q1 to confirm):

| Route | Code | Legs | Locations | Delivery |
|---|---|---|---|---|
| Plymouth | PP | 1. Heritage, cross dock, Tue, Freight Heritage ($25/pallet) · 2. Peterson, carrier, Tue, Freight Petersons ($100/pallet) · 3. Plymouth Poultry, distributor, Freight Plymouth ($0.058/lb gross) | 16 PCC stores, Key City, Port Townsend | PCC Thu; Key City and Port Townsend Sat (already set) |
| Corfini | CG | 1. Corfini Gourmet, carrier, Tue, no freight category | Newport Ave | Thu |
| Direct | none | none | Emerson, McClendons, Seven Feathers | per location |

**Setup > Routes** (replaces Setup > Ships to; the old address redirects):
- Each route is a panel: name, code, color, then its legs as rows. Legs
  reorder by drag and drop, and each row also has ▲ ▼ buttons for phones and
  keyboards.
- Under the route, its locations as cards (chains shown as "PCC: 16 stores"
  with the stores inside). Drag a card to another route, or use the card's
  Route dropdown. A "Direct" column holds locations with no route.
- Parties live on the same page (a Parties section): name, short name, code,
  roles, address, contacts, email group, notes, and "Documents they get"
  (B4) with Preview.
- Drag and drop uses the browser's built-in drag events (no new library);
  phones use the buttons and dropdown.

**Weekly use:**
- Pallets page: each location shows its route for the week; "Change for this
  week" picks another route (or Direct) with a note. Locations moved this
  week are marked.
- Scanning: the shipment key becomes `route:<id>` (or `customer:<id>` for
  Direct) from the location's route for the week, in place of `point:<id>`.
  Nothing else in scanning changes. A shipment gets `route_id` (and keeps
  ship_to_customer_id for Direct). Phones running the old code may still
  queue `ship_to_point_id`: `start_pallet` maps a point id to that party's
  route, so an offline queue from before the update still lands right.
- Ship date: a new pallet gets the route's first-leg ship day for that
  week (Plymouth and Corfini: Tue = packing Monday + 1); Direct uses
  packing Monday + 1 unless the location says otherwise. Editable on the
  Pallets page, as today. Existing pallets with no date get one only for
  week 3005 in the test (Part 9), never for closed weeks.

### B3. One standard set of documents (Part 3)

All four are drawn from the same box records the paperwork uses now
(`lib/calc/paperwork.ts`, `lib/calc/manifest.ts`), so counts and weights
agree everywhere. New pure functions in `lib/calc/shippingDocs.ts` with
unit tests.

- **Bill of lading** (replaces the cross dock sheet): one per leg per ship
  date. Number `<week no.>-<route code>-<leg>` (3005-PP-1). Straight bill of
  lading layout: date, ship from, ship to (the leg's to-party, with
  address), carrier (the to-party when its role is carrier; else the next
  carrier leg), the full route with this leg highlighted, pallets (name,
  X of Y, stores, cases, weight), totals, special instructions (default
  "Keep refrigerated / Keep Fresh"), contacts, and signature and date lines
  for shipper, carrier and receiver. Hauled pallets for others (B7) are
  listed with their owner. No product detail, no prices.
- **Packing list**: one per location, built from today's manifest rows
  (product, box ID, net weight, lot, Received by) plus pack date, delivery
  date, store number and a route line ("Plymouth: Heritage → Peterson →
  Plymouth Poultry → PCC #10 Issaquah, Thu Dec 3"). Never prices.
  Store number comes from the location name ("#10"), as the paperwork does
  today. (Q6.)
- **Pallet label**: today's, plus the route short name and delivery date.
  Packing keeps printing them from Packing.
- **Invoice**: product invoices as today plus B8; Charges invoices (B6) use
  the same layout.

**Setup > Documents** (shared settings): contact block (moves the two
paperwork contacts from `app_settings`; set to Adele Freepons with blank
phone and email; I fill phone and email from Setup data only with your OK),
ship-from address (moves from Setup > Ships to), footer lines, "Boxes" or
"Cases" wording, origin line ("C.O. USA", product invoices only), default
special instruction. Stored in a one-row `document_settings` table; the old
`app_settings` columns are copied over and left until cleanup.

### B4. Who gets what (Part 4)

**`party_documents`**: recipient (a party, or a location for its own packing
list and invoice), document kind (BOL for its leg, pallet labels, packing
lists for locations on its route, own packing list, invoice, service
invoice), how (printed, PDF by email, Excel by email), and a reason when an
invoice is ticked for anyone but the bill-to. Ticking Invoice for a
non-bill-to party asks for the reason, logs it, and the print center shows
a warning. Prices print only on invoices, enforced in the document code
(each document has a fixed "shows prices" flag, tested).

Defaults as in the prompt's table. Email choices are stored but do nothing
until email exists. Preview opens the party's package for the current week.

### B5. Freight rates: one source

Each leg links to a P&L freight category; the leg shows the category's
current rate and basis read-only, with a link to P&L Setup to change it. No
rate is stored on the leg.

To keep one source for **which locations** a freight category covers too:
once a category is linked to a leg, the P&L takes its coverage from the
route's locations for that week (week changes included) instead of the
category's own list, and P&L Setup shows "Covers: the Plymouth route" in
place of the location picker. Effect on current numbers: Heritage and
Peterson today cover PCC only; on the route they'd also cover Key City and
Port Townsend. That changes freight only for a pallet carrying Key City or
Port Townsend boxes and no PCC boxes. Closed weeks keep their snapshot.
(Q3.)

"Per delivery" isn't a P&L freight method today. I'd add it only when a leg
needs it (Corfini has no rate yet). (Q3.)

### B6. Other invoices: Charges (Part 5)

**Charge types** (Setup > Invoicing), table `charge_types`: name, unit
(pallet, delivery, hour, each, lb), default rate (blank allowed), P&L line,
active, sort. Starting list (Q4):

| Charge type | Unit | Default rate | P&L line |
|---|---|---|---|
| Freight / hauling | pallet | $100.00 | Freight income |
| Delivery charge | delivery | blank | Freight income |
| Storage | pallet | blank | Other income |
| Other | each | blank | Other income |

Mapping to today's P&L lines (no new categories):
- **Freight income**: counts as income and in "Of which freight on
  invoices", so it lowers Net delivery cost, exactly like a Freight line on
  a product invoice. Left out of a "sales only" percent base, as freight is
  now.
- **Other income**: its own row tagged Other income (like hand-entered other
  income), counted in total income. (Q4: in or out of the Marketing base.)

**New invoice** (renames "New sale (no order)"): first choice **Products**
(exactly today's New sale) or **Charges**.
- Charges: pick a party with a bill-to, including inactive customers and
  parties that aren't customers. Lines: charge type, description, quantity,
  rate (from the charge type, changeable), amount (quantity × rate, to the
  cent). A note prints on the invoice. Same date, terms, finalize, print,
  payments, void and reissue as product invoices.
- Data: `invoices.party_id` (new, FK to parties) and `invoices.kind`
  (`week`, `sale`, `charges`). `customer_id` becomes optional only for
  Charges invoices to a party with no customer row (a check enforces
  customer or party). Product invoices are untouched. Lines use a new line
  kind `service` with `charge_type_id`, quantity, unit, unit price.
  `finalize_invoice` learns the Charges kind (no packing, no Mohawk charge,
  no automatic Freight line); finalized lines never change, as today.
- Places that read `invoices.customer_id` and must also handle a party:
  Invoices list, Open invoices, the invoice page and printout, QuickBooks
  lines, Export all data, P&L income, Ask assistant view. Each gets the
  party name when there's no customer.
- **Numbering**: week number + the party's code: 3005-WIND. If a party (or
  its location code) already has an invoice that week, a second Charges
  invoice adds -C2, -C3 (3005-WIND-C2), the way sales add -S1. Reissue adds
  -R1 as usual. Changeable like every number. (Q5.)
- **P&L timing**: today a draft sale doesn't count until finalized. I'd
  treat Charges the same: a draft Windy River invoice shows on the P&L only
  once finalized. Since the test must not finalize, the before/after will
  show $0 change with the draft, and what it becomes once finalized
  (+$200.00 income, freight on invoices +$200.00, Net delivery cost
  −$200.00). (Q4.)

**Hauling pallets for others** (Part 5): table `hauled_pallets`: week, owner
(party), route, ship date, count, weight (optional), note, the draft
invoice it made. They appear on the BOLs for every leg of their route
("Windy River Livestock: 2 pallets, weight not given"), count in the BOL
totals as pallets, and are left out of UVL's cases and box weights. Adding
them makes (or updates) one draft Charges invoice to the owner: Freight /
hauling × count. Raven reviews and finalizes it. Freight cost on the P&L
isn't changed by them unless you say so (Q7).

**Windy River's pallets**: I don't know whether they ride the Plymouth
route, a Peterson leg only, or UVL's own truck. (Q7.) If they didn't ride
a route, I'd make the 12/1 invoice directly as a Charges invoice with no
hauled-pallet record.

### B7. Invoice fields that don't wait on customer meetings (Part 6)

- **Supplier**: Setup > Invoicing "Supplier", default UVL; `lots.supplier`
  optional (set on Setup > Lots / the lot edit admins already have). An
  invoice prints the supplier once in its header; if its boxes' lots have
  two suppliers, each line prints its supplier. Kept with the boxes when
  finalized (`invoice_boxes.supplier`).
- **Lot number(s)** on product invoice lines (from the boxes; several are
  listed "Lots 112233, 112240").
- **Vendor number** on the party (PCC 212689) and the **store number**
  (from the name) on PCC invoices.
- **Origin line** and **Received by** line on product invoices.
- **Footer note**: the field exists (`invoice_settings.invoice_note`, live:
  blank). Proposed text, entered only with your OK: "Please report any
  adjustments (credits, product not invoiced or other issues) within 24hrs
  to Office@UmpquaValleyLamb.com or 541.530.8952."
- **Rounding** unchanged.
- **Hand-added line unit**: simple. The column exists; the add form gets a
  unit (each, lb, case) and the line prints "18.57 lb at −$7.45/lb". The
  amount math is unchanged (quantity × price, to the cent).
- **Finalized invoices are not changed**: they keep printing what they were
  finalized with. The new fields print on drafts and on invoices finalized
  after the release (finalizing stores them in `issued`).

### B8. Print center under Office (Part 7)

- New Office section **Shipping documents** (`/shipping-docs`), beside
  Invoices, Weekly P&L, Carcass weights and Truck runs. Reports > Shipping
  links to it (the cross dock sheet entry goes; pallet labels and manifests
  stay there for now as "older versions" or go: Q8).
- For the selected week: parties in route order (Heritage, Peterson,
  Plymouth Poultry, then Corfini...), then locations whose own documents
  they get (packing list, invoice), then parties with only Charges invoices.
  For each: its documents, **Print package** (one PDF in order: BOLs,
  packing lists in pallet order, then invoices if it gets them), **Mark
  printed / sent**. **Print all**: Raven's full packet in route order. No
  Email button (no email yet).
- **Saved copies**: table `document_packages` (week, recipient, version,
  status printed or sent, file path, who, when, revised from) and a private
  Storage bucket `shipping-docs`. Marking printed or sent saves the PDF.
  Reprinting a sent package opens the saved copy. Printing again after a
  change makes a new version marked "Revised", logged.
- **How the PDF is made** (Q9): the app has no server PDF maker. I
  recommend drawing the package PDFs with `pdf-lib` (already installed, used
  for box labels) on the server, from the same calc functions, so the file
  is a true PDF that can be stored and later emailed. Screens show the PDF
  itself as the preview. The cost: each document's layout is written once
  more for PDF. The alternative (a headless Chrome on Vercel turning the
  HTML into PDF) is a large new dependency with slow cold starts.
- **Permissions**: a new area `shipdocs`. Admin: all. Accountant (billing):
  Change. Operations lead (office): View (it's a money screen when it
  includes invoices; Q10). Packing: off; packing keeps pallet labels in
  Packing. New invoice uses the existing Invoices area.

### B9. Checks before printing (Part 8)

Warnings only, above the list and inside each package's preview (on screen,
never printed): party with no contact or address on a document it gets;
location with zero boxes on a document; pallet with no ship date or no
route; hauled pallets with no draft Charges invoice; prices not confirmed
for a customer (the existing price checks); invoice to a non-bill-to party;
invoice product name different from the box's product (Mixed Shanks vs
Front Shanks); billed weight different from box weight (information, e.g.
ground lamb by the pack). Plus today's "scans not uploaded" and "boxes on no
pallet" checks. Pure functions with tests.

### B10. Test on week 3005 (Part 9)

1. Set up the starting routes (by the migration, after your OK on Q1) and
   set week 3005's three pallets to ship Tue Dec 1 (a data change on an open
   week: asked first).
2. Generate every package; compare: Plymouth BOL 2 pallets, 100 cases,
   2,299.15 lb (P1 49 / 1,140.00, P2 51 / 1,159.15); Corfini BOL 1 pallet,
   5 cases, 138.65 lb; packing lists against box weights per store
   (Kirkland 5 boxes, 134.10 lb); 19 product invoices totaling $24,397.77,
   unchanged.
3. Draft Charges invoice to Windy River Livestock dated 12/1/26: Freight /
   hauling, 2 pallets × $100.00 = $200.00. P&L for the week of Nov 30
   before and after (see B6 timing).
4. Automated check that no document except invoices contains a price.
5. No finalizing, no email.

### B11. Stages (stop for review after each)

1. **Parties and routes**: migration, Setup > Routes (drag and drop), week
   changes on Pallets, scanning keyed by route, default ship dates, FK
   check in the browser.
2. **Documents**: Setup > Documents, BOL, packing list, pallet label
   additions, who-gets-what, checks.
3. **Charges invoices**: charge types, New invoice, hauled pallets, P&L
   mapping, Part 6 invoice fields.
4. **Print center**: Office > Shipping documents, PDF packages, saved
   copies, Print all.
5. **Week 3005 test** and report. Then the cleanup migration (drop
   `consolidation_points`, `ships_to_point_id`, old `app_settings` columns)
   only after you've reviewed it live.

Each migration gets a revert file in `supabase/rollback`, RLS and policies
in the same migration, the PGlite harness run, and a backup of the touched
tables before it's applied. Migrations are applied only with your OK, before
pushing code.

---

## C0. Lucas's answers (12/2/26)

- Q1, Q2: go ahead with stage 1 as planned (starting routes and parties
  editable in Setup > Routes).
- Q3: undecided; Lucas will look later. Stage 1 doesn't change which
  locations a freight category covers: the P&L stays as it is.
- Q4: a draft Charges invoice counts as projected income on the Weekly P&L
  (unlike a draft sale).
- Q7: Windy River's pallets rode UVL's truck. The hauling counts as income,
  even though in effect it lowers transportation cost.
- Q9: asked whether pdf-lib is a problem (answered in chat: no; the cost is
  extra build time, since each layout is drawn twice).
- Q10: agreed: Accountant changes, Operations lead views, Packing off.

### Lucas's answers (12/8/26), to the questions in C

- Q1: yes, the starting routes as built.
- Q2: yes, a party for every active top-level customer plus Windy River;
  "PCC Community Markets" is fine, adjust later if needed.
- Q3: Lucas wants to simplify and not tie freight to the route. Freight
  coverage stays in P&L Setup (each freight category's locations), as
  today. The route does not change the P&L.
- Q4: Other-income charges count in Marketing's percent base. A draft
  Charges invoice counts as projected income. (The charge-type mapping
  was not questioned; starting list as in B6.)
- Q5: yes: 3005-WIND, then 3005-WIND-C2, -C3.
- Q6: asked for a recommendation: read the store number from the location
  name ("#10 Issaquah" -> 10), as built in stage A. No new field unless a
  location without a number in its name needs one.
- Q7: hauling for others is income only: UVL drove them. If they need
  another carrier, that is theirs; hauled pallets add no freight cost.
- Q8: pallet labels must print on their own (left at the plant on
  Monday), and the whole set for Plymouth and other shippers must print
  later. Keep Reports > Shipping's pallet labels; the print center makes
  the full set per party.
- Q9: pdf-lib is fine.
- Q10: yes (as above).
- Q11: leave Adele's phone and email for Lucas to type in the app (Setup >
  Routes > Paperwork contacts); don't fill from her user record.

## C. Questions for Lucas

- **Q1. Starting routes**: OK as in B2? Plymouth's route includes Key City
  and Port Townsend on the Heritage and Peterson legs (today those freight
  categories cover PCC only). Corfini's carrier leg has no freight rate.
- **Q2. Parties for customers**: make a party for every active top-level
  customer (Emerson, Key City, McClendons, Newport Ave, PCC, Port Townsend,
  Seven Feathers) plus Windy River, and inactive ones only when needed? PCC's
  party name: "PCC Community Markets"?
- **Q3. Freight coverage from the route**: OK that a leg's freight category
  takes its locations from the route (one source), and per-delivery freight
  waits until a leg needs it?
- **Q4. Charge types and P&L**: OK with the starting list and mapping
  (Freight / hauling and Delivery charge → freight income; Storage and
  Other → other income)? Should Other-income charges count in Marketing's
  percent base? Should a **draft** Charges invoice count as projected income
  (unlike a draft sale), or only once finalized?
- **Q5. Second invoice numbering**: 3005-WIND, then 3005-WIND-C2, -C3?
- **Q6. Store number**: read it from the location name (#10 Issaquah) as
  today, or add a separate Store number field?
- **Q7. Windy River's pallets**: how did they travel on 12/1 (Plymouth route,
  Peterson only, UVL's truck)? And should hauled pallets add to UVL's
  freight cost on the P&L (e.g. Peterson's $100/pallet for them)?
- **Q8. Reports > Shipping**: keep the old pallet labels and manifests
  there, or only link to the print center? (Cross dock sheets go.)
- **Q9. PDFs**: OK to draw them with pdf-lib (B8)?
- **Q10. Who**: the prompt says "Office and admin". In the app, "office" is
  the Operations lead (no money screens) and invoices belong to the
  Accountant role. Today everyone is an Admin, so nobody's access changes
  either way. Accountant = Change and Operations lead = View, as in B8?
- **Q11. Adele's contact**: fill her phone and email on the paperwork from
  her user record, or leave them for you to type?
