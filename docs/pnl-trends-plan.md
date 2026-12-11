# P&L Trends: plan (for Lucas's OK, 12/10/26)

Nothing is built yet. Everything below was checked against the code and the live database (read-only queries, 12/10/26).

## A. Where the request doesn't match the app

1. **Everyone is an Admin today**: Adele, Chris, Eric, Kathy, Lucas and Raven, all `admin`, all active. Chris has old per-person overrides, but they're ignored because he's an admin. **No Packing user exists**, so test 1 needs a test Packing account. I'd make one (`trends-test-packing`) and turn it off afterwards. OK?
2. **An owner list already exists.** It's `pnl_owners` (11/21/26), under Setup > P&L Setup > Owners. Kathy is on it and linked to her login. Eric is on it but **not linked** to his login (he has had one since). Lucas is not on it. It decides who can mark a week "Reviewed by me" (`is_pnl_owner()`), and any admin can edit it today. The request says to add a separate `is_owner` flag, set only for Lucas, with Kathy not an owner yet. That conflicts with the existing list, where Kathy is already an owner. **Decision needed (Q1).**
3. **There's no month rollup.** The weekly P&L only works one week at a time. I'll add the rollup: a week belongs to the month, quarter and year of its packing Monday.
4. **There's no `ai_owner` reader and no `lib/ai/calculations-owner.md`.** Ask uses one Postgres reader per app role (`ai_reader_admin`, `_billing`, `_packing`, …), and it picks the reader from the person's role. Owners are admins, so today they share `ai_reader_admin`. Your 11/22 decision was "owners = all admins, no separate owner level". Section F says how I'd add the owner level.
5. **There's no phone agent in this repo.** Ask has browser Talk and Read out loud, and that's all. Trends access will apply to Ask, including spoken questions. An outside phone agent (ElevenLabs?) isn't something I can see or change from here. If one exists, tell me where it gets its data.
6. **No week has ever been Reviewed or Closed.** All 13 weeks from 10/5 to 12/28 are Open, and `pnl_week_reviews` is empty. As written, that means every point would be a draft, and with Open weeks left out of the average, no normal range would ever form and nothing would be flagged. **Decision needed (Q4).**
7. **Expense categories have changed** since the request's list. The real groups are Cost of product, Delivery and Operating. The mapping to the waterfall bars is in section E.
8. **"Pulls and extra charges like tongues":** I found no separate expense line for these. Mohawk's carcass charges (`carcass_charges`) are billed *to customers* on invoices, so they're income. Mohawk's own bill to UVL is entered in "Processing, Mohawk" (method: entered). So bar 6 = Processing, Mohawk. If pulls or tongues are entered somewhere else, tell me where.
9. **There are two "product category" lists** (Q5):
   - products' `group_name`: Byproducts, Ground and trim, Legs, Loins and chops, Other, Racks, Shanks, Shoulders, Whole lambs.
   - Box label categories: Legs, Shoulders, Loins, Shanks, Trim, Misc.
10. **`deleted_records` only allows `entity_type = 'box'`**, and `restore_deleted_record()` only knows boxes. Notes need `'pl_note'` added to that check, plus a delete function and a restore path for notes. That's additive, but it touches the 12/7 table's check constraint.

## B. Who sees what today (unchanged by this work)

- **Weekly P&L** (permission area `pnl`): admins always, which is all 6 users. Accountant (`billing`) gets View by default. Operations lead, Packing and Viewer are Off, and nobody has a per-person override on `pnl`. Its tables follow `can_view('pnl')` / `can_change('pnl')`.
- **P&L Setup**: admins only (`is_admin()`), under "Owner setup".
- **Ask**: Admin, Accountant and Packing (`ASK_ROLES`). The P&L notes in its data guide go only to readers that can read the P&L views.

Trends will **not** follow the `pnl` area. An Accountant with P&L View won't get Trends. Only `can_view_pl_trends()` decides.

## C. Access: one check

**Database (one migration, RLS on everything new, revert file in `supabase/rollback`):**

- **Owner flag.** It depends on Q1:
  - (a) Reuse `pnl_owners`. Being linked on that list is the owner flag. The Users screen shows it as an "Owner" checkbox. Lucas gets linked. Writes to `pnl_owners` tighten to owners only. That changes who can edit the Owners list, which is now any admin.
  - (b) Add a new `profiles.is_owner` that is separate from the review list. Then there are two owner ideas, and Kathy can review weeks but not be an "owner".

  I recommend (a): one meaning of "owner". In that case, test 4 reads: Chris loses Trends; Kathy keeps it because she's already an owner.
- **Changing the flag.** `set_owner(p_user uuid, p_owner boolean)` is security definer. It refuses unless the caller is an owner and active. It also refuses to remove the last owner. Every change goes in `audit_log`, as a "P&L Trends access" entry in the P&L activity. The table gets no direct insert or update policy for anyone, so Chris can't set it through the UI, the API (PostgREST) or SQL as `authenticated`. The migration seeds Lucas, since someone has to be the first owner.
- **The setting.** `pl_trends_settings` is a one-row table: `access` ('admins' | 'owners', default 'admins'), `outlier_window` (8), `outlier_band` (1.5). Only `set_pl_trends_setting()` writes it. It is owner-only for `access` and admin-only for window and band; tell me if window and band should be owner-only too. Each change is logged.
- **`can_view_pl_trends()`** is security definer, stable and uses the signed-in session. It is true when the person is active and either:
  - the setting is 'admins' and they're an admin, or
  - the setting is 'owners' and they're an owner.

  It is the only place that decides access. Every new table and view's RLS, every new function, the page, the API route and Ask call it.
- **Preview as non-owner admin.** I recommend a **session-only toggle on the Trends page, for owners only**. It sets a cookie that the server reads, and the page, the API and Ask then answer as `can_view_pl_trends_as(preview := true)`: "an admin who isn't an owner, under Owners only". You'd see "Not available for your account" and Ask would decline, exactly as Chris would. Nobody's real access or the setting changes. A banner shows "Previewing as a non-owner admin · Stop" so you can't get stuck. A better-sounding option, a real test login, needs a second account and isn't what Chris sees until the switch. I'd still do both for test 3: the preview, then the test Packing account for test 1.

**App:**

- The nav item "Trends" (More > P&L Trends, next to Weekly P&L) shows only when `can_view_pl_trends()` is true. It is read once per page load, with the profile.
- `/pnl/trends` checks on the server. Without access it shows only "Not available for your account."
- `/api/pnl-trends/*` route handlers use the person's Supabase session (not the service role) and check first. RLS still protects the data on its own.
- Users screen: an "Owner" checkbox column, which only owners can see.
- P&L Setup: a "Who can see P&L Trends: Admins / Owners only" control, which only owners see. Window and band settings sit next to it.

## D. Numbers: the same math as the weekly P&L

- **One loader.** `loadWeek()` + `weekPnl()` + `pnlChecks()` (now inside the client hook `usePnlWeek.ts`) move to a shared, client-agnostic `lib/pnl/weekResult.ts`. The weekly P&L page and Trends both call it, so the weekly page's behaviour doesn't change; only where the code sits. A **closed** week uses its saved snapshot, exactly as the weekly page does.
- **Trend figures per week** are a pure function, `lib/calc/pnlTrends.ts`, over `WeekPnl`:
  - income, total expense, net;
  - net with and without freezer (`freezerCents`);
  - lambs (`head`, from the carcass weights);
  - carcass lb;
  - each bar's line totals;
  - status (Open / Reviewed / Closed: same rule as `WeekStatus`);
  - draft (Open, or any completeness check failing);
  - INV#.

  Rollups to month, quarter and year add up the weeks' cents, then divide for per lamb and per lb. They never average the averages.
- **Cache (for speed and for Ask): `pnl_week_summaries`.** It has one row per week: the figures above as numbers and jsonb, `computed_at`, and `source` ('closed snapshot' | 'live').
  - The server fills it from the shared loader whenever Trends or the weekly P&L computes a week, and when a week is closed.
  - Trends recomputes Open weeks every load. There are only a few, since closed weeks are frozen, so it stays fresh without triggers on 23 tables.
  - Ask reads it and is told "as of `computed_at`; Open weeks are drafts".
  - A test compares it with the weekly P&L to the cent.

  If you'd rather have triggers mark a week stale on any entry, adjustment, invoice, freezer move or status change, that's doable. It means touching 23 existing tables, so I'd avoid it.
- **Speed.** Two years is about 104 weeks. Closed weeks are one snapshot read each; Open weeks are computed live in parallel, on the server, in one request. That should be well under 2 s. I'll time it with all current weeks plus 104 generated weeks on the PGlite harness.
- **Periods with no lambs:** per-lamb figures show "no lambs".
- **No INV#:** 10/5, 10/12, 11/23 (no processing) and 12/28 still show, labeled by date.

## E. Waterfall: prior net → this net

Notation:
- P = prior period, T = this period.
- h = lambs.
- For each line L: income lines count +, expense lines −.

**Bar 1, Volume** = (h_T − h_P) × (Net_P ÷ h_P): the change in lambs × prior net per lamb.

**Bars 2 to 9** each show **the change in their lines beyond what volume alone would have done**:

  bar = (L_T − L_P) − (h_T − h_P) × (L_P ÷ h_P), summed over the bar's lines.

The volume parts of all the lines add up to exactly bar 1, because the lines add up to net. So **bars 1 to 9 sum to Net_T − Net_P exactly**. In cents, each of bars 2 to 9 is rounded half up. Volume is then *defined* as the remainder, so the bars add up to the cent. It differs from the formula above by at most a few cents of rounding.

| # | Bar | Lines (real categories) |
|---|---|---|
| 1 | Volume | as above |
| 2 | Sales price and mix | Sales (finalized + packed invoice income, less freight income) + Other income entered by hand (`pnl_income`) |
| 3 | Freezer (net) | Into freezer − Out of freezer, with their adjustments |
| 4 | Other income | Freight income + one-off income lines |
| 5 | Producer pay | "Producer pay" (weigh sheets) |
| 6 | Processing | "Processing, Mohawk" |
| 7 | Delivery | every Delivery-group category: truck fuel, maintenance, insurance, depreciation, repairs, driver pay, SAIF, FICA, the three Freight lines, other carriers |
| 8 | Operating | Marketing, ALB/OSC assessments, Labor other, Supplies, Other |
| 9 | Adjustments | every adjustment (not voided) on any line, plus one-off expense lines. Bars 2 to 8 use their lines *before* adjustments, so a correction never hides in a category. |

Two more rules:
- **The prior period has no lambs** (or this one doesn't): there's no volume bar (0), and bars 2 to 9 are the plain changes.
- **Either period's net isn't worked out yet** (no income, or no carcass weights): there's no waterfall, and it says why, as the weekly P&L does.

**Sentences ("What moved most")** take the three largest bars by size. They state the line's plain change and give the volume part when it's big. For example: "Producer pay was up $2,140, mostly because 22 more lambs were killed." The ranking uses the bars, so it matches the waterfall.

**Breakdown filter** (clicking a customer or category): only bars 1 and 2 and the sales lines in the table filter. The other bars grey out with "not split by customer".

## F. Ask assistant: switching without a redeploy

- **New reader `ai_reader_owner`.** It has the admin reader's grants plus the trend views. You set its password and add `AI_DB_URL_OWNER` in Vercel **once, before any switch**. That needs one deploy now, not at switch time. `/api/ask` uses it when the person is an owner and not previewing.
- **New views:** `ai.pnl_week_trends` (from `pnl_week_summaries`) and `ai.pnl_trend_notes`. Two locks:
  - **Grants.** `ai_reader_owner` always has them. `ai_reader_admin` has them only while the setting is 'admins'. `set_pl_trends_setting()` runs the `GRANT` or `REVOKE` in the same transaction as the change.
  - **Filter.** Each view's `where` also checks the setting and `current_user`. The Ask SQL check already blocks setting functions, so the model can't get around it.
- **Preview.** `/api/ask` uses the admin reader with a transaction-local `uvl.trends_preview = on`, which the views treat as 'owners'.
- **Data guide.** A "How the app works out P&L trends" section in `lib/ai/data-guide.md` lists `needs: ai.pnl_week_trends`. The existing `needs` mechanism already sends it only to readers that can read that view. If you want the separate file you named, I'll put this in `lib/ai/calculations-owner.md` and have `guide.ts` include it on the same rule.
- **Without access**, Ask declines with no numbers: "Profit trends aren't available for your account."
- **Packing, Accountant, Operations lead, Viewer:** never.

## G. Notes

- **Table `pl_notes`:**
  - `week_id`;
  - text;
  - category (Price change, Kill volume, Freezer, Customer, Cost change, Correction, Other);
  - `created_by`, `created_by_name`, `created_at`, `updated_at`;
  - optional `adjustment_id` and `audit_id`. These are plain uuids with **no foreign keys**, per the second-FK outage lesson.
- **RLS:** read and insert when `can_view_pl_trends()`; update only by the author (and still with access).
- **Delete:** no delete policy. Deleting goes through `delete_pl_note(p_id, p_reason)`, which writes the `deleted_records` snapshot first (`entity_type 'pl_note'`). Restore uses the same `restore_deleted_record()`, extended for `pl_notes`. Every change goes through `audit_row` and shows in the activity log.
- **On the chart:**
  - Markers sit at the note's week, and carry into its month, quarter and year.
  - Notes appear in the driver view.
  - A faint-markers toggle (off by default) shows adjustment reasons and reopen reasons from `pnl_adjustments` and `pnl_week_events`.

## H. Screens (match the app's styling)

- **Default:**
  - Net profit per lamb, last 13 weeks, with the band in wool grey, net in forest green and outliers in barn red.
  - Below it, the three sentences.
  - Then "N of 13 weeks are still drafts", linking to those weeks' Weekly P&L.
  - Then "More detail".
- **More detail:**
  - Period: Week / Month / Quarter / Year, defaulting to 13 / 12 / 8 / all.
  - Measure: Totals / Per lamb / Per carcass lb.
  - Lamb bars overlay.
  - Freezer on/off (default on = income includes net freezer change).
  - The outlier list, the breakdowns (by customer, top 6 + Other, PCC as one segment with its stores on drill-in; by category, with $ / lb / $ per lb; price vs volume), and notes.
- **Choices remembered per user** in a small `pl_trends_prefs` table (RLS: your own row), so they follow Kathy from phone to tablet.
- **Driver view:**
  - A waterfall, with a horizontal bar list on phones.
  - Compare to the prior period, or the same period last year when it exists.
  - A line table sorted by the largest change. Each number links to `/pnl/detail` for those weeks. The detail report takes one week today; I'll let it take a week range.
  - Notes and the sentences.
- **Charts:** hand-written SVG, so no new chart library. Tell me if you'd rather have one.
- **Print / PDF** goes through the existing print page pattern. **CSV** has one row per period with every line.

## I. Tests

- **Vitest:**
  - rollups (each week in exactly one month, quarter and year; month = sum of its weeks);
  - waterfall sums exactly (including no-lamb and missing-net cases);
  - outliers (window and band from settings, at least 4 prior, Open weeks excluded);
  - freezer on and off;
  - the sentences.
- **Database tests (PGlite harness):**
  - `can_view_pl_trends()` under both settings;
  - Packing, and admin under Owners only, get nothing from the tables, views and functions;
  - Chris can't `set_owner` himself or insert into the owner table;
  - only an owner changes the setting, and it's logged;
  - the Ask readers' grants follow the setting;
  - the preview flag;
  - a note delete writes a snapshot.
- **Live, after you OK the push:**
  - your tests 1 to 10;
  - INV 3004, 3005 and 3006 on both pages, side by side to the cent;
  - the 3006-vs-3005 bars.

## J. Order of work (stop after each for review, as usual)

1. Migration (access, the setting, the owner flag, summaries, notes, prefs, Ask views) and database tests. The shared week loader, with the weekly P&L checked unchanged.
2. Calculation: figures, rollups, outliers, waterfall, sentences, all with tests.
3. Default view, More detail, and the driver view.
4. Breakdowns, notes, print, CSV, Ask, and the SPEC.md update.

## Questions

- **Q1 Owners.** (a) Reuse the existing Owners list, with Lucas added and Kathy staying an owner; or (b) a new separate flag, set only for Lucas? I recommend (a). With (a), should Eric's entry be linked to his login now?
- **Q2 Owner list edits.** Who can edit it with (a): owners only (my recommendation, and what you asked for), instead of any admin as today?
- **Q3 Window and band settings.** Can any admin change them, or only owners?
- **Q4 Drafts.** No week has been reviewed or closed yet. Should the outlier average use **Reviewed or Closed** weeks only, as asked (then no flags until weeks get reviewed); or include Open weeks with no completeness warnings? I'd keep it as asked and put a line on the page: "Outliers start once 4 weeks are reviewed or closed."
- **Q5 Product category.** Use products' `group_name` (9 groups) or the box label categories (6)?
- **Q6 One-off expense lines.** Put them in bar 9, Adjustments (my recommendation), or bar 8, Operating?

## Decisions (Lucas, 12/10/26)

- **Q1:** reuse the existing Owners list (`pnl_owners`). Lucas is added and linked. Kathy stays an owner, so under Owners only, Kathy keeps Trends and Chris loses it. Eric's entry stays unlinked until Lucas says so.
- **Q2:** only owners can add, change or remove owners, from now on. Admins who aren't owners can still read the list.
- **Q3:** anyone who can see Trends can change the outlier window and band (admins, for now). Only an owner can change "Who can see P&L Trends".
- **Q4:** the outlier average uses draft weeks too. Open weeks, and weeks with completeness warnings, still show as drafts on the chart, but they count toward the normal range.
- **Q5:** stacked by the 9 product groups (`products.group_name`). Clicking a group drills into its products, the same way PCC drills into its stores. Doing it by product directly would mean 60+ segments, too many to read.
- **Q6:** one-off expense lines go in bar 9, Adjustments.

## Stage 2 notes (12/10/26)

- **Weeks with no net yet** (no carcass weights, or no income) are left out of their month's, quarter's and year's totals. They are listed by name, and the period shows as a draft. One unfinished week doesn't blank a whole month. Today that's Oct 5, Oct 12, Oct 19 (INV 3000), Nov 23 and Dec 14.
- **Sentences** say the line's change and how much of it is beyond what the change in lambs explains. That beyond-lambs part is the bar, and the reason the line is in the top three. Example: "Producer pay was up $11,916, $913 more than expected with 29 more lambs." When all of it comes from the lambs: "… because 22 more lambs were killed."
- **Outliers** use the sample standard deviation (n − 1) of up to the last N prior periods that have a value.
- **Bars by category group:**
  - Cost of product: weigh-sheet categories are Producer pay; all others are Processing.
  - Delivery group: Delivery.
  - Operating group: Operating.

  This goes by group and method, not by name, so a renamed category stays in its bar.
