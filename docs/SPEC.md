# Umpqua Valley Lamb Orders App: Build Specification

Version 1, October 2026. Prepared for Claude Code.

## 1. Purpose and users

Umpqua Valley Lamb (UVL) sells pasture-raised lamb to grocery stores, butcher shops, restaurants, and distributors, plus half and whole lambs to households. Each week:

1. Kathy phones each customer and records what they want.
2. She works out how many lambs are needed, and of what size, and tells the producer.
3. She builds a cut sheet that tells the meat plant (Mohawk) exactly how to cut every lamb, organized in "sets." She usually hand-delivers it on paper.
4. At the plant, Chris packs each customer's order onto pallets and confirms what was packed.

Users and roles:

| Role | Who | Can do |
|---|---|---|
| `admin` | Kathy, Eric (owners), Lucas (builder) | Everything, including managing users and settings |
| `office` | Anyone taking orders | Everything except managing users and app settings |
| `packing` | Chris | Packing screen only. Reads orders, products, customer names. Writes packing records |

Kathy prefers paper and is learning. Chris will use a tablet at the plant. Design for large tap targets, one task per screen, plain words, and undo for every destructive or quick action.

Expected volume: about 70 lambs per week, 20 to 60 customers including individual store locations, one cut sheet per week.

## 2. Authentication and sessions

Requirements:

- Login is required for every page except the login page.
- No public sign-up. Admins create accounts from a Users screen.
- Login method: email and password. Large fields, a "show password" toggle, and a clear error message. Admins can set or reset a user's password from the Users screen (server action using the service role key).
- **Once logged in, a person stays logged in for the rest of the day.** They are signed out at 3:00 AM Pacific the following morning, then log in once again. Nobody should be logged out in the middle of the work day.

Implementation:

- Use `@supabase/ssr` with cookie storage and Next.js middleware that refreshes the session on every request, following Supabase's current Next.js guide.
- Store the time of each successful login in `profiles.last_login_at` (set in the login server action).
- In middleware, after confirming the Supabase session, sign the user out if `last_login_at` is before the most recent 3:00 AM `America/Los_Angeles`. Redirect to `/login` with a friendly message: "Good morning. Please log in for today."
- Supabase dashboard settings (Lucas will set these; document them in the README): Auth, Sessions, "Time-box user sessions" = 36 hours as a safety net. Leave "Inactivity timeout" off. Leave "Single session per user" off, because people will use both a phone and a tablet.
- Make the 3:00 AM cutoff a single constant in `lib/auth/session.ts` so it is easy to change.
- Deactivated users (`profiles.active = false`) are signed out by middleware and cannot log in.

## 2.1 Hosting, domain, and moving it later

- For now the app runs at `https://uvl.nelsonstrategygroup.com`, hosted under Nelson Strategy Group's Vercel and Supabase accounts. It will later move to a domain and accounts owned by Umpqua Valley Lamb.
- Never hard-code the domain. Read it from `NEXT_PUBLIC_SITE_URL`. All links, redirects, the web manifest, and email links use that variable.
- Keep every piece of configuration in environment variables and every database change in `supabase/migrations`, so a fresh Supabase project can be built from the repo alone and loaded from a data export.
- The README must include a "Moving to new accounts" section: transfer the Vercel project, transfer the Supabase project to another organization (or create a new project, run the migrations, and import the CSV export), update environment variables, update Supabase Auth URL settings, and point the new domain.
- The app shows Umpqua Valley Lamb branding only. Nothing in the interface depends on the hosting domain.
- Supabase Auth URL settings (Lucas sets these, and the README documents them): Site URL `https://uvl.nelsonstrategygroup.com`; Redirect URLs include that address plus `http://localhost:3000` for development.

## 3. Visual design

Match `reference/demo-prototype.html`:

- Fonts: Fraunces (headings), Work Sans (body), from Google Fonts via `next/font`.
- Colors: forest `#3B5E27`, linen background `#F1EFE3`, paper `#FBFAF4`, field `#E8EAE0`, wool `#DDD9C9`, wool dark `#8C8672`, barn red `#7A3327`. Include the prototype's dark mode tokens.
- Mobile first. Bottom navigation on phones, top tabs on wider screens.
- Minimum tap target 44px; primary action buttons 56 to 60px tall on Calls and Packing.
- Quick actions that can't be put back another way (no order this week, same as last week on the order screen, deleting a set, line, freezer entry or contact entry, filling a set, copying or starting a cut sheet, finishing a goal, marking a half or whole filled, a follow-up done) show a toast with an Undo button for 30 seconds, with a ✕ to close it. Actions you can simply change back (a status, a weight on Packing) show a plain message (Lucas, 10/22/26).
- A per-device "Larger text" setting stored in `localStorage`.
- Installable as a home screen app: web manifest, icons (use a sheep or "UV" mark in forest green), `display: standalone`, theme color forest green.

## 4. Data model

Create these tables with Supabase migrations. Use `uuid` primary keys with `gen_random_uuid()` unless noted. Every table has `created_at timestamptz default now()` and `updated_at timestamptz` maintained by trigger. Enable RLS on every table.

### 4.1 People and settings

- `profiles`: `id uuid` (PK, references `auth.users`), `display_name text`, `role text check in ('admin','office','packing')`, `active boolean default true`, `last_login_at timestamptz`.
- `app_settings`: single row. `processor_name text default 'Mohawk'`, `processor_email text`, `standing_instructions text` (printed on every cut sheet), `company_name text default 'Umpqua Valley Lamb'`.

### 4.2 Catalog

- `parts`: `id text` PK (`leg`, `shoulder`, `rack`, `loin`, `fshank`, `hshank`, `neck`, `trim`, `denver`, and any added in Setup), `name`, `per_lamb numeric`, `unit text` (`each` or `lb`), `balance_check boolean` (counts in set and half/whole balance), `drives_count boolean` (false for byproducts such as neck, trim, Denver ribs: tracked per lamb but never set the lamb count; hind shank starts false until Kathy confirms), `confirmed boolean`, `source_note text`, `sort int`, `made_from text` (references `parts`: the part this one is cut from; rack and short loin are cut from `wholeloin`, one of each per whole loin; a part cut from another never sets the lamb count). Since 10/15/26 one lamb gives 2 legs, 2 shoulders, 2 whole loins (`wholeloin`), 2 front shanks; only legs, shoulders and whole loins set the count.
- `cut_specs`: Mohawk's instruction lines. `id text` PK, `text text` (exact wording printed on the cut sheet), `use_type text` (see 6.3), `active boolean`, `sort int`.
- `products`: customer products (change requests 10/2026): what customers order, in their words. `id text` PK, `name` (the name customers see), `short_name`, `unit` (`each`, `pack`, `lb`, `case`; old rows may have `leg`, `loin`, `lamb`), `alt_unit` (a second unit it may be ordered in, or null), `lb_per_unit` (about how much one unit weighs, to turn pounds into pieces), `pieces_per_pack`, `order_step` (Le Trim: 10), `billed_by_weight`, `counts_toward_lambs`, `not_lamb` (pepper sticks), `group_name` (free text), `fresh_only`, `active`, `confirmed` (false = listed under Needs checking in Setup), `sort`, `note` (shown behind an info button on the order screen), `per_box` (how many fit in a box; products never share a box), `fill_note` (when set, Kathy fills it from extras, e.g. Le Trim: it takes nothing from the balance and is listed on its own with this note), `carcass` (an uncut carcass lamb: uses no parts, adds one lamb on top of the lambs for parts). `cut_spec_id` is the old single link, replaced by `product_cut_specs`. The 36 original products (copies of Mohawk lines) are turned off and kept for history; the starting list comes from `seed_customer_products()`.
- `product_cut_specs`: `product_id`, `cut_spec_id`, `units_per_cut` (how much of the product's unit one Mohawk line gives: Chops 2.5 lb per short loin), `sort`. A product can link to several Mohawk lines. Mohawk wording appears only on the cut sheet.
- `product_part_uses`: `product_id`, `part_id`, `qty numeric`. PK (`product_id`, `part_id`). How much of each part one unit consumes (Chops: 0.4 short loin per lb). Setup lets it be entered either way round.
- `size_classes`: `id text` PK (`XL`, `Large`, `Medium`, `Small`, `XS`), `label`, `weight_range`, `sort`.

Seed all of the above from `reference/seed-data.json`. When a user adds a new cut spec from the cut sheet screen, also create a matching product (same text, `cut_spec_id` set, part uses derived from `use_type`), as the prototype's `newSpec` does.

### 4.3 Customers and CRM

- `customers`: `name`, `type` (Retail, Wholesale, Restaurant, Distributor, Other), `call_day` (weekday name or null), `notes text` (standing notes), `active boolean`, `parent_customer_id uuid` nullable self-reference. A parent such as "PCC Community Markets" has child locations (each PCC store), and each location places its own order.
- `customer_contacts`: `customer_id`, `name`, `roles text[]` (any of orders, receiving, billing; checkboxes), `phone`, `email`, `sort`. `customers.bills_for_locations` marks a parent that pays for its locations.
- `contact_log`: `customer_id`, `kind` (`call`, `email`, `visit`, `note`), `summary text`, `follow_up_date date`, `follow_up_note text`, `follow_up_done boolean default false`, `created_by uuid`. Only the author can edit an entry. Every edit is preserved in the audit log (4.7). No one can hard-delete; "delete" sets `deleted_at` and hides the entry.

### 4.4 Weekly orders and packing

- `weeks`: `id date` PK (the packing Monday; the order week runs Thursday through Wednesday around it: orders Thursday, Mohawk processes and staff pack Monday, invoices Tuesday, ships Tuesday or Wednesday (Thursday before 10/2026); Lucas, 10/20/26), `process_date date`, `producer text`, `lamb_override int` nullable, `notes text`.
- `orders`: `week_id`, `customer_id`, `status` (`todo`, `ordered`, `none`, `callback`), `notes text`. Unique (`week_id`, `customer_id`).
- `order_lines`: `order_id`, `product_id`, `qty numeric check (qty > 0)`, `unit` (null = the product's unit; set when taken in its other unit, for example a BLS Shoulder in pounds). PK (`order_id`, `product_id`). Delete the row when qty becomes 0.
- `packing_lines`: `order_id`, `product_id`, `packed_qty numeric`, `packed_by uuid`, `packed_at timestamptz`. PK (`order_id`, `product_id`).
- `packing_orders`: `order_id` PK, `boxes int`, `pallet text`, `updated_by uuid`.

### 4.5 Cut sheet

- `cut_sheets`: `week_id date` PK, `inv_number text`, `notes text` (the pink "UVL Notes" box), `pulled_large int`, `pulled_medium int`, `pulled_small int`, `sent_at timestamptz`, `sent_hash text`, `sent_by uuid`.
- `cut_sheet_banners`: `week_id`, `text`, `sort`. This week's top-of-sheet instructions.
- `saving_goals`: `text`, `active boolean`. Ongoing collection goals (bones, bellies, necks) that print at the top of every week's sheet until marked finished.
- `cut_sets`: `week_id`, `name`, `lambs int`, `size_class_id`, `headline text` (the yellow bar), `sort int`, `filled_week date` (set when lines were added from orders this week).
- `cut_set_lines`: `set_id`, `kind` (`line` or `note`), `cut_spec_id` (null for notes), `qty numeric` nullable, `text` (notes only), `side_note text`, `highlight` (null, `yellow`, `blue`, `green`), `shank_on boolean default false`, `sort int`.
- `cut_set_customers`: `set_id`, `customer_id`. Which customers a set is for.

### 4.6 Half and whole lambs, freezer

- `half_whole_orders`: `customer_name`, `phone`, `size` (`half`, `whole`), `status` (`pending`, `filled`, `cancelled`), `need_by date`, `notes`, `created_by`.
- `half_whole_choices`: `order_id`, `part_id`, `slot int`, `product_id`. One row per slot (a whole lamb has 2 leg slots, 2 shoulder slots, and so on).
- `freezer_log`: `entry_date date`, `product_id`, `qty numeric` (positive in, negative out), `note`, `created_by`.

### 4.7 Audit

- `audit_log`: `table_name`, `row_id text`, `action` (`insert`, `update`, `delete`), `old_data jsonb`, `new_data jsonb`, `user_id uuid`, `at timestamptz`. Populate with a trigger on every business table. Readable by admins only. This is the company's record of who changed what; the owners care about this.
- `source` (11/10/26): which screen or action made the change, in plain words ("scan", "scan (store picked first)", "weigh panel (Packing)", "type in from paper", "moved to another pallet (Scan boxes)", "put on pallet (Pallets)", "give to (Pallets)", "weight changed", "correct, ship it (Packing)", "lot changed (admin, Scan boxes)"). The app sends it with each write as the `x-uvl-action` request header; a database function can set `uvl.source` instead. Blank before 11/10/26 and when none is given.

### 4.8 Row Level Security

- A helper SQL function `app_role()` returns the current user's role from `profiles`, or null if inactive.
- `admin` and `office`: full read and write on business tables. Only `admin` can write `profiles` and `app_settings`.
- `packing`: read `orders`, `order_lines`, `products`, `weeks`, and `customers` (all columns are fine for now); read and write `packing_lines` and `packing_orders`. No access to anything else.
- `contact_log`: update allowed only where `created_by = auth.uid()`.
- Write a SQL test or script that proves a `packing` user cannot read `contact_log` or write `order_lines`.

### 4.9 Realtime

Enable Supabase Realtime on `orders`, `order_lines`, `packing_lines`, `packing_orders`, `cut_sets`, `cut_set_lines`, `cut_sheets`. When Kathy enters an order on one device, Chris's packing screen updates within a couple of seconds, and vice versa.

## 5. Screens

Port each screen from the prototype. Navigation by role:

- `admin`, `office` (change request 10/21/26, stage 2): the phone bottom bar is Week, Calls, Orders, Packing, More. More lists, in order: Cut sheet, Print and download, Half and whole, Freezer, Customers, Setup, Users (admin). Wide screens show the same order across the top.
- `packing`: Packing only, with no other navigation.
- The button at the top right is "My account": larger text, How to use this, change password, log out. It is separate from Setup.

A week picker appears on Calls, This week, Orders, Cut sheet, Packing, and the Box Label Report. Default to the current week. It is one line (change request 10/21/26): "‹ Week of Oct 19 · Inv 3000 ›", leaving out the invoice part when the week's cut sheet has no INV#. On another week, a small "Back to this week" chip sits next to it. The schedule (the week's days on wide screens; "Orders Thu · Pack Mon · Invoice Tue · Ships Tue or Wed" on phones) shows only on This week.

**Which week is "now"** (Kathy, 10/21/26): an order week runs Thursday through Wednesday and is named by its packing Monday. The current week switches at 12:00 AM Thursday, Pacific time: Thu Oct 15 through Wed Oct 21 is "Packing Mon Oct 19" (orders Thu Oct 15, pack Mon Oct 19, invoice Tue Oct 20, ship Tue or Wed). On Monday, "this week's orders" means the orders taken the Thursday before. The switchover day is one constant (`WEEK_STARTS` in `lib/dates.ts`), and every screen and download uses it: the picker's default, "last week" and "Same as last week" (the week before, by packing Monday), follow-ups due "this week" (up to its Wednesday), and the Print and download date range. A screen left open on the current week moves to the new week when Thursday starts.

### 5.1 Calls (home for office users)

One customer at a time, in this order: customers whose call day is today and who are not done, then call-backs, then others not done, then done. Show the customer name, standing notes, last contact, a large tap-to-call button for the first contact with a phone number, and last week's order in large type. Buttons:

- "Same as last week" copies last week's lines and sets status `ordered`.
- "Different order this week" (or "Enter their order") opens the order editor.
- "No order this week" sets status `none` and clears lines.
- "Call back later" asks for an optional note and sets status `callback`.

After any of these, show "Saved. Read this back to them:" with the order in large type, an Undo, and a "Next: [customer]" button. Below the card, list everyone this week with status.

### 5.2 Order editor

Opened from Calls, Orders, or a customer. Shows the customer's standing notes, last contact, a "Log this call" button, status buttons, and "Same as last week." Lists products the customer has ordered before first, under "What they usually buy," then "Show N other cuts," grouped by `group_name`. Each product row: name, unit, minus button, number field, plus button. Saves automatically as the user types (debounce about 500 ms). Ends with a large read-back of the order.

### 5.3 Orders

Default layout: "One customer at a time," a list of customer cards with status and a summary of their order; tapping opens the order editor. Kathy prefers this. A toggle switches to "Spreadsheet grid" on wide screens: customers down the side, products across the top, Tab moves across, Enter moves down, half and whole shortfall row, totals row. Child locations show as "PCC: Fremont" style names, grouped under the parent.

**Printing the grid (Lucas, 11/10/26).** "Print the grid" (or the browser's Print) on the spreadsheet grid prints a paper layout, not the scrolling grid, which cut off every product past the page edge (Necks, Bones, Tongue, Heart, Liver, Kidney and the pepper sticks on 11/9). Landscape Letter; only products with an order that week (or a half and whole shortfall), 14 product columns a sheet with the customer column on every sheet, and each sheet headed "Products 1 to 14 of 27 · Sheet 1 of 2" under the INV#. Only customers with an order are listed (the count of the rest is noted), chain names above their stores, then the half and whole shortfall and "Total this week" rows. A line taken in another unit than the column's prints its unit ("20 lb"); "*" marks an only-if-extra line. Every product with an order prints (`lib/orderGridPrint.ts`).

**The Order grid report on paper (Print and download, /print/report/order-grid; Lucas, 11/13/26).** Its screen table and Excel download are unchanged (every ordering customer, Phone, the products ordered that week). Printed, the one table was about 21 inches wide and the browser cut off everything past the page edge, so paper gets its own layout (`lib/orderGridReportPrint.ts`): two parts, each starting on a new landscape page with its own header: the main cuts (Whole lamb, Loins, Racks, Shanks, Legs, Shoulders), then Stew meat, Ground and trim, Organs (the products packed in one box), Other (Denver Ribs, Necks, Bones, Tongue; Pet Mix until 12/28/26, section 32) and Not lamb. At most 16 product columns a part; more main cuts move to the start of the second part. Only customers with an order and products with a total; no Phone. A band above the headers names each group; thin lines between columns and a heavier one between groups; light row striping. Numbers centered, 11pt, darker; every product column the same width on both parts. Short headers (the product's short name, else its name, with syllable breaks for narrow columns) and the usual unit under them; a line taken in another unit shows it small ("20 lb"). Totals under the headers (on every page) and again at the bottom, shaded. The customer name at both ends of each row, never wrapped, printed as "PCC 05 View Ridge". Page margins 0.3 in. Measured on Nov 16: 16 and 13 columns, each part one page. Second pass (11/14/26), simpler for Kathy: no box round each cell; the shaded columns carry the eye down, with a heavy line only between groups; faint lines between rows and a darker one every 4 rows; the customer name on the left only; totals at the bottom only; columns about 0.54 in, so header words never break ("Jalapeno Honey Pepper Sticks" prints "Pepper Sticks", unless plain Pepper Sticks print too); rows grow to fill the page down to a fixed gap; a customer with nothing in a part is left out of it; a line in another unit shows in the column unit with what was ordered under it (Key City: "12" over "(60 lb)" in Ground Lamb 5 lb).

Third pass (11/14/26): on screen the report has no Phone column (the Excel file keeps it). On paper: the heading is just "INV# 3004" and "Order grid" (no date or part list; the page footer carries the INV#); the bands are Stew meat, Ground and trim, Organs, Byproducts and Prepared (not lamb); customers sit under a light label for their group ("PCC", "Other customers") with a small white gap after every 4 rows of a group; a long section flows onto more pages, laid out by `flowPages`: both header rows on every page, no row split, "Continued" at the foot of every page but the section's last, totals once at its end; a section that fits one page has taller rows to fill it. Tested with 45 made-up customers (six pages).

**Following a column to its total (Lucas, 11/13/26).** Kathy couldn't follow a column from page 1 to its total, which printed after the last customer and spilled onto another page. Now: "Total this week" is right under the column headers, above its own column (the half and whole shortfall under it, "Of that, half and whole shortfall"); every other product column is shaded; a thicker line marks where one product group ends and the next begins (Loins and chops, Racks, Shanks...). At most 13 product columns a sheet, shared out evenly (29 products: three sheets of 10, 10 and 9; 26: two of 13), and every sheet has the same number of column slots, so the columns are the same width and in the same places on every sheet (a sheet with fewer products leaves its last slot blank). The same text size, with less padding and 0.3 in page margins: each sheet fits one landscape page (measured: Nov 9, 22 customers and 27 products, and Nov 16, 21 and 29, on three pages). A week with many more customers runs a sheet onto a second page, with its headers and totals repeated at the top.

### 5.4 This week

- Large "lambs to order" number with the part that sets it, an override field, producer name, and processing day.
- When a cut sheet exists for the week, the producer message uses the cut sheet's total by size: "Please bring 70 lambs for processing on Wednesday, Oct 21: 40 Large, 16 Medium, ..." Otherwise it uses the order-based count. Copy button.
- "Does the carcass balance?" table: each part's need, what the lambs for parts give, and a status tag, in two groups (main cuts; what comes with every lamb). Rack and short loin show as sub-rows under Whole loin. Below it: extra main cuts with links to the freezer, cut sheet, and half and whole orders; products filled from extras (Le Trim, in lb and 10 lb units, "Kathy fills from extra shoulders or legs."); and any pound lines that can't be counted because the product has no weight per piece.
- With carcass lambs ordered, the headline adds a line such as "78 for parts + 2 carcass = 80 lambs"; the producer message uses the total.
- Leg breakdown line under the table: bone-in, AO, boneless, and other leg products, then the total, because Kathy summarizes legs this way.
- Follow-ups due this week (by its Wednesday) or overdue, with Done buttons.

Layout, the weekly overview (change request 10/21/26, stage 2), with no subtabs:

1. The lamb count (with the override field), then the carcass balance in a line: each short part with the amount ("Front shank short 56"), or "Every part comes out even or extra." Then "Show the full balance", which opens the table: closed on phones, open on wide screens.
2. This week's steps, one row each with its status, tapping through to its page: Orders ("20 of 23 customers answered", to Calls); Cut sheet (not started, in progress, sent to Mohawk, or changed since sent; to the Cut sheet); Box labels (not printed, printed, or orders changed since you printed; to the Box Label Report); Packing ("3 of 152 lines packed", to Packing). A step shows only to people who can open its page. Shipping and invoices come later.
3. Planning: producer, processing day, producer message, extra cuts and where they go, what's filled from extras (Le Trim), and cuts added for half and whole orders.
4. Follow-ups.

**No processing this week (Lucas, 11/11/26).** A week with no orders, cutting or packing (Thanksgiving: orders Thu Nov 19, packing Mon Nov 23, 2026). At the foot of This week, "Mark 'No processing this week'" asks for a few words why and sets `weeks.no_processing` and `no_processing_note` (migration 20261112000200). For that week: every screen's week bar says "No processing this week: Thanksgiving. No orders, cutting or packing."; Calls shows "No calls this week" with a button to the week after, so nobody is listed as not called; This week shows a panel in place of its steps, warns if orders are already entered, and has "Turn processing back on". Nothing is deleted or blocked. Since 12/29/26 the week's truck and driver costs are $0 on the Weekly P&L, which has the same button (section 33). An ordinary empty week needs nothing: every screen already opens empty without errors at the start of each week.

### 5.5 Cut sheet

Port the prototype's Cut sheet screen exactly. Key behaviors:

- Empty week: "Copy the week of [most recent week with a cut sheet]" (large button) or "Start a blank sheet." Copying duplicates banners, sets, lines, and set customers; clears INV#, pulled counts, and sent fields.
- Header: total lambs and breakdown by size, INV# field, overall status ("Every set adds up to whole lambs" or which sets don't), sent status.
- Instructions: active saving goals (editable, "Finished" button), this week's banners (add, edit, remove).
- Sets, in order, each with name, lambs, size, move up and down, delete (with undo), yellow headline, and lines. A line has qty, a cut spec picker grouped by part (plus "Note line, no count" and "Add a new instruction..."), side note, highlight cycle (none, yellow, blue, green), "shank on" checkbox on plain leg lines, move up, delete. Under the lines, the balance chips (6.3). Below that, linked customers with "Link a customer..." and, when they have orders this week, the "Put these on this set" action (6.4).
- Bottom: pulled-from-inventory counts and UVL notes.
- "What Mohawk gets" preview rendered in Mohawk's paper layout (see the prototype's `csHTML`), with **Print or save as PDF as the primary button**, because Kathy hand-delivers the sheet. Secondary: "Email to Mohawk" (opens a `mailto:` with a plain-text version), "Copy as text," and "I sent it another way." After printing or emailing, the app asks "Did this go to Mohawk?" (Yes / Not yet); only Yes (or "I sent it another way") marks the sheet as sent. Use print CSS so only the sheet prints, with colors.
- If anything changes after it was sent, show "Changed after you sent it on [time]. Send an update." and mark the next email subject "(UPDATED)".

### 5.6 Packing

Port the prototype's Packing screen. Grouped by customer (and location), one large row per line: tap anywhere on the row to mark packed, with undo. "Packed a different amount?" appears after a row is checked and opens a number picker. Partial and over states are shown in words. Per customer: boxes stepper, pallet field, "All packed" banner, who packed it and when. Filters: To pack, Done, All. Progress bar. Printing the page prints a checklist with blanks for packed count, boxes, pallet, and initials.

Packing is only for packing (change request 10/21/26, stage 1). At the top, in order: "Scan boxes" (large), then "3 of 152 lines packed" with the progress bar, then the To pack / Done / All filter, so the first customer shows without scrolling on a phone. The Box Label Report and "Print a paper copy" links are not on Packing; both pages still work at their own addresses, and This week links to the Box Label Report.

**Box counts on each store's card (Lucas, 11/10/26).** One line under the store's name, in place of "at least 7 boxes", "9/9" and "8 boxes weighed", which counted three different things: "Boxes: 8 expected · 8 packed". "Packed" is every box with a weight, scanned or typed. Expected comes from the store's box labels (`orderBoxCount`, `lib/calc/packing.ts` `boxCount`).
- A product ordered by weight (Le Trim, or a piece product taken in pounds) only has an estimate, so it's named and kept out of the two numbers until it's packed: "plus Le Trim (about 3 boxes by weight; 2 so far, 82 of 120 lb)". It's packed once its pounds are in (within half a pound) or it has as many boxes as the estimate; from then on its count is the boxes it actually took.
- A product with no box size: "plus Necks (count when packed)" until it has a box; then the boxes packed are its count.
- Heart, Liver and Kidney are one box. A line marked Not filled expects none. Boxes for a product not on the order are counted apart ("1 not on the order").
- Compared product by product. More boxes than a product expected is flagged in red at once ("1 more than expected: Racks"). Fewer is flagged only once every line has a weight or is marked Not filled ("2 boxes short: BNLS Loins, Front Shanks"); until then the store is just still being packed. A green "all boxes packed" tick shows only when every product's count is settled and matches.
- The shipment heading adds its stores up the same way.

### 5.7 Half and whole

Port from the prototype: list of orders, "New order," guided form with half or whole, one dropdown per slot for each balance part, freezer availability per slot ("In freezer" or "Cut fresh"), automatic ground lamb from trim, need-by date, status, notes, "Mark filled." Shortfalls feed the weekly totals (6.2).

### 5.8 Freezer

On hand, held for pending half and whole orders, and free, per product. "Add or take out" form. Recent changes with remove. Add to freezer, Freezer count, boxes in the freezer, labels to confirm and the freezer value: section 17.

### 5.8a Print and download

Everything to print or download, at `/print` (`/downloads` redirects there), with the week picker at the top. One card per stage of the week; an item shows only to people who can open its page, and an empty card isn't shown:

- Thursday, orders: order sheets (print, `/orders/sheet`); this week's orders (download); order grid (Excel download).
- Weekend, cut sheet: cut sheet for Mohawk (opens the cut sheet, which keeps its own Print); product totals (download).
- Before packing day: Box Label Report (print, `/packing/labels`).
- Monday, packing: paper packing copy (print, `/packing/print`); packing record (download).
- Anytime: customer list, one customer's history, sales over a date range, freezer on hand, box sizes.
- Box sizes (10/21/26): the Setup > Boxes grid on paper, products down the side in their groups, box types across, each cell as entered ("6", "25 lb", "—" never fits, "Check" still to confirm), the product's unit and weight per piece, and a blank Notes column for corrections by hand. "45 lb maximum per box" and the date printed at the top. Landscape, 11 pt, shaded rows and column lines. Open, Print and Download.
- Later, Tuesday, shipping and billing: manifest and invoices.

Every report with a spreadsheet also has Open (10/21/26): the same table as a page at `/print/report/<report>`, with the same week picker or filters, a Print button, and Download kept on it. On a phone, narrow reports read as one card per customer, product or week; the order grid and sales over a date range scroll sideways with the first column fixed, with "Easier to read on a laptop" at the top. On paper: letter, portrait (landscape for the order grid and sales), 11 pt, table headers repeated on each page. The Download button and the page build the table in one place (`app/(app)/print/reports.ts`), so they always match.

Orders and Packing have no print or download buttons. The "Spreadsheet grid" layout on Orders is for entering orders and stays there.

### 5.8b Last order, order sheets, delivery day (change request 10/22/26)

- **Last order**: a customer's most recent week with an order (status ordered, at least one product) before the week being viewed, looking back up to 26 weeks. Never ordered: nothing shown. (`lib/calc/lastOrder.ts`)
- Order screen: "Last order (Mon Oct 19): 12 packs Front Shanks, 6 BNLS Legs, ..." above the status buttons, to read back; each product they ordered then shows "Last: 12 packs" in small grey text. "Same as last week" is unchanged (it copies the week right before).
- Order sheets: columns Product, Comes in, Last order, How many, Note. For a customer, "What they usually buy" first (the order screen's rule: anything they have ever ordered, or have on this week's order), in the order form's groups, then "Other products"; blank sheets and customers who never ordered keep the normal order with Last order empty. The header has Customer, Scheduled delivery, Invoice batch (the week's INV#), Contact, Called, Call day, and Last order (its packing date). A "Print all customers (N)" button sits next to "Who it's for". "Comes in" is sized for "packs of 2" and wraps longer entries; "How many" is 1 in wide. With 35 products a sheet runs to two pages at a writable row height.
- **Delivery day** (`customers.delivery_day`): a weekday, set on the customer page. A chain's locations use the chain's day unless they have their own (PCC: Saturday). Scheduled delivery on a sheet is the first delivery day after the week's packing Monday (packing Mon Oct 26, Saturday: Sat Oct 31); no delivery day leaves it blank, never the packing date. Blank sheets leave Scheduled delivery and Invoice batch blank.

### 5.8c Requested lines for a later week (change request 10/22/26, part B)

- On the order screen each line has **Move to next week**: it comes off this week's order and is requested on the customer's order for the next week (`order_requests`, with when it was asked, who entered it, and the week it came from). Undo puts it back. **Request for a later week** adds a request directly: product, amount, and which of the next eight weeks.
- A customer with only requested lines in a week is still "Not called" for that week.
- On Calls and the order screen for that week, requested lines show at the top: "Requested on Oct 22: 10 BNLS Legs. Confirm, change, or drop." Confirm (with the amount from the call) makes it a normal line; Drop has Undo. The Orders list says "N requested to confirm".
- Requested lines count toward the week's lamb count ("Includes N requested lines not confirmed yet"), product totals ("Includes requested" column), and the cut sheet's "Put these on this set" ("includes N requested"), because they're cut and frozen that week. They're not on Packing or the box labels until confirmed, so nothing ships before it's frozen (Lucas, 10/22/26). This week warns if the cut sheet was sent while any are unconfirmed.
- Order sheets: the customer's sheet for that week has a box at the very top, "Requested, confirm on the call" (Product, Comes in, Requested with "asked Oct 22", How many, Note); those products aren't listed again below. The sheet for the week a line was moved from ends with "Moved to next week: 12 packs Front Shanks".
- "Same as last week", "Last order", and "What they usually buy" use confirmed lines only.

### 5.8d Kathy's Order Sheets (Lucas, 12/15/26; migration 20261223000100; revert in `supabase/rollback`)

A shorter printout of the order sheets, so Kathy doesn't search several pages per store. **The full order sheets are unchanged.**

- **Where:** Reports, This week tab, Orders card, right after Order sheets: "Kathy's Order Sheets" (`/orders/sheet/kathy`). Same week picker, Open, Print and "Print all customers"; same access (Orders at View). Every customer is chosen to start.
- **Which products (`lib/calc/kathySheet.ts`):** a product shows if that location ordered it (more than zero) in the **12 packing weeks before the week printed**, or it's already on this week's order (so a partly entered order prints in full). Only weeks marked "ordered" count. Shorted lines count (the order line keeps what was ordered). Donations don't count. Requested lines not yet confirmed stay in their own box at the top and don't count toward the list.
- **The setting:** Setup > Order sheets, "Weeks to look back" (`app_settings.order_sheet_weeks`, 1 to 26, default 12; admins change it). 26 is the most because the week data loads 26 weeks of past orders.
- **Layout:** the same header, columns, product names, groups and order as the full sheet. A group heading is left out when none of its products show. After the products, "Something else" blank lines (same style and height) fill to the bottom of the page. The page measures itself on screen (the sheet is Letter width there too) and works out how many lines fit. A list too long for one page runs onto a second page, which is filled the same way. Fewer than 2 lines left at the bottom starts the next page instead. A location with no orders gets the header and a full page of lines.
- **Telling them apart:** the page footer reads "INV# 3007 · Kathy's, page 1 of 2". The title is the same as the full sheet's.
- **First week (packing Dec 14, 2026):** 23 sheets, 26 pages. About 16 products fit on one page. Issaquah (21), Redmond (17) and Bothell (17) run to two pages. The full order sheets for the same week are about 68 pages (3 per customer).

### 5.9 Customers

List with type, call day, last contact, and open follow-ups. Customer page: contacts with tap-to-call and email, standing notes (edit, save), "Log a contact" form (kind, what was said, follow-up date and note), and a history timeline that merges contact log entries with weekly orders. Edit details: name, type, call day, parent customer, active, contacts (add, remove). Admins also get **"Import customers from a spreadsheet"**: upload a CSV with columns `name, type, call_day, parent, contact_name, contact_role, phone, email, notes`, preview the rows, then import. Kathy is emailing her customer list, so this is needed in Phase 2.

### 5.10 Setup (admin and office can view; admin edits)

Parts per lamb with confirmed flags, cut specs (edit text, activate or deactivate), products (edit names, group, fresh only, part uses, active), size classes, processor name, email, and standing instructions. Admin only: Users (create, set role, reset password, deactivate) and "Export all data" (download every table as CSV in one zip, because the owners must always be able to take their records with them).

Layout (change request 10/21/26, stage 2): Setup opens to a short menu, each item its own page at `/setup/<page>` with a "← Setup" link: Products, Boxes, Parts per lamb, Instructions for Mohawk, Lamb sizes, Pallet groups, Box labels (GTINs), Processor, Your records (admin). Instead of one "Needs checking" list, each menu item shows how many are left to check ("Boxes · 30 to check"); Products lists its own items to check at the top of its page, and inside each page the items to check are highlighted as before. Nothing about the data or the calculations changed.

## 6. Business rules and calculations

Port these from the prototype into `lib/calc/` with unit tests.

### 6.1 Weekly lamb guide (order based)

Whole loin model, confirmed by Kathy and Chris on 10/15/26. For the selected week:

1. `totals[product]` = sum of `order_lines.qty` across all orders (in each product's own unit), plus the half and whole shortfall (6.2).
2. Carcass lambs = sum of totals for products with `carcass`. They use no parts and are not in the balance.
3. Products with a `fill_note` (Le Trim) take nothing from the balance; they are listed on their own.
4. `need[part]` = sum over the other products of `totals[product] * product_part_uses.qty`.
5. For a part that others are cut from (`wholeloin`): `need[wholeloin]` = whole loins ordered intact (Whole Loin, and 2 inside each boxed Whole Lamb) + max(`need[rack]`, `need[loin]`). The other one comes out extra.
6. `lambs[part]` = `ceil(need[part] / parts.per_lamb)` for parts that drive the count: `drives_count` true and not cut from another part (legs, shoulders, whole loins). Only products that count toward lambs feed this.
7. Lambs for parts = max of `lambs`; the part with that max "sets the count." Recommended = lambs for parts + carcass lambs.
8. Final = `weeks.lamb_override` if set, else the cut sheet total, else recommended.
9. For each part: supply = (final - carcass lambs) * per_lamb (a rack or short loin gets one per whole loin that is cut: whole loins going out whole, ordered intact or inside a Whole Lamb, give none); left over = supply minus need. Status: short, sets the count, comes out even, or extra.

Front and hind shanks are shown (need vs. get) but never set the count ("We will not kill lambs to get shanks," Kathy 10/14). Hind shanks stay on the legs and are not part of a boxed Whole Lamb.

**Mixed Shanks (Chris, 11/11/26).** Mixed Shanks are cut from front or hind shanks, but the product was linked to neither part, so its orders weren't counted against the shanks and the week came up short. `products.draws_from` (migration 20261112000100) lists the parts a product may be cut from, any of them, in the order they're used. Mixed Shanks uses hind shanks first, then front (Lucas, 11/12/26, to start with): it takes what hind shanks have left after their own orders, then what front shanks have left. What it takes is added to those rows' Need (the row says "Need includes 64 for Mixed Shanks"), so their left over, the extras and the printed carcass balance count it once; it never makes those rows short. What they can't give is its own shortfall. On This week it has its own row at the foot of the balance, "From more than one part": need, what the parts had left between them, and short, even or left, with "Uses hind first, then front. This week: 64 hind." It never sets the lamb count. Set in Setup > Products under "Or can be cut from any of these" (the first part is used first; "Use first" moves one up). The cut sheet screen says how many are ordered and that it has no cut sheet line of its own yet (never printed). A customer who wants only front shanks is entered as Front Shanks, not Mixed. `calcWeek` returns these rows as `shared`.

### 6.2 Half and whole shortfall and freezer

- On hand per product = sum of `freezer_log.qty` minus quantities in half and whole orders with status `filled`.
- Pending need per product = sum over `pending` half and whole orders.
- Shortfall per product = `max(0, pending need - on hand)`. Shortfalls are added to the week's totals and shown as a separate row.
- `fresh_only` products are never treated as available from the freezer.
- Half and whole slots: for each part with `balance_check = true`, slots = `per_lamb * (1 for whole, 0.5 for half)`. Slot options are products with exactly one part use, of that part, with qty 1. Ground lamb (from trim) is added automatically: trim `per_lamb * fraction` pounds.

### 6.3 Cut set balance

Each cut spec has a `use_type`. Multipliers per unit:

| use_type | Consumes |
|---|---|
| `leg` | 1 leg (plus 1 hind shank if the line's `shank_on` is true) |
| `legshank` | 1 leg, 1 hind shank |
| `shoulder` | 1 shoulder |
| `rack` | 1 rack |
| `loin` | 1 short loin |
| `wholeloin` | 1 rack, 1 short loin |
| `saddle` | 2 short loins |
| `fshank` | 1 front shank |
| `hshank` | 1 hind shank |
| `allshank` | 0.5 front shank, 0.5 hind shank |
| `carcass` | 2 of each: leg, shoulder, rack, short loin, front shank, hind shank |
| `none` | nothing (necks, bellies, bones, notes) |

For each set and each of the six balance parts (leg, shoulder, rack, short loin, front shank, hind shank): used = sum of `qty * multiplier` over the set's lines (notes excluded); expected = `lambs * parts.per_lamb`. The set adds up when used equals expected for all six. Show a chip per part: "Legs 80 ✓" or "Front shanks 160 of 80" in red. Only check sets that have at least one counted line. Warn before sending if any set does not add up.

### 6.4 Filling a set from orders

"Put these on this set": sum the linked customers' order lines for the week. For each product that has a `cut_spec_id`, add its qty to the set line with that cut spec, or append a new line. If the set's lambs is 0, set it to `ceil(max part used / 2)`. Set `filled_week`. Products without a cut spec (ground lamb, le trim) are listed with "This comes from trim, so plan it in the grind set." If `filled_week` equals the current week, show "Added" with a small "Add them again" link instead of the button. Make the whole operation a single Postgres function (RPC) so it is atomic, and support undo by restoring the previous lines.

### 6.5 Cut sheet totals and sent tracking

- Total lambs = sum of set lambs. By size = sum of lambs grouped by size class, in size class order.
- The top-right size block on the printed sheet counts lambs in sets that contain a `carcass` line, by size. (OPEN: confirm with Kathy.)
- Sent tracking: build a canonical plain-text version of the sheet (same as the email body), hash it, and store the hash with `sent_at`. The sheet is "changed" when the current hash differs.

### 6.6 Calls queue and statuses

As described in 5.1. A customer is "done" for the week when status is `ordered` or `none`.

## 7. Open questions (keep configurable, do not hard-code)

- Whether a bone-in or AO leg keeps its hind shank. It varies by set on Kathy's sheet, so it is a per-line `shank_on` checkbox for plain leg lines, and `legshank` for "AO Leg to Vac." Kathy confirmed AO means "aitch bone out."
- Le trim is half trim and half shoulder meat. The shoulder factor (0.125 shoulder per lb) assumes about 4 lb of meat per shoulder and is unconfirmed.
- What "Lambs Pulled From Inventory" tracks (possibly live lambs being held), and where the INV# comes from.
- Possible duplicate cut specs (French Rack and Frenched Rack, two netted boneless shoulder wordings, two bone-in shoulder wordings).
- Customer-specific cut specs (Nancy's grind tubs, Dish Dash racks, Behman carcasses) may later be hidden for other customers.
- The hind shank `per_lamb` is marked unconfirmed in seed data.

## 8. Out of scope for version 1 (design the schema so these can be added)

- Select suppliers and lamb lots: producer per lot, arrival date, 60-day hold eligibility date, antibiotic identification, and producer label (Cedar Park Grazing and others) per cut set.
- Importing Mohawk's daily data file (actual weights by cut). Live scanning of box labels (section 11) is the primary capture.
- Ranch-level traceability (lots trace back to the Mohawk lot only, for now).
- Pricing and invoicing (requires actual weights).
- Offline use at the plant, except Packing and scanning (section 11.7).
- Server-sent email and text messages.

## 9. Required unit tests

Use `sample_cut_sheet` from `reference/seed-data.json` (Kathy's real 9/30/2026 sheet):

1. Total lambs is 144. By size: 40 XL, 81 Large, 16 Medium, 2 Small, 5 XS.
2. Every set adds up except the unnamed 40 XL set, which shows front shanks 160 of 80 (the sheet lists "Front Shanks 2/pack" at 80 twice). This is a real error on the sheet and the app must catch it.
3. "Parts NEW Mid" (30 Large): the 8 loin saddles count as 16 short loins, and short loins total 60.
4. "PCC" (2 Small): whole loins count toward racks and short loins, and the bone-in leg line with `shank_on` makes hind shanks 4 of 4.
5. "Port Townsend" (1 Large): "All shanks to Osso Bucco" at 4 gives 2 front and 2 hind.

Also test 6.1 with a simple order (for example 100 bone-in legs gives 50 lambs set by legs) and 6.2 (a pending whole lamb with an empty freezer adds 2 legs, 2 shoulders, and so on to the week's totals).

## 10. Build phases

Stop after each phase for review.

**Phase 1: Foundation.** Next.js app, Tailwind, fonts and colors, layout with role-based navigation, Supabase clients (browser and server), middleware, login page, 3:00 AM daily sign-out, Users screen for admins, all migrations with RLS and the audit trigger, seed script from `seed-data.json` including the sample cut sheet as the week of 2026-09-28, README with setup steps and the Supabase dashboard settings. Acceptance: Lucas can create Kathy (office or admin) and Chris (packing); Chris sees only Packing; a login survives a browser restart and lasts until 3:00 AM.

**Phase 2: Customers and orders.** Customers (with parent locations, contacts, CSV import), Calls, order editor, Orders (list and grid), This week (6.1), week picker, realtime on orders, Setup (5.10, except Users and data export), so Kathy can correct parts and products as soon as real orders go in. Acceptance: Kathy's real customer list imports; a full week of orders can be entered on a tablet; This week matches the prototype's math.

**Phase 3: Packing.** Packing screen, realtime between devices, paper copy. Acceptance: an order entered on one device appears on the tablet within a few seconds; packing marks show on This week's progress.

**Phase 4: Cut sheet.** Everything in 5.5 and 6.3 to 6.5, saving goals, new cut specs, print layout. Acceptance: the week of 2026-09-28 prints looking like Kathy's paper sheet; the tests in section 9 pass; copying to a new week works; filling a set from linked customers works.

**Phase 5: CRM, half and whole, freezer.** Contact log with author-only edits, follow-ups on This week, half and whole flow, freezer, shortfall feeding the weekly totals.

**Phase 6: Polish.** Home screen install, larger text setting, undo everywhere listed, data export, print styles, accessibility check (labels, focus order, contrast), and a short "How to use this" page for Kathy and Chris with screenshots.

## 11. Barcode scanning, lots, pallets, and manifests (change request 10/19/26)

Packing today uses manual weight entry only. This section adds scanning Mohawk's box labels with the phone camera, lot capture, physical pallets, and a same-day manifest. Build it in stages (11.10) and check each stage with Lucas before the next.

### 11.1 Context

- Mohawk prints a GS1-128 label on every box when it is weighed. Chris packs at Mohawk. Since 11/11/26 the primary way to scan is a Bluetooth barcode scanner in HID (keyboard) mode, paired to Chris's phone and kept at Mohawk: the scanner types the label and presses Enter. Scanning with the phone's camera inside the app is the backup (the scanner missing, not charged, or not paired). Scan boxes asks once, "How are you scanning?": **Bluetooth scanner** (large) or **Phone camera** (Lucas, 11/12/26). The choice stays until "Done scanning" (and through a reload of the page). With the scanner the camera stays off, so it can't read a label by accident, and the box the scanner types into keeps the focus whenever no card is open. "Use the camera" / "Use the scanner" switches. Not scanning, "Or type the label" is still there for typing a label by hand. Both read the same labels and follow the same steps, offline included. No separate scanner app.
- There is no cell signal inside the Mohawk freezer. Packing and scanning must work offline (11.7).
- Manifests must be complete the same day, before the truck leaves.
- Traceability starts at the Mohawk lot. Ranch-level tracking is deferred; the data model leaves room for it (a lot can later point to its source lambs or ranch).
- Scanning must work on both iPhone and Android phones (Chris's phone type is not known): use the browser's barcode reader where it has one and a bundled reader where it doesn't.
- One packing day a week, Monday, the same day Mohawk processes (Monday and Wednesday before 10/2026). Boxes ship Tuesday or Wednesday (Thursday before 10/2026).
- Mohawk does not mix products in a box. Mohawk leaves the pieces field at 0, so pieces per box come from the product's `per_box`.

### 11.2 GS1-128 parser

- Parse by Application Identifier (AI), not by fixed position. Strip a leading `]C1` symbology identifier if present. A GS character (ASCII 29) ends a variable-length field if one is sent.
- AIs: `01` GTIN (14 digits, fixed); `11` pack date YYMMDD (6, fixed); `3202` net weight in lb with 2 decimals (6, fixed); `21` serial (variable, last in the string); `10` batch/lot (variable). Also read the other `320x` (lb, x decimals) and `310x` (kg, x decimals) weight AIs; store kg converted to lb and keep the original.
- Validate the GTIN check digit (GS1 mod-10) on every scan. A failed check is a misread: reject it and ask for a rescan.
- Serial (`21`) is YY + day of year + case number, per Mohawk: `2628710066` = 2026, day 287 (Oct 14), case 10066. Store the serial date and the case number as separate fields. The unique box ID is GTIN + full serial. The serial date is when the label printed and can differ from the pack date; store both.
- If AI `10` is present it overrides the stored lot.
- Required tests (real labels):
  1. Raw scan `]C10110602581209420112610133202001000212628720003`: GTIN 10602581209420, pack date 2026-10-13, net 10.00 lb, serial 2628720003 (2026, day 287 = Oct 14, case 20003). Snack stick, not lamb.
  2. `0110698746488816112610143202002215212628710066`: GTIN 10698746488816, pack 2026-10-14, net 22.15 lb, serial 2628710066. French rack.
  3. `0110698746489288112610143202000240212628720063`: GTIN 10698746489288, pack 2026-10-14, net 2.40 lb, serial 2628720063. Lamb fat (small weights are normal for vacuum-packed items).
  4. With and without `]C1`; with a GS separator; a bad check digit (rejected); a string with AI `10` (lot taken from it).

### 11.3 Product mapping

- GTINs differ per product and use different company prefixes. Never derive the product from the GTIN. Keep a GTIN-to-product table.
- First scan of an unknown GTIN: first warn "This product isn't known" and offer a rescan, since the wrong label may have been scanned, the wrong label may be on the box, or the wrong box may be on the pallet. Only then ask which product it is (or add a new product) and save the mapping (works offline, synced with the scan). Teaching a new GTIN, adding a product from a scan, and editing mappings are admin-only (Chris is an admin during setup).
- Store Mohawk's item number (3111, 3083, 3078, ...) on the product. It is not in the barcode.
- Each product has a normal box weight range. A box outside it gets a warning, never a block. Ranges start blank (no warnings); after the first quarter of scanning, Setup suggests a range from the weights seen, for Kathy to accept.

### 11.4 Lots

- Every box has a lot. The lot is printed on the label but not in the barcode. Never work it out from the scan date or the pack date: someone types it.
- The day's lot (Lucas, 12/21/26). Scan boxes asks "What's today's lot?" once at the start of a packing day, or at the first fresh box. Every fresh box that day uses it, whatever the product. It resets each morning (Pacific time), every phone shares it, and it works with no signal.
  - A fresh box is one packed today, by the pack date in its barcode. From 10/26 to 12/21/26 every fresh box had that day's pack date.
  - A freezer box keeps the lot on its freezer record, whatever the day's lot is.
  - A box packed another day never takes the day's lot. A lot already known for the same GTIN + pack date fills in; if there is none, the app says when the box was packed and asks for the 6-digit lot, and remembers it for later boxes.
  - "Different lot for this box" on the card changes one box. If the last box of the same barcode today had another lot, the card says so and offers that lot with one tap; it never fills it in by itself (three ground lamb boxes on 12/21/26 were 121626 on a 121826 day). With Lock to a customer, that box stops for the card instead of saving straight away; any other box saves at once, and its lot is fixed with Change lot in the list.
  - "Label won't scan" starts with the day's lot filled in.
  - The day's lot shows on the scan screen with who set it and Change. Each change shows who, when, the old lot and the new one. A change applies to the next boxes; boxes already scanned keep theirs. The lots remembered that day for each barcode follow the change.
  - A lot field takes 6 digits only. A longer entry is refused, not cut short: a scanner can type a whole barcode into it.
  - `day_lots` (migration 20261226000100): one row each time it's set or changed (day, lot, old_lot, set_by, set_at). Rows are only added. The latest set_at is the day's lot. Rules: `lib/scan/dayLot.ts` and `lotFor` in `lib/scan/flow.ts`.
- Show the lot on every confirmation. A box's lot can be changed afterward, by an admin only; each change records who, when, and the old value.

### 11.5 Scan flow

(Since 10/26/26 the scan suggests the customer and pallet after each scan; picking the customer first is now "Lock to a customer". See 14.)

- Chris picks the customer location and the pallet, then scans continuously. Each scan becomes a box on that customer's order line for the matched product, with weight, GTIN, pack date, serial, serial date, case number, and lot.
- A product not on that customer's order: warn, then let him assign it anyway or cancel.
- A duplicate box (same GTIN + serial) is rejected with a clear message, unless it came back to inventory first (17.10).
- Built for a cold room and gloves: a large scan button, fast continuous scanning, a beep and a vibration on success, a different sound on an error. The running total against the amount ordered stays visible for the current line.
- Manual entry for an unreadable label needs product, weight, and lot; a compressed photo is optional (Supabase Storage).
- The existing manual weigh panel keeps working until scanning is proven on Chris's phone.

### 11.6 Pallets and manifest

(Since 10/26/26 pallets have tags and belong to shipments, and pallet groups are replaced by Ships to. See 14.)

- Pallet groups are set per customer location (example: PCC Pallet 1 holds Kirkland, Issaquah, Fremont, Bothell, Burien). Packing order follows pallet groups. For a chain (today only PCC), a set of stores can fill more than one pallet (two pallets for three stores).
- "Pallet X of Y": Y is the number of pallets in that day's shipment, all customers together. "1 of 2" means two pallets go out that day.
- The manifest lists each pallet (X of Y), its stores, its case count, and its total weight. Pallet tags print with customer, location, "Pallet X of Y", and total cases.
- The manifest and the tags warn when any of the day's scans haven't uploaded yet.

### 11.7 Offline

- Packing and scanning work with no connection: a service worker lets the pages load offline. An offline phone stays signed in (the login already lasts until 3 a.m.).
- Before going into the freezer the phone already holds the week's orders, customers, pallets, products, the GTIN map, and known lots. It refreshes whenever there's signal and Packing shows "Last updated [time]".
- Every scan and manual weight is saved on the phone immediately (IndexedDB), never waiting on the server.
- Duplicates are checked on the phone against synced and unsent scans, and again on the server at upload.
- Unknown-GTIN and lot prompts work offline and sync with the scan.
- A large indicator: "Online" or "Offline, 12 scans waiting". Uploads start by themselves when signal returns, oldest first, retrying until confirmed. Unsent scans survive the app closing or the phone restarting.
- If two phones scanned offline and the server finds a conflict (the same box twice, or an order that changed), it is flagged for Kathy rather than overwritten.

### 11.8 Freezer and trace (later stage)

(Input lots for grinding and combining: 34, 12/29/26.)

- Leftover boxes scan into Freezer inventory with their lot. Boxes pulled for half and whole orders scan out.
- When product is combined into ground lamb or Le Trim, record the input lots.
- Trace reports: which customers received lot X, and which lots went to customer Y.

### 11.9 Not yet

- End-of-day case number gap check: waiting on Mohawk to confirm whether the case counter is UVL-only and resets daily.
- Anything that depends on importing Mohawk's own label records. Live scanning is the primary capture.

### 11.10 Stages

Stage 1 is the parser (11.2) with its tests, since it can be checked without a phone. Later stages are proposed to Lucas and confirmed one at a time.

### 11.11 Data model (stage 2, migration 20261019000100)

- `products`: `mohawk_item_no`, `box_lb_min`, `box_lb_max` (blank: no weight warning).
- `gtin_products`: `gtin` (14 digits, PK) to `product_id`. Read by Packing and Setup; written by admins only.
- `lots`: `gtin`, `pack_date`, `lot` (unique per GTIN + pack date), `source_note` (room for ranch tracing). Packers add the first lot seen; admins change one.
- `pallets`: `week_id`, `ship_date`, `number` (X; Y is the count for that ship date), `pallet_group_id`, `label`, `note`.
- `packing_weights` (one row per box): `source` (`weigh`, `scan`, `manual`), `gtin`, `serial`, `serial_date`, `case_no`, `pack_date`, `lot` (required for scan and manual), `pallet_id`, `raw_scan`, `photo_path`, `client_id` (unique; made on the phone so a retried upload saves once), `scanned_at`, `off_order`. GTIN + serial is unique. Only an admin changes a lot once set; the audit log keeps who, when, and the old value.
- `packing_conflicts`: `kind` (`duplicate-box`, `order-changed`, `order-gone`, `lot-differs`, `gtin-differs`), `message`, the upload as sent (`details`), and resolution fields, for Kathy.
- `record_box(p jsonb)`: saves one scanned or hand-entered box. Returns `saved`, `already` (same client_id), `duplicate` (same GTIN + serial, and it hasn't come back since: 17.10; flagged, not saved) or `gone` (order deleted; flagged). A box for a product no longer on the order is saved and flagged unless the packer chose "add it anyway". A lot that differs from the one on file is saved and flagged.
- Storage bucket `box-photos` (private) for photos of labels that would not scan.

## 12. Box types, box limits, the 45 lb cap, shank packs, and box labels (change request 10/20/26, part 2)

Kathy's box limits are in `reference/UVL_Box_Limits_for_Claude_Code.csv` (one row per product and box type). Invoicing and the order week (Thursday through Wednesday) are not part of this change.

### 12.1 Box types

Five types, largest first: MVM, Roll Stock, Jerky, White, Baby. White and Baby are separate boxes. (Before this change the app had one "how many fit in a box" number per product, `products.per_box`, and no box types.)

### 12.2 Box limits

- Each product and box type can have a maximum count (in the product's unit), a maximum in lb, or both.
- Loading the CSV: status `ok` loads the limit; `does_not_fit` means the product never goes in that box; `needs_checking` loads no limit, marks the cell for Kathy in Setup, and keeps the `product_note`.
- Products are matched by name. CSV products that can't be matched, and active products with no limits at all, are listed for Lucas; no product is created or renamed without asking.
- Setup shows a grid of products by box type. `needs_checking` cells stand out, with the note available.

### 12.3 The 45 lb cap and splitting an order into boxes

- No box is ever planned over 45 lb, for any product or box type. 45 is a setting, not hard-coded.
- For products ordered in pieces or packs, `lb_per_unit` checks the cap. If `lb_per_unit` is blank, the box math still runs on the count, but the line shows "can't check weight".
- A box's limit is the lowest of: its max count, what fits under its max lb, and what fits under the cap.
- Products never share a box. For each order line: the smallest box that holds it all; if it takes more than one box, full boxes of the largest type the product fits in, then the smallest box that holds the rest.
- **A small remainder goes in the last box (Lucas, 12/21/26):** `products.fold_in_lb`, 5 for Le Trim, blank for everything else (Setup > Products, "Extra lb the last box can take"). When what's left after the full boxes is that much or less, it goes in the last full box, as long as the box stays under the cap. Le Trim: 40 = one box, 45 = one box, 60 = 40 + 20, 70 = 40 + 30, 80 = 40 + 40, 85 = 40 + 45. Other weights are never blocked.
- Required tests: 8 BNLS legs = MVM 6 + White 2; 12 cap-on racks = MVM 10 + White 2; Trim 6 lb packs never go over 45 lb in an MVM box.

**Fixed box sizes (Lucas, 12/21/26; migration 20261225000100; revert in `supabase/rollback`).** Set in Setup > Boxes like any other limit:

| Product | Box sizes | + and - go up by |
|---|---|---|
| Le Trim | 40 lb at most (45 with the remainder rule) | 10 lb |
| Stew Meat | 10 lb only: 30 lb is 3 boxes and 3 labels | 10 lb |
| Ground Lamb 5 lb, 30 lb case | One case to a Roll Stock box | 1 case |
| Ground Lamb 1 lb, 36 lb case | One case to a Roll Stock box | 1 case |
| Ground Lamb 1 lb, 18 lb case (smaller stores and restaurants) | One case to a White box | 1 case |

An amount that isn't whole boxes is allowed. The order screen says so and suggests the nearest ("Stew Meat goes in 10 lb steps. Did you mean 20 or 30?"), and what's left over gets a smaller box. The + and - step follows the unit the line is entered in (`stepIn`). The 40 lb limit is Le Trim's only: Trim 5, 6 and 10 lb, Chops, Liver and Bones keep their own.

**Ground lamb by the case (Lucas, 12/22/26; migration 20261227000100; revert in `supabase/rollback`; `lib/calc/caseItems.ts`).** Three items: Ground Lamb 1 lb, 18 lb case; Ground Lamb 1 lb, 36 lb case; Ground Lamb 5 lb, 30 lb case. Ordered in cases: 3 cases are 3 on the order, 3 box labels and 3 boxes on the packing list.

- `products.case_of` is the pack item a case is made of (Ground Lamb 1 lb, Ground Lamb 5 lb). Plain text, no foreign key.
- The pack items are hidden from new orders (`products.hide_from_orders`, Setup > Products "Hidden from new orders") but still turned on: older orders keep them as entered, and barcodes, prices, freezer stock and history use them. "Same as last week" copies what last week had, packs included, and the line says "New orders use cases".
- **Price:** the pack item's price per lb, a store's own or its chain's included. There is no second price: Setup > Prices and the price reports list only the pack items, and the database refuses a price on a case item. Default at 12/22/26: $171.00, $342.00 and $262.50 a case.
- **Invoice:** cases packed x lb per case, whatever the boxes weigh ("3 cases of 36 lb"). One box is one case, unless a count is typed on Packing. A case not packed isn't billed.
- **Boxes:** Mohawk's barcode is still the pack item's, and the same 1 lb barcode comes on both sizes. On an order for cases a box counts as the case nearest its weight, within a quarter of the case size (18 lb: 13.5 to 22.5; 30 lb: 22.5 to 37.5; 36 lb: 27 to 45). Any other box shows as not on the order. The database and the phone use the same rule. To revisit when the new USDA labels come (each case size its own barcode).
- **Freezer:** stock stays under the pack item, so its count and value don't change. A case line can still come From freezer: a 30 lb case holds 6 packs, and its labels name the pack item's boxes. A box added as a case is saved as its packs.
- **Voice:** "36-pound case of ground lamb" is matched; "ground lamb" or "one-pound ground lamb" asks which case. Pounds or packs that make whole cases are turned into cases (60 lb of 5 lb is 2 cases); others are asked about.

### 12.4 Shanks in packs

Front shanks, hind shanks, and labeled hind shanks are ordered and counted in packs: 2 shanks per pack, one pack counts as one. The carcass balance still works in shanks per lamb (2 front, 2 hind), so a pack uses 2 shanks. Every place shanks are counted in pieces is listed for Lucas before anything changes.

On This week (change request 10/21/26), the carcass balance shows front and hind shanks in packs, to match the orders: need, get, and short or extra (week of Oct 19: need 110 packs, get 82, short 28), and the summary line reads "Front shanks short 28 packs". The math stays in shanks. When another product uses shanks, a line under the table says so: "Includes 8 front shanks (4 packs) for 4 whole lambs." The pack size comes from the shank products (`pieces_per_pack`), not a fixed number.

**Mixed Shanks, and packs against pieces (Lucas, 11/10/26).** Every shank product is ordered in packs (Lucas: "always in packs"); Mixed Shanks was set up in single pieces with packs as its other unit, so the 11/9 grid added packs and pieces together (47) and its labels read "8 Mixed Shanks" with no unit. Lucas sets Mixed Shanks to packs in Setup > Products (an order line with no unit of its own then reads in packs: Bothell's 15 is 15 packs). In the code: a line in packs on a product counted in pieces, or the other way round, converts by the product's `pieces_per_pack` (8 packs is 16 pieces; before, a pack line counted as that many pieces), everywhere `toProductUnit` is used (labels, the grid's totals, Packing, the lamb count). A line in single pieces that doesn't make whole packs ("15 Mixed Shanks" at 2 a pack) is flagged on This week ("Not whole packs: ... Check what was ordered, and enter it in packs"; `notWholePacks`). Labels and reports show the unit for anything not counted in single pieces ("8 packs Mixed Shanks").

### 12.5 Box label list (printed)

- Kathy prints a customer label for every box before packing day. Each label has two lines: the customer (with the location and store number for chain stores, e.g. "PCC #02 Kirkland"), then the count and the product's label name, e.g. "10 Single Pack Rack (Cap ON)".
- `products.label_name`: what is printed on the label. Defaults to the product name; Kathy edits it in Setup.
- A "Box Label Report" page for the selected week, linked from This week (`/packing/labels`).
- One table per product that has orders that week, in box label category order (12.7; before 12/2/26, the order form's product groups). Products with no orders are left out.
- One row per box (one row = one label): label line 1 (customer and location), label line 2 (count and label name, in the product's unit; pounds shown as "45 lb"), box type, "1 of 2" when a customer gets more than one box of that product, and a checkbox.
- Within each product, customers sort by pallet group, then name.
- Header: week, invoice number if set, printed date and time, total labels.
- A `needs_checking` cell is treated as "not used" when splitting (change request 10/21/26); it is never a warning on its own.
- A product with no usable box limit (Heart, Liver, Kidney with only pound limits and no weight per pack) still gets a normal table in its usual place: one row per customer, box "?", light red, with a red note under the heading ("Box size not worked out. Needs a weight per pack in Setup > Products, or a pack count in Setup > Boxes. One label per customer for now; a large order may need more than one box."). These labels count in the total, marked "(3 products without box sizes)". A short line at the top names them and links to their tables (10/21/26).
- One line at the top, instead of "can't check weight" on each table, when some products have no weight per piece: "Weights per piece aren't set for some products, so the 45 lb limit is only checked for products sold by the pound." with a link to Setup > Products.
- Under that, when any `needs_checking` cells exist, one quiet line: "Some box sizes are still to be checked in Setup > Boxes (30)." with a link.
- Print layout: portrait, letter, 11 pt minimum, tables flowing in two columns, a table never split across a column or page, darker row lines than the current grid, row shading as on the Setup grid.
- When labels are printed, a fingerprint of the list is saved. If orders change afterward, This week and the report show "Orders changed since you printed labels".

### 12.6 Printing box labels (Avery 5963) (change request 10/23/26)

Kathy prints box labels on Avery 5963 sheets: 4" x 2", ten per US Letter sheet, 2 columns x 5 rows. Each box row on the Box Label Report is one label, printed in report order (grouped by product).

- **Sheet**: top margin 0.5", left margin 0.15625", labels 4.0" x 2.0", 0.1875" between the columns, no gap between rows. Positions 1 to 10, left to right, top to bottom.
- **PDF**: drawn in code with pdf-lib (`lib/labels/avery5963.ts`), exactly US Letter with no added margins, so browser scaling can't shift it. It opens in a new tab to print; next to the buttons: "Print at Actual size / 100%, not Fit to page."
- **On each label** (inside 0.18" padding; layout of 10/24/26, `layoutLabel` in `lib/labels/avery5963.ts`):
  - **Destination** (top): customer and location together as one name, all bold at the same size ("PCC #10 Issaquah"; just the customer when there's no location). Starts at 22 pt; wraps to a second line before shrinking; shrinks only if two lines still don't fit (14 pt, and smaller rather than cut anything off). The text sits just above a thin rule, so the destination is in the same spot on every label.
  - **Item** (middle): the quantity in a solid black rounded box (5 pt corners, 0.85" x 0.66"), white bold number about 36 pt, with its unit ("lb", "packs") smaller underneath so the number stays large. The product's label name in a forest green rounded band (#3B5E27, 5 pt corners) to the right, the same height, 0.07" from the box, out to the right padding: white bold, 19 pt down to 11 pt, up to two lines, centered.
  - **Bottom line**: left, the box count: "BOX 2 OF 3" in white bold uppercase 10 pt in a barn red rounded tag (#7A3327, 4 pt corners, 0.21" tall, 7 pt padding) when the order takes more than one box; plain "Box 1 of 1" in regular 9 pt otherwise. Center, the label number as "label 14" in small gray (6.5 pt), no "#" (it was confusing next to PCC store numbers; for the office only). Right, the box type in a small outlined tag, bold uppercase 9 pt: MVM, ROLL STOCK, JERKY, WHITE, BABY (MVM and Roll Stock are correct as named, though some paperwork says "Mohawk" and "Rollstock", Lucas 10/23/26).
  - A label never shows a question mark. A product with no box size (Heart, Liver, Kidney, or one sold in packs with only pound limits and no weight per pack) prints one label per customer with the amount, and the box type tag is left off; the Box Label Report still shows "?" so Kathy can see what needs a box size (Lucas, 10/24/26).
  - A label prints the customer exactly as it's stored: "Port Townsend" is a customer of its own with no chain, so its label says just that.
- **Label numbers**: each box row gets a number for its week (1, 2, 3...), shown on the report row ("#14") and on the label ("label 14"). A number belongs to its box (customer | product | box number), is given out once in report order, and is never reused or moved, so when an order changes the other labels keep their numbers (`box_labels`, `assign_box_labels`).
- **Choosing what to print**: "Print all" and "Print selected"; a checkbox on each row; "Select all", "Clear", "Select changed", "Select product", "Select customer", and a range box ("14-20"). "Start at label" (1 to 10) is a small 2 x 5 grid to tap, so a partly used sheet can be reused; after printing it moves on to the next empty position.
- **Print tracking**: after printing, each row shows "Printed Oct 23, 3:05 PM by Kathy". Every print is logged (`label_prints`: label number, date and time, who, first print or reprint). If an order changes after its labels were printed, the affected rows say "Changed since printed" in red, so Kathy knows to reprint them. Printing all labels also marks the week printed for This week's Box labels step.
- **Rule**: labels are never edited directly. Corrections go through the order, so the report, the labels, and the packing record agree.
- **Printer settings**: My account has a printer offset (X and Y, inches, default 0) added to every label, kept on that device. "Alignment test" prints dashed outlines of all ten positions on plain paper.
- **Numbers need signal**: the report works from the phone's copy offline, but numbering and printing labels need a connection.

### 12.7 Box label sheets by category (Kathy, 11/29/26; Lucas, 11/30/26)

Kathy files the printed labels by category in hanging folders, and the sheets go on clipboards at Mohawk Monday morning. Continuous printing put two categories on one sheet, so she cut sheets apart.

- **Categories** (`label_categories`: name, print order `sort`, one `is_default`): Legs, Shoulders, Loins, Shanks, Trim, Misc. Only for the label sheets; `products.group_name` (order form, P&L, the lamb count) is unchanged.
- **Each product's category and place**: `products.label_category_id`, `products.label_sort`. A product with no category prints in the default (Misc). Kathy's order: Legs: BI, BNLS, then AO (the H-out legs). Shoulders: BNLS, BI. Loins: Whole Loin, BNLS Loins, Short Loin, Boneless Sirloin, Tenderloin, the chops, then the racks (Lucas: chops, sirloin and tenderloin go with Loins). Shanks: Front, Hind, Labeled Hind, Mixed. Trim: Le Trim, Trim 5, 6, 10 lb. Misc: ground lamb, stew meat, whole lambs, Heart/Liver/Kidney, then the rest. Organ Grind is in Misc.
- **Order everywhere**: the label list (report, label numbers, packing sheet) goes category by category, then each product's place, then customers in the shared customer order. New weeks' label numbers therefore run in sheet order.
- **Print all** offers "Start each category on a new sheet" (default) or "Print continuously". By category: each category starts at position 1 of a new sheet; the rest of its last sheet is left blank (nothing printed); categories with no labels are skipped; "Legs · page 1 of 2" prints small in the 0.5" top margin, off the labels. Start at label doesn't apply.
- **Reprints print continuously** from Start at label (Lucas, 11/30/26): Print selected, Select changed, and **Print one category**.
- **Setup > Box label sheets** (admins only; a database trigger stops anyone else moving a product): drag the handle (mouse or finger) to reorder categories or move products within or between them; arrows and "Move to" do the same. Rename, add, delete (its products go to the default). Heart, Liver, Kidney move together (one label). Undo on moves.

## 13. Le Trim plan (change request 10/25/26)

Le Trim is made by hand from what's left over after the other orders: extra shoulders (boned out) and extra legs cut in half, each with trim. Kathy decides the mix each week. The app shows what's spare, checks what she enters, and puts it on the cut sheet. It never changes the lamb count (Kathy works the count out herself for now).

- **Screen** (`/week/le-trim`, a "Le Trim" step on This week when Le Trim is ordered): big numbers for Le Trim ordered (lb and 10 lb packs), extra shoulders, extra legs (and the most half legs they make), and extra trim. Extra trim is marked **Estimated** until Kathy types the actual figure from the kill sheet.
- **What Kathy enters**: shoulders, half legs, and trim (lb). Half legs show as "= N legs cut in half" (legs = half legs / 2, rounded up). Trim shows "About X lb" from the settings, with a button to use that figure. These are what she actually used, so over time the history shows what's routine.
- **Suggest** (optional): shoulders first, then half legs, one per pack ordered, trim from the settings. It only fills the boxes; nothing is saved until she taps Save.
- **Checks** (live, warnings only, never block saving): pieces vs packs ordered; shoulders vs extra shoulders; half legs vs what the extra legs make; trim used vs trim spare ("about" while estimated).
- **Saving**: one record per week (`le_trim_plans`: shoulders, half legs, legs, trim lb, estimated trim, actual trim, who and when). It can be changed any time in the week. Saved, it comes out of the week's extras (shoulders, legs and trim `need` go up; the lamb count does not) and adds "Bone out N shoulders for Le Trim" and "Halve N legs for Le Trim" to the top of the cut sheet. A change after the sheet was sent shows as changed since sent.
- **Before it's saved**: This week says "Le Trim isn't planned yet. Some of these extras will go to Le Trim."
- **Settings** (Setup > Le Trim): trim with each shoulder (default 5 lb) and with each half leg (default 6.5 lb). Only used for the estimate and Suggest.
- **Open**: whether a pack takes one shoulder or half leg (Suggest and the first check assume one per 10 lb pack); whether "extra shoulders" should mean every spare shoulder or only those not set aside for the freezer, grind, or half and whole orders (today: every spare shoulder in the balance); the two trim figures.

### 13.1 Le Trim by weight, and extra lambs (change request 10/29/26; migration 20261030000300)

Replaces the piece-per-pack model above. The old app counted Le Trim's shoulders (one per 10 lb, and at first half a pound of trim per pound) on top of every other order's demand instead of from what was spare, and counting all Le Trim pounds as trim gives about 145 lambs for 11/2/26: that is what Le Trim must never do again.

- **By weight** (`lib/calc/leTrim.ts`, `leTrimNeed`): from the balance worked out without Le Trim, use spare trim first (lambs x trim per lamb, less trim other products use: ground lamb, plain trim; Organ Grind uses no trim part, so it never reduces it), then spare boneless shoulders, then spare half legs, each only as many as needed. "Spare" is what no other order uses. What's still not covered is the shortfall; the extra average-size lambs that would cover it = shortfall / (trim per lamb + 2 shoulders + 2 legs), rounded up (28 lb a lamb at the defaults).
- **Settings**: trim per lamb is the Trim part (Setup > Parts, 5 lb); average boneless shoulder 5 lb (`app_settings.le_trim_shoulder_lb`) and average boneless leg 6.5 lb (`le_trim_leg_lb`, 3.25 lb a half), in Setup > Le Trim. The old two trim settings are no longer used. OPEN: the 5 lb shoulder (Chris saw about 4 lb on 10/26 with lighter lambs). OPEN: shoulders before half legs is an assumption (`LE_TRIM_USE_ORDER`).
- **Never adds lambs.** This week and the Le Trim screen say, for example, "Le Trim is short approximately 272 lb. Approximately 10 extra average-size lambs would cover it." Every count says average-size lambs: smaller or bigger lambs need more or fewer.
- **In the balance**: with no plan saved, the worked-out mix comes out of the extras, so the balance shows the shoulders and legs going to Le Trim. A saved plan (what Kathy actually used) replaces it and goes on the cut sheet as before. Suggest fills the worked-out mix; the checks are by weight. The kill sheet's actual trim, once typed, replaces the estimate.
- **Extra lambs** (`week_extra_lambs`, on This week): a number, a reason (Le Trim, Freezer stock, Small lambs, Half/whole orders, Other) and an optional note; any number of lines. They go on top of the count from orders ("55 for parts + 16 extra = 71 lambs") and so into the producer message. Their parts are supply in the balance, so Le Trim and every product use them before any shortfall; what nothing uses shows as extra. "Your number" is taken as typed (separate). Once the week has a cut sheet, Kathy puts the extra lambs in her sets; if the sets have fewer lambs than orders plus extra lambs, This week says so.
- **How N was worked out** (This week, under the count, closed until tapped; `lib/calc/working.ts`, the same rules as calcWeek): each part that can set the count with its need product by product ("Whole Lamb 4 x 2 = 8 + BNLS Legs 62..."; for whole loins, plus the larger of racks and short loins), over what one average-size lamb gives, rounded up, and which part sets it; the parts that never set the count; the count (parts + carcass + extra lambs by reason); Your number or the cut sheet when used instead; Le Trim; products not counted. Pieces show whole on This week (needs round up; less than a whole piece spare is even).
- **Carcass balance report** (Print and download, Weekend cut sheet card, and a link in This week's full balance; `lib/calc/carcassReport.ts`, the page `CarcassBalance.tsx`, the download `carcassBalanceTable`; layout per Lucas 10/29/26): a summary (lambs to bring broken down: for orders, extra by reason, carcass, uncut; the cut lambs; what sets the count; every part covers its orders or what's short; the two tightest main cuts; parts per lamb still starting guesses; a table Part | From N lambs | Orders take | Left over, grouped Main cuts / Comes with every lamb), then each part as a subtraction (From N lambs, minus each product and Le Trim (Kathy's plan or worked out), = Left over or Short). Whole loins end at = Cut into racks and short loins; racks and short loins start from those, with the note to take 1 off both to keep a whole loin uncut. Shanks in packs with the shanks in brackets (also on This week's Extra cuts line), trim in lb, pieces whole, product sizes read "Ground Lamb (1 lb packs)". A Le Trim section: units of 10 lb, what fills them by weight, and the difference. Parts not ordered on one line at the end. Each part kept on one page when printed. Numbers the same as This week's balance. Not changed (reported 10/29/26): hind shanks from the lambs count every hind shank as coming off; no leg product (BI, AO, BNLS, Whole Lamb) keeps one in the balance; only the cut sheet's shank-on lines know.
- **Results** on real orders: 10/19 and 10/26 covered by what's spare; 11/2/26: 55 lambs from orders, Le Trim 720 lb short approximately 272 lb, approximately 10 extra (65). Tests A to D in `lib/calc/leTrim.test.ts`.

### 12.7 A weight for every box (change request 10/26/26)

Chris scans every box. The paper packing copy is the backup for when the internet is down, so it gets a blank for every box's weight, not one per product.

- **Layout**: one row per product per customer: the product, what was ordered and how many boxes, a Done box and a Not filled box; then a weight blank per box with the box's label number in small type above it; then **Total lbs**. Rows wrap when there are more blanks than fit. Blanks are 0.8" x 0.6" (seven across beside the product on Letter paper) to write in with gloves on. Pallet and Initials boxes per customer.
- **Known box count** (the product has a box size, so the box label list has its boxes): one blank per box with its label number, then spare blanks (default 2) with an empty "Label #".
- **Unknown box count** (no box size): blanks (default 6, or the product's own number) with an empty "Label #", and a "box count unknown" note. Pound products follow the same rules; one with a box size counts as known.
- **Settings**: `app_settings.pack_unknown_blanks` (6), `pack_spare_blanks` (2), `products.pack_blanks` (per product, null = the setting), in Setup > Boxes.
- **Label numbers**: from `box_labels` (12.6). Packing and the paper copy number any boxes that don't have one yet, the same way the report does, so they match; the packing copy kept on the phone includes them.
- **Type in from paper** (`/packing/paper`): the same rows, customers and products in the same order, blanks with the same label numbers (an input where the paper has "Label #"), the total worked out, and "+ Add a box". Saved through the outbox like the rest of Packing.
- **Storage**: each weight is its own `packing_weights` row with `slot` (which box of the customer's product, its place on the sheet) and `label_no`. Scans and the weigh panel put a weight in the next empty box. Products never share a box. The layout is `lib/calc/packSheet.ts`.
- **Packing record**: a Box weights column lists each box ("#14 22.4 · #15 21.9").

## 14. Scan-to-pallet routing (change request 10/26/26)

Boxes come off Mohawk's roller grouped by size, not by customer. Chris scans each box and carries it to the right pallet. Direct customers get their own shipment; every PCC store ships together on pallets to a distributor, who breaks them down and sends boxes on to each store, so one pallet can carry many stores' boxes, each with its own store label. A later planner will plan pallets from box sizes; everything here is ready for it.

### 14.1 Data
- **Distributors** (`consolidation_points`), set up in Setup > Ships to. One to start, "PCC distributor"; it will be renamed. Nothing keys off the name.
- **Ships to** (`customers.ships_to_point_id`): Direct (null) or a distributor. Every PCC location starts at the PCC distributor. Replaces pallet groups.
- **Shipments**: a ship-to (the location if Direct, else the distributor) for a week, with a ship date. Ship dates are blank for now (Lucas, 10/26/26); a ship day per customer can be added later. A shipment is made when its first pallet starts.
- **Pallets**: per week, a tag Chris writes on it ("P3"), a status (planned, open, full, shipped), and blank size limits (length, width, max height, max weight). `pallet_shipments` links them, so a shipment can have several pallets and the planner could combine shipments. "Pallet X of Y" is now only printed on the manifest (counted).
- **`pallet_plan_lines`** (pallet, customer, product, box type, planned boxes): empty until the planner. Scanned boxes stay in `packing_weights`; plan lines are never overwritten with actuals.
- **Box types** get blank length, width, height and max weight; the 45 lb cap stays.
- **Each scanned box** records its customer (through its order), pallet, box type, and how it was routed (`route`): suggested (only one store needed it), other (tapped from several stores), picked (by hand from the full list), locked (store picked first), or unassigned. Since 11/10/26 a tapped box also keeps `offered`, the stores on Chris's screen as shown ("#12 Redmond, #17 Burien, Emerson"). `suggested_order_id` (before 11/10/26) was the app's hidden first choice, never shown to Chris; it no longer explains anything and isn't sent.
- **Unassigned boxes**: no open order needed them. Saved with the week and no order; Kathy gives each to a customer on Pallets (Lucas, 10/26/26: what extras become is open).

### 14.2 Scan flow
1. Scan; the label is read as before (GTIN, weight, pack date, serial, lot). Duplicates, unknown GTINs and lots are handled as before.
2. Customers this week that still need this product: in boxes when the box count is known (planned boxes minus boxes scanned), else in pounds (pound orders, or the product's weight per piece), else open until the line is marked done on Packing.
3. (Since 10/26/26, after three boxes went to the wrong store) More than one store needs it: nothing is chosen; big store buttons sorted by PCC number, each with its label number, and Chris taps the store on the label. Exactly one: chosen for him. A box that would put the store over its order stops for "Pick a different store" or "Yes, add it anyway". Scanning a box again shows it with That's right, Wrong store, Wrong pallet and Remove scan; Move changes the store and pallet. The ranking below is kept only as "what the app would have chosen" in the log.
   The ranking: soonest ship date first (no difference until ship dates are set), then the customer furthest behind on their whole order (boxes packed over boxes planned), then by name. Runner-ups are smaller choices below. Shown as "needs 2 of 3 boxes".
4. The pallet for that customer's shipment: (a) a planned or open pallet with a planned box still to fill for this customer and product, (b) the open pallet that already has this customer's boxes (a PCC shipment fills several pallets, each with its own stores; Lucas, 10/26/26), (c) the newest open pallet for the shipment, (d) none: "Start pallet for [shipment]" with a tag box (the next "P" number offered; a tag already used this week is warned about).
5. The card shows the pallet tag very large ("→ P3"), the customer as stored (the box's label), the label number and "needs X of Y", and "via PCC distributor" for a distributor's shipment. One tap: "Put on P3".
6. No customer needs it: "No open orders need this product", with "Save as unassigned" and "Pick customer anyway" (warns when it's more than ordered).
7. Saved as before (lot, audit trail, offline queue), plus customer, pallet, box type, box number and label number. Straight back to scanning.
8. "Different pallet" on the card lists the shipment's other open pallets with the stores on each, and New pallet. "Move to..." on a scanned box moves it to another pallet (it works offline).
9. "Pallet full" on any open pallet (Scan boxes and Pallets): the next box for that shipment asks for a new tag.
9. Never assigned without a tap. How the store was chosen is kept with the box (`route`, and `offered` for a tapped box; 11/10/26).
10. **Lock to a customer**: scans go straight to that customer and its shipment's open pallet, with no card (a card only to start a pallet), until unlocked. Products not on their order ask first, as before.

### 14.3 Pallets view (`/packing/pallets`)
Each pallet's tag, shipment, boxes, weight and status (Full, Open again, Shipped); a distributor's pallet shows boxes and pounds by store. **Print manifest**: one pallet per page with the tag large, ship-to, boxes and pounds; a distributor's pallet lists its boxes grouped by store (label, product, lb, lot) so the distributor can break it down. Warns when scans haven't uploaded yet. Unassigned boxes are listed with "Give to...".

### 14.5 Plan pallets for the week (Lucas, 10/26/26)
On the Pallets page, for each shipment: add pallets by tag (planned until the first box goes on) and choose the pallet for each store (`pallet_customers`; one pallet per store a week). "Start from last week's pallets" copies last week's tags and stores, for the stores ordering this week. Chris (at Mohawk) or Kathy plans it. Routing sends a store's boxes to its planned pallet first (until it's full or shipped). Nothing prints on box labels: the pallet is only useful at Mohawk, and label space is needed for the distributor and stores.

### 14.6 Pallet shipping manifest (change request 10/26/26)
One page, `/packing/pallets/manifest` (`?week=`, `?pallet=` for one pallet, none for every pallet of the week, `?print=1` opens the print dialog), drawn by one component (`app/(app)/packing/pallets/Manifest.tsx`) with the grouping and totals in `lib/calc/manifest.ts`. Opened from Pallets ("Print Manifest" on each pallet, "Print all manifests") and from Print and download ("Pallet manifest": pick a pallet, print all for the week, save as PDF through the print window, or download a CSV of the boxes: pallet, customer, box ID, lot, product, net weight).
- Header: company, pallet tag (and X of Y in its shipment), week, a ship date line (ship dates aren't set yet), ship-from address (Setup > Ships to; blank prints lines to write it on), ship-to (the distributor or customer; no addresses are stored), received by and date lines.
- Body: every scanned box on the pallet, by customer (stores as stored, "PCC #10 Issaquah", sorted by number), rows by product: box ID (the barcode serial, else the label number, else "No label number" for a typed box with none; whether a box was scanned or typed is shown in the app and the audit log, not on the paperwork; 11/10/26), lot, product, net weight to two decimals in lb. A box with no weight shows MISSING in bold, with a warning at the top. Totals per customer and for the pallet. Only recorded weights are used. Column headings repeat when a customer runs onto the next page.
- Footer: "Copy 1 ships with pallet / Copy 2 retained." One pallet per page.
- "X of Y" (Lucas, 11/10/26): a pallet's number counts every pallet going to the same distributor that week, in tag order (P1, P2, P3 are "Plymouth 1, 2, 3 of 3"), and is the same on the manifest, the pallet labels and the cross dock sheets, whichever pallets are printed and whatever day each ships. (P2 printed alone used to say "Plymouth 1 of 1": only the pallets being printed were counted.) A distributor's short code ("PP") is never printed by itself: the paperwork prints its full name ("Plymouth Poultry").
- Before any pallet paperwork prints (manifests, pallet labels, cross dock sheets; also shown on Packing), on screen only, with "Print with this warning?" (11/10/26): every box of the week on no pallet, by customer, product and box ID (six named, the rest counted); and for each pallet with stores planned onto it, its boxes against those stores' boxes, saying which differ and where they are ("P2: 42 boxes packed for its stores, 41 on its manifest. Not on P2: PCC #12 Redmond, Front Shanks (Label 38), on no pallet."). A pallet with no stores planned onto it isn't checked.

### 14.4 Offline
The phone keeps the week's orders, packed boxes, label numbers, pallets, shipments and plan lines, and works out suggestions itself. Scans, new pallets and "Pallet full" queue on the phone and upload when back in range; all Packing pages are kept on the phone once Packing opens with signal. Two phones packing the same line, or using the same tag, are saved and flagged for Kathy (`over-packed`, `pallet-tag`), never refused.

## 15. Invoicing (change request 10/28/26)

The full plan, with the schema, screens and stages, is `docs/invoicing-plan.md`. Built in three stages (foundation, drafts, lifecycle), stopping for review after each. Out of scope: invoices for half and whole lamb households, sales tax, emailing invoices.

### 15.1 Rules (decided)
- Bill from the week's box records: every box, scanned or typed. One invoice per location; each location (every PCC store included) pays its own. No billing groups for now.
- Each product has a price unit: per lb (most), per case or per each, set in Setup > Products. Per lb bills the sum of the boxes' net weights; per case bills one case per box (a pepper-stick box is always one case).
- An ordered product with no boxes is a shorted line at $0, whether it was marked X or not.
- Prices: a default price per product and optional customer prices, each with an effective-from date. A line uses the newest price effective on the invoice date (the customer's own, else the default), copied onto the line when finalized. No prices are seeded; a missing price shows "Price needed" and blocks finalizing.
- Line total = billed quantity x unit price, rounded half up to the cent, once per line; the invoice total is the sum of line totals. Exact decimals (`numeric`) throughout, never floating point.
- Invoice number: one number per week (`weeks.invoice_number`; 10/19/26 = 3000, 10/26/26 = 3001; each week suggests the last + 1) plus the location's 3 to 5 character code: "3001-NEWP". A reissue adds -R1, -R2. The full number is stored on the invoice when it's made, and can be changed.
- Invoice date starts as the Tuesday after packing and can be changed. Terms default to Net 15 (Setup > Invoicing), changeable per customer; due date = invoice date + terms.
- Statuses: Draft, Finalized, Sent, Partially paid, Paid, Void. A finalized invoice's lines never change; corrections are Void (with a reason) and Reissue, or a credit line later. Manual lines need a note. Payments: ACH, check or other, with a reference; partial payments allowed. Everything is logged.
- A Billing role (Invoices and Prices change) and Invoices and Prices permission areas. Nobody's role is changed (everyone stays Admin until Lucas changes them).

### 15.2 More rules (Lucas, 10/28/26, second answers)
- Bill what went out on the delivery, never what was ordered. Per each bills the pieces packed (the count typed on Packing); with no count the line shows "Count needed" and blocks finalizing. Backorders aren't billed.
- Freezer pulls are billed at the product's price per lb, like any other box.
- Any line can take a discount (a dollar amount, or a percent rounded half up to the cent), with a note: line total = round(quantity x price) - discount.
- No bill-to addresses yet: the name only. Remit-to and business details are editable in Setup > Invoicing. Nothing is taxable.
- Invoice codes, a week's invoice number, and an invoice's own number can always be changed (logged, still unique). Madison Valley is #22.

### 15.3 Stage 1, as built (migration 20261028000100)
- Areas Invoices and Prices; role Billing (Invoices and Prices change; Orders, Packing, This week, Customers, Print and download, Setup view). Office: Invoices and Prices view. Packing and Viewer: off. Nobody's role was changed.
- `weeks.invoice_number` (unique; set with `set_week_invoice_number`, which Billing may call), `customer_billing` (code, bill-to, terms, box detail), `invoice_settings` (business, remit-to, Net 15, invoice note), `products.price_unit` (`billed_by_weight` kept for now, unused), `prices`.
- Setup > Prices, Setup > Invoicing, the price unit on each product, and "Invoice codes" on Print and download. Price lookup and exact money in `lib/calc/prices.ts`; numbers and codes in `lib/calc/invoiceNumbers.ts`.

### 15.4 Stage 2, as built (migration 20261029000100)
- `invoices` (one live invoice per location per week; number as made, changeable and unique; status draft for now; invoice date starting the Tuesday after packing; memo; fingerprint) and `invoice_lines` (packed, shorted, manual; boxes, billed quantity, price unit; unit price on manual lines only until finalizing; discount as an amount or a percent, with a note; not on the order). Lines change only while the invoice is a draft; only a draft can be deleted.
- `make_invoice_drafts(week)` makes a draft for each location with boxes (or per each pieces counted) and no invoice yet. Locations that ordered but had nothing packed get no invoice and are listed on the Invoices page. `update_invoice_draft(id)` rebuilds the packing lines, keeping manual lines and each product's discount and note. `invoice_fingerprints(week)` tells which drafts are out of date.
- A draft's packed lines are priced on screen from Setup > Prices on the invoice date (`lib/calc/invoice.ts`), so a price entered later shows at once. Price needed and Count needed lines are left out of the total ("Total so far").
- Screens: Invoices (in More: Make drafts, Update out of date, Print all, the week's boxes and weight against the box records), one invoice (the printout with DRAFT; invoice date, number, note for the customer, discounts, lines added by hand, Update from packing, Delete draft), and the box detail page for locations with it on. Invoices and invoice lines are in Export all data.

### 15.4a Packed together (Lucas, 10/29/26; migration 20261029000200)
- Heart, Liver and Kidney are packed in one box (`products.packed_with` = "Organs", set in Setup > Products as "Packed in one box with"). One box of any of them, scanned or typed, is the store's order for all of them: on Packing each of their lines counts as packed ("Packed 10.95 lb in one box with Liver, Kidney"), and scanning suggests stores that still need any of them. Box sizes don't apply to them for now. Kathy fills them from what Mohawk has, so labels wait until then.
- The box label list, the paper packing copy, Type in from paper and the boxes scanning fills show them as one item: one label per store ("8 Heart, 8 Liver, 6 Kidney", no box size), one row with one box, under the group's first product (Lucas, 10/29/26).
- One line and one box everywhere it's packed, scanned or listed (Lucas, 11/10/26, after Burien showed "9 of 9" lines with 8 boxes and its HLK box printed as "Kidney"). Orders keep three separate quantities (Bellevue: 12 livers, 8 kidneys, no hearts). Packing shows one row per store, "Heart / Liver / Kidney · 1 box", with "Ordered: 3 Heart, 3 Liver, 3 Kidney" under it, and counts as one line there and on This week. The box is named for what that store ordered ("Liver / Kidney" for Bellevue; all of them when the store isn't known) on Packing, Scan boxes, Pallets, manifests and their CSV, and the paperwork warnings, whichever product Mohawk's barcode was taught as (Kidney). The packing record puts the box on the first of them on the order; the others read "In one box with ...". A box of any of them is on the order when any of them was ordered. `lib/calc/packTogether.ts` (`boxName`) and `lib/calc/packing.ts` (`packRows`).
- The box label (Kathy, 11/11/26): a line for each of Heart, Liver and Kidney, ordered or not, with what was ordered and a blank "Sent: ____" beside it ("Heart  ordered 3 pk  Sent: ____"). Kathy writes what she sends once she knows how many came off the lambs, which is often not what was ordered. (Before: a column for each one ordered, its box under the name.)
- Fill status (Kathy, 11/11/26): a scan records the box's weight, not the packs in it, so a scan alone never shows Heart, Liver or Kidney as filled. Packing reads "Box packed, 10.95 lb, count not recorded", in a plain row with no tick. Typing the packs on the weigh panel stays optional; with counts it reads "Box packed, 9 lb, sent 10 Liver, 8 Kidney". The box still counts as packed for the store's box count and "All packed".
- One price for the group, on its first product by sort (Setup > Prices shows one row, "Heart, Liver, Kidney"). The invoice has one line for the group: boxes and weight only (no ordered amounts), with the packs counted on Packing under it if typed ("2 Heart, 5 Liver"). With no organ box, the line is Not shipped, naming what was ordered.

### 15.4b Stage 3, as built (migration 20261030000100)
- Finalize (`finalize_invoice`): needs a number, no Out of date, a price and a count on every line. Copies each line's price on the invoice date onto the line, the boxes into `invoice_boxes`, and the name, bill-to, box detail setting and business details into `invoices.issued`; sets the terms, due date and total (each line rounded half up to the cent, less its discount; `invoice_line_total`, the same as `lib/calc/invoice.ts`). After that the lines, note and what was issued never change; the invoice date (the due date follows) and number still can. A finalized invoice is never deleted.
- Status changes only through the functions: Finalize, Mark sent / Mark not sent (`mark_invoice_sent`), Void with a reason (`void_invoice`; refused while it has payments: delete them, then record them on the reissued one), Reissue (`reissue_invoice`: a new draft from packing as it is now, numbered -R1, -R2, with the same date, note, added lines and discounts).
- Payments: date, amount (cents), ACH, check or other, reference, note; partial and more than owed allowed (with a question). Paid and Partly paid come from the payments. If packing changes after finalizing, the invoice says so (Packing changed) and keeps what it was finalized with.
- Screens: the invoice page (Finalize with what's missing in plain words; Mark sent; Payments; Void; Reissue; VOID across a void one; payments and the balance on the printout), Invoices (status words, void invoices listed below), Open invoices (any week, money owed, days overdue; by number, due date or location). Print and download, "Tuesday, invoices": the week's invoices, Open invoices, and Invoice lines for QuickBooks (one row per line for a date range, in QuickBooks Online's import columns; a discount is its own row). Payments and invoice boxes are in Export all data.

### 15.4c Stand-alone sales (Lucas, 11/20/26; migration 20261125000300; plan in `docs/stand-alone-invoices-plan.md`)
- An invoice for products sold with no order (boxes from the freezer, say): Invoices > **New sale (no order)**, pick a customer already in the app and the invoice date (today to start). One-off buyers are added as ordinary customers for now; a better way for them is still to come.
- `invoices.sale_no`. Packing never touches a sale: it isn't refilled or deleted by the live drafts, and it doesn't count toward one invoice per location per week, so a location can have its weekly invoice and any number of sales.
- It belongs to the order week holding its invoice date; while a draft, changing the date moves it (new week, new sale number). Number: the week's number + the location code + -S1, -S2 ("3005-EMER-S1"); reissue adds -R1; changeable like any number.
- Lines: pick a product from the list (Heart, Liver, Kidney as one) and type the pounds, cases or pieces (whole cases and pieces), boxes optional ('inventory' lines). Priced from Setup > Prices on the invoice date like a packed line; discounts and lines added by hand as usual. Finalize needs at least one line and adds no Freight line, no Mohawk charge and no boxes from packing. Reissue copies its lines.
- Weekly P&L: only a finalized (or sent) sale counts, as its own income row ("Emerson, sale 3005-EMER-S1"); a draft sale isn't projected income.
- Not yet: taking a box out of freezer inventory. Lucas (11/20/26): a sale line should take the box out of the freezer. Waits for the freezer box records (freezer Add/Count); built only after that, with Lucas's OK on how.
- Not yet: Emerson's held boxes (Lucas is asking Chris what has shipped).

### 15.5 Open questions
- DECIDED (Lucas, 10/29/26; migration 20261030000200): the cut sheet, manifest and invoices share one INV#, the week's invoice number (weeks.invoice_number). The cut sheet's INV# box sets it; cut_sheets.inv_number is no longer used.
- ON HOLD (Lucas, 10/29/26): Kirkland's store number and Kathy's OK on the invoice codes. Stage 4 (QuickBooks Online connection) is tabled until Lucas raises it again.
- OPEN: Kirkland's store number (#23 or #02); its code is PCC23 until changed.
- OPEN: Kathy's approval of the location invoice codes.

## 16. Lamb cost (change request 11/14/26) — tables and screens approved by Lucas 11/14/26

What UVL pays producers for each week's lambs, worked out from Mohawk's weigh sheet. A separate module: it only adds new tables, functions, a storage bucket and screens. It never changes an existing table, column, row or screen. Orders, Packing, the cut sheet, Le Trim, invoicing and every other existing screen never read from it, so removing it leaves the app as it was. It reads (never writes) `weeks` (the INV#, the week's lamb count) and `size_classes`.

Admin only to start: every table, function and the photo bucket allow admins only (`is_admin()`), not a permission area. Packing, Office, Billing and Viewer can't see it. Opening it to a role later is a separate change.

Safeguards: full backup of the live database before the first migration (taken 11/14/26: `backups/full_20261114T231122Z/`, all 53 public tables as JSON; not committed, it holds customer data). Each migration has a revert file in `supabase/rollback` that drops only what it added. Tested on the PGlite harness and a branch/preview before production (see 16.7).

### 16.1 Stages
1. Setup: producers, pricing settings, producer rate overrides. Nothing is calculated yet.
2. Weigh sheets: one per producer per kill, photos, the entry grid, the step-by-step pay calculation, adjustments, the week view.
3. Next: expenses, income, the weekly P&L page, and the "P&L Setup" rename.
4. Later, not now: yield, margin by INV#, a producer-facing view.

### 16.2 Setup > Lamb cost (stage 1)
- Producers: name, ranch name, contact (phone, email, address, as free text), active. None seeded; Kathy enters them. A producer with lambs on any weigh sheet can be turned off but not deleted.
- Pricing settings, each from a date on: base rate ($ per lb live; currently 3.00) and live weight factor (currently 2.02). A week uses the newest setting dated on or before its kill date. One starting row, 3.00 and 2.02, is entered (OPEN: from what date).
- Producer rate overrides, each from a date on: a producer's own $ per lb live, used instead of the base rate. None today. (OPEN: rate only, or the factor too.)
- As built (migration 20261114000100; revert in `supabase/rollback`): `producers`, `lamb_cost_settings` (one per start date), `producer_rates` (one per producer per start date). Admins only; changes in the audit log. Nothing seeded: with no setting yet, the form starts at 3.00 and 2.02 and Kathy picks the date. Lookups in `lib/calc/lambCost.ts` (`settingFor`, `producerRateFor`, `rateFor`). In Export all data (every table is, since 12/13/26).

### 16.3 Weigh sheets (stage 2; More > Weigh sheets) — Lucas's answers, 11/14/26
Same safeguards as stage 1: admin only, additive migrations only, no change to existing tables or screens, tested on a branch before merging.

- The starting pricing setting is $3.00 per lb live, factor 2.02, from Oct 1, 2026 (added by the stage 2 migration if no setting starts that day). The first sheet to backfill is dated 10/23/26.
- Mohawk's kill log is one sheet per producer per kill, with the producer's name at the top. A week can have several sheets: one for each producer and kill date. A sheet has a producer, a kill date, photos of the paper sheet (private Storage bucket `kill-sheets`, admin only) and every lamb's carcass weight as its own row, so a discrepancy can be traced to one lamb. The producer is set once on the sheet and applies to every lamb on it (no per-lamb producer, no "Estimated" split).
- Each sheet counts toward the order week (Thursday to Wednesday, named by its packing Monday and INV#) that contains its kill date.
- Entry grid like the paper log: columns of 20 rows with a heavier line after row 10. Enter moves down, then to the top of the next column. Number keypad on a phone. Running count and total carcass lb. Every add, change or delete of a weight is logged (who, when, old value).
- Size from carcass weight using Setup > Lamb sizes (ranges read from the text, ends included, "90+" open-ended). A weight in no range, or in more than one, shows "Unassigned". Kathy will fix the ranges.

### 16.4 Calculation (shown step by step on each sheet)
- Per lamb: carcass lb x live factor = live lb; live lb x rate (the producer's own rate if one applies on the kill date, otherwise the base rate) = base pay; base pay plus or minus adjustments = pay.
- The rate, live factor and where the rate came from are stored on the sheet when it's made (and again if its producer or kill date changes), so a later change in Setup never alters a past sheet. An admin can choose "Use today's Setup rates" on a sheet; that is logged.
- Adjustments: on one lamb or on the whole sheet; a dollar amount or $/live lb (per lamb: x that lamb's live lb; per sheet: x the sheet's live lb); plus or minus; a required reason (premium, dock, hauling, other; a note is required for other). Logged.
- Each lamb is worked out unrounded (exact decimals, never floating point). Only the sheet total and the weekly totals are rounded half up to the cent. Pure functions in `lib/calc/lambCost.ts` with unit tests.

### 16.5 Week view
The week's sheets (producer, kill date, lambs, carcass lb, pay), then each producer's head count, carcass lb, live lb, average carcass weight and pay, then the week total. Lambs by size, with Unassigned. A warning (never blocking) when the week's lambs across all sheets don't match the week's lamb count (the one This week shows).


### 16.6 Stage 3: weekly P&L (Lucas, 11/14/26)
Admin only, additive only, same safeguards. A P&L, not accounting: payment status is not tracked.

- Week rule: every dated entry (weigh sheet, expense, income) counts toward the order week that contains its date (Thursday to Wednesday, named by its packing Monday and INV#). Several entries in a week add up.
- Setup > Lamb cost is renamed "P&L Setup" (same page and address). It adds, each from a date on (newest on or before the week's packing Monday applies; set 0 from a date to stop one):
  - Per-lamb charges: name and $ per lamb, times the week's lambs on the weigh sheets. Starts with ALB/OSC at $1.80.
  - Percent-of-income charges: name and percent, times the week's total income. Starts with Marketing at 4%.
  - Expense categories: Butcher (Mohawk), Labor, Freight, Other to start. An admin can add, rename or retire (turn off) them.
  - The two starting charges apply from Oct 1, 2026, like the starting rate.
- Expense entries: date, category, amount, note. Any number per week. Butcher is entered here as needed.
- Income entries: date, customer (picked from the customer list, which is only read), amount, note. A stopgap until invoices are used. The customer's name is copied onto the entry and no link is added to the customers table, so deleting or changing customers works as before.
- Weekly P&L (More, printable, the usual week bar): income by customer; producer cost by producer (head count, carcass lb, live lb, average weight, pay); each calculated charge with its math ("103 lambs × $1.80"); entered expenses by category; total expense, profit, profit per head, cost per carcass lb. Each charge is rounded to the cent. Where something is missing the page says so instead of showing a misleading number: "No income entered", "No weigh sheet for this week", and profit, profit per head and cost per carcass lb wait for both.
- Not now: invoices feeding income, freezer in and out (built later: section 17), payment tracking, a producer-facing view.

## 17. Freezer boxes, Add to freezer, freezer counts, and the freezer value (Lucas and Kathy, 11/19-20/26)

Until now the freezer was a count per product (`freezer_log`). Boxes are now recorded too, so the app can tell a box that's already there, list what wasn't counted, and value what went in. Every box still writes its +count to `freezer_log` and every take-out its -count, so On hand, Half and whole and "Add or take out" work as before. Branch `freezer-count`; migrations 20261125000400 (boxes, take-outs, counts, value setting) and 20261125000500 (P&L adjustments to the freezer lines); revert files in `supabase/rollback`.

### 17.1 Add to freezer (Freezer > Add to freezer)
- Puts boxes in freezer inventory that didn't come through packing or an order. Scan them (same GS1-128 parsing as Packing: GTIN, weight, pack date, serial, lot; same beep and buzz) or type them in: product, how many in that product's unit (pieces, packs or pounds), weight, pack date, lot if known. Several in one go.
- Count and weight are both kept for every box (Lucas: the weight data helps with average weights). The count starts at the last count typed for that product, else weight ÷ lb per piece; a product counted in pounds uses the weight.
- Reason, default "Added manually": Found in freezer, Put away outside packing, Other (a note is required). The date defaults to today and can be changed.
- A box already in the freezer (same GTIN and serial) is refused: "This box is already in the freezer." A box packed for a customer (Emerson's held boxes) isn't added.
- An unknown GTIN is never an alert. An admin says which product it is and the app learns it. Anyone else picks the product for that box only; it's saved as "Product not confirmed", and Freezer shows admins a "Labels to confirm" list (`confirm_freezer_box` teaches the label and settles every box with it).
- Who and when: the audit log. Saved on the phone first and uploaded with signal (outbox), like Packing.

### 17.2 Packing leftovers (Lucas, 11/20/26)
- A box with no store (Not assigned, on Packing and Scan boxes) has "Leftover? Put in freezer": it asks how many are in it, then moves it off Packing and into freezer inventory in one step (`put_box_in_freezer`). It counts as that packing week's freezer income by itself. Nothing else in Packing changes.

### 17.3 Freezer counts (Freezer > Freezer count)
- Two kinds (Lucas, 11/20/26): a **stock-in count** scans boxes to add every one (the first count; the freezer log was empty on 11/20/26), and a **freezer count** (reconciliation) checks what's there against the app, for the whole freezer or chosen products.
- Scan each box; anything without a readable label is counted by hand by product. Nothing changes in inventory until the count is applied. Adds chosen during a count wait for Apply too (Lucas).
- A freezer count matches boxes the app has. A box it doesn't have is offered "Add to freezer" (an option, not an alert). A box packed for a customer shows as held, never added.
- Review by product: matched; found (whether it will be added; can be added here); held; not counted, each left as is (the default) or removed as Sold, Used, Discarded, Not found or Other (a note); totals in the app, counted, difference. A stock-in count's review lists what will be added, each can be left out.
- No signal in the freezer: scans are kept on the phone and upload when there's signal. The screen shows how many are waiting on this phone and on the other phones. A count can be paused and picked up again on any phone (one open count at a time, any number of phones; nothing locks to one, so a dead phone can't block it). Apply needs this phone's scans uploaded; other phones' waiting scans hold it too, unless an admin applies anyway.
- Each count is kept (`freezer_counts.results`): date, who, scope and what the review showed; opened from Freezer > Freezer counts.
- No notifications anywhere: differences show only on the review and the saved count.
- "Sold" only takes a box out of inventory (no invoice; invoices without an order are a separate piece of work).

### 17.4 Freezer value: 90% of the default sale price (Kathy's rule)
- Product put in the freezer counts at a percent of its default sale price (customer_id blank) on the day it went in, because some of it never sells at full price. P&L Setup > "Freezer value: percent of default sale price": 90% from 2026-10-08, dated like the other rates, admins only.
- Pound-priced products: weight × price × percent; case or each: count × price × percent; each box rounded half up to the cent. Products packed together use their group's price (Kidney uses Heart's, like invoices). No default price: no value, "No freezer value: no default price", listed in the week's checks.
- The value is kept on the box (`freezer_box_values`, read by admins and the P&L only). What comes out is taken back at the value it went in at, never today's price.
- A price entered later (Lucas, 11/30/26, migration 20261201000100): when a default price or the freezer percent is added, changed or deleted, every box that went in on or after its start date is priced again (boxes from before keep their value). A box that counts in a closed P&L week, going in or coming out, is held back with a note on its value ("Not re-priced: ... Reopen it to re-price."); reopening a week prices it again.
- Take-outs by count (Half and whole marked filled, "Add or take out") come out of the oldest boxes first; removing the log line puts them back.
- Freezer shows admins the freezer balance: what's in the freezer now, valued.

### 17.5 Weekly P&L: Into freezer and Out of freezer
(Changed 12/8/26: see 17.9. Out of freezer is now an expense and every take-out counts; Put away counts by default.)
- **Into freezer** (income): boxes counting as freezer income in the week (`freezer_boxes.week_id`): leftovers from Packing by themselves; any other add only when an admin ticks "Count as this week's freezer income" (on Add to freezer, or later on Freezer).
- **Out of freezer** (reduces income, because the P&L counts invoices as income and the sale of a freezer box is already on its invoice): boxes packed for an order (same GTIN and serial, by itself) or taken for a half or whole order that week, at the value they went in at, only if they counted going in. Other take-outs and count changes don't touch the P&L.
- Both open to "How this was calculated" (each box: weight or count × default price × percent = value), take adjustments, show in the activity log, and are saved with a closed week; a box or take-out that counts in a closed week can't change. They aren't part of a percent-of-income base (marketing).
- Worked example, week of Nov 16 (INV 3004): no box was recorded going in or out that week, so both lines are $0. The one real freezer move, Emerson's Mixed Shanks box (serial 2631310052, 32.6 lb, $7.55/lb default), would be 32.6 × 90% × $7.55 = $221.52 Into freezer the week it was put away and −$221.52 Out of freezer on Nov 16, while Bothell's invoice bills it as usual.

### 17.6 Who
- Admin and packing roles add to the freezer and run counts (the packing role's Freezer default is now Change); the Operations lead keeps Change (Lucas). Dollar values are admins only.

### 17.7 Open: half and whole orders take boxes, not pieces (found 11/30/26)
- A freezer box's amount (`freezer_boxes.qty`) is 1 for nearly every each or pack box (a scan, or a typed box with no count), so On hand for those products is really boxes. Pending half and whole orders count on pieces or packs (Held). When one is marked filled, it takes that many from `qty`, oldest boxes first: a half order needing 2 racks would take 2 whole boxes.
- For now (Lucas, 11/30/26): the Freezer page works out Free from the count only where every box of that product is counted; otherwise it shows Held, says the count is unknown, and shows the boxes. The take-out rule is not changed.
- To decide later: whether marking a half or whole order filled should take pieces from counted boxes. There were no half or whole orders on 11/30/26, so nothing was wrong yet.

### 17.8 Boxes, pounds and counts on the Freezer page (Lucas, 11/30/26)
Migration 20261130000100 (revert in `supabase/rollback`). Freezer value, how packing puts leftovers in the freezer, and which week freezer income counts in are unchanged.
- **Count is not qty.** A box's `qty` stays what the log, take-outs and value use: the count when one was typed, else 1 box, or the weight for a product sold by the pound. The count is `freezer_boxes.count_in_box`, blank when nobody counted ("Not counted", never 1). Weight is kept on every box.
- **Top table:** Product | Boxes | Total lb | Count | Held for orders | Free, with a totals row (boxes and lb). Count only for products sold by pieces or packs: "24 pcs", "24 pcs + 2 boxes not counted", "Not counted". Held and Free in the count's unit (lb for pound products); with boxes not counted, Free shows the boxes and says the count is unknown (17.7). Products with nothing in are hidden; "Show all products" lists them. An amount on the log with no box ("Add or take out") shows as "not in a box".
- **HLK:** Heart, Liver and Kidney are one row, "HLK (Heart, Liver, Kidney)". Mixed HLK boxes are recorded as Kidney, as Packing does. The two Nov 17 boxes were moved from Heart to Kidney (value unchanged: HLK uses Heart's price).
- **Tap a product** for its boxes, oldest first: lb, count, serial, lot, pack date, date in, days in the freezer, how it got there; How many? (admin and packing, audit log), Take out, and Split into boxes (admin). The admin list "Boxes in the freezer" (Value, Freezer income) is sorted by product, then oldest first, with a Count column.
- **Count per box** (optional, Skip as easy as the field): Add to freezer (scan and typed), freezer counts (a new box; a matched box with no count is asked, saved when the count is applied; counted by hand is its count), and Packing's "Leftover? Put in freezer".
- **Split** (admin, `split_freezer_box`): a typed-in line with no label and nothing taken out becomes single boxes, each with a weight and an optional count. The first box keeps the line's record; the rest copy its product, lot, dates, week and freezer income. A total that differs needs a reason. Each box is valued by its own weight. Also offered on a freezer count's review for a bulk line.
- **Recent changes:** the last 5, "Show all". "Packed for an order" says who and the invoice ("Emerson, INV 3004-EMER"; the week's number when the invoice can't be read).
- **Buttons:** Add to freezer, Freezer count, Print freezer sheet side by side, normal size (48 px tall). **Print freezer sheet** (`/freezer/sheet`): by product, oldest first, serial, lb, count, lot, date in and a Found column to check off, two blank lines per product; the week's INV# at the top; no dollars.
- **Value:** products in the freezer with no default price are listed under the value, linked to P&L Setup (Tongue, 11/30/26).
- **Scan boxes:** a freezer box (same GTIN and serial) says "From the freezer". Saved to a store it comes out of the freezer as before (trigger `freezer_box_packed`; its value and freezer-in week stay). It can't be saved Unassigned: "Leave it in the freezer" saves nothing. A store whose order doesn't have the product asks "This box is from the freezer. Add it to [customer]'s order?" Yes packs it there; no order line is made up (Lucas: no count of 1 when it isn't known), and the invoice bills the box by its weight, "not on the order". No leaves it in the freezer. Going over an order that has the product is the usual "Yes, add it anyway".
- **A box typed in with no label:** when a scanned label isn't in the freezer but a typed-in box of the same product (or HLK) and lot is, Scan boxes asks "Is this the 39.85 lb Racks box from the freezer?" (several: closest weight first). Yes gives that box the label (`label_freezer_box`, sent from the phone just before the box) so packing takes it out.
- **Add to freezer** refuses a box still in Not assigned on Packing ("Use Leftover? Put in freezer there").
- Data Lucas OK'd 11/30/26 (in the migration): Ground Lamb 5 lb lot 111326 count 40 packs (Mohawk's count; its 200 lb is 40 x 5 lb, not weighed: Mohawk doesn't weigh product with no customer, and ground is done after Chris and Kathy leave); the two Nov 17 HLK boxes to Kidney; the six boxes scanned in on 11/30 count as freezer income for the week of Nov 30.

### 17.9 Freezer stock as projected income, and as an inventory asset (Lucas, 12/8/26; migration 20261209000100)
Found 12/8/26 (`docs/freezer-income-report-2026-12-08.md`): the P&L already counted Into freezer the same way in projected and final income. What was missing was boxes put away by the packing role. Only an admin could tick "Count as this week's freezer income", and Add to freezer's reason starts at "Added manually", so none of the 35 boxes Chris scanned in on 12/7 counted.

- **Into freezer** (income, its own line): a box's value is weight (or count, for products sold by the piece or pack) × default sale price × 90%, stored on the box with the price, the percent and its week when it goes in (17.4). Re-pricing stays as in 17.4: only a price dated on or before a box's date in reaches it, so a normal price change never re-values inventory. Sales are billed at the price of the day as usual.
  - Packing leftovers: always count, in the packing week.
  - Add to freezer (Lucas, 12/8/26, migration 20261209000200): a box counts when it's from this week's lambs, its pack date in the order week it goes in (Added manually or Put away outside packing). Packed in an earlier week: doesn't, it's freezer stock already. No pack date: Put away counts, Added manually doesn't. The same for everyone (`countsByDefault` in `lib/calc/freezer.ts`, and the trigger). Admins pick "This week's freezer income": Automatic (the rule, per box), Count it, or Don't count it; their choice stands.
  - Found in freezer, Other, and boxes added by a freezer count: don't count (opening stock), unless an admin chooses Count it.
  - Never in a closed week.
- **Out of freezer** (an expense, under Expenses): every take-out, at the value the box went in at, in the take-out's week, with its reason in the P&L detail: packed for an order or a half or whole order (the sale is on the invoice as usual), sold, used, taken out, discarded, not found. Opening stock that never counted going in comes out the same way (90% of its default price), as decided for INV 3004. Turning a box's freezer income off no longer changes its take-outs. Adjustments to Out of freezer are expense-side (an amount adds to the expense).
- **P&L:** Income is Sales, Into freezer, Other income, Total income. Expenses add Out of freezer, part of total expense. The summary shows Net freezer change (Into − Out), how much of the result is product in the freezer, not cash. Each freezer line opens to its boxes (serial, product, lb, price, 90%, value). Into freezer is never part of a percent-of-income base. Admins only; Packing sees no dollars.
- **Inventory asset:** a box that didn't count going in is still freezer stock; Freezer > Freezer value (admins) values every box in the freezer.
- **Checks:** a freezer box whose product has no default price shows as "Freezer box with no price", linked to Setup > Prices; it's left out of the freezer lines, never valued at $0. No freezer percent links to P&L Setup.
- **Data (Lucas OK'd 12/8/26, in the migration):** the four Raven boxes from 11/17 (lot 111326: Racks 39.85, 37.65 and 39.2 lb, BNLS Loins 39.1 lb) had been scanned in again on 12/7; the scanned copies were removed and their labels and counts moved to the typed boxes, so INV 3004 keeps them. The eight boxes packed 12/7 count as INV 3006 freezer income ($1,447.01). The 23 boxes packed 9/9 to 11/9 and scanned in on 12/7 are opening stock: no income, in the freezer value. The pre-app Mixed Shanks box (30.4 lb) sold on Emerson's Nov 16 order counts as Out of freezer in INV 3004 (−$206.57). Every other take-out in an open week counts.
- A box packed Monday and put in the freezer Thursday or later falls in the next order week, so it doesn't count by itself (the week turns over Thursday). An admin can choose Count it.

### 17.10 Return to inventory (Lucas, 12/21/26; migration 20261228000100; revert in `supabase/rollback`)
A box that shipped and came back goes into freezer stock as itself.

- **Where:** Scan boxes and Add to freezer. Scan the box again: next to what the card already offers, **Return to inventory** ("It shipped and came back"). The next card shows the box and who it came from, and asks how many are in it (optional; not asked for pounds or ground lamb cases). It works with no signal.
- **Any age (Lucas, 12/29/26; no migration):** both screens keep the last 120 days of shipped boxes on the phone (`COPY_DAYS` in `lib/scan/lookup.ts`; Scan boxes was 56). A label the phone doesn't know is looked up on the server by GTIN and serial (`findShippedBox`) before it's treated as a new box. Found, and not already back: the usual card, with Return to inventory.
  - Not looked up, so no wait: a box packed today, a box in the freezer, and a label with no serial. Any other label waits at most 2.5 seconds ("Checking this label..."); a slow or failed answer carries on as before.
  - No signal: the phone's copy is used. For a box packed more than 120 days ago the screen says the app couldn't check, and to scan it again when there's signal. If it had shipped, the server still refuses it. From Scan boxes it's listed under "not saved" at the top of Packing; from Add to freezer it stays on the phone, listed as couldn't upload, with what to do.
  - Freezer counts still use the phone's 120 days only.
- **Who:** anyone who can change Packing or the Freezer.
- **Which boxes:** one with a barcode, packed for a store on an earlier day. One packed today hasn't shipped: Remove scan.
- **What it keeps:** serial, lot, pack date and weight. Labels and pick lists use freezer boxes by pack date, so a returned box goes out by its original date. (Half and whole orders filled by count still take the box added first.)
- **The record** (`box_returns`; Freezer page, "Returned to inventory"): the box, the customer, the shipment (INV number, packing week, pallet), when, who, and where it is now. No foreign keys. Nobody can edit it.
- **The first order, shipment and invoice don't change.** Credits are separate. Nothing is written on the box's packing row, and that row can't be moved to another store or deleted while the return stands.
- **Shipping it again:** scan it to a store like any freezer box. It gets a second `packing_weights` row; `return_no` counts how many times it had come back (0 the first time). One row per GTIN, serial and `return_no`, so scanning it twice for the same trip is still refused. It can come back more than once.
- **P&L:** a return is never freezer income, for admins too. Its freezer value is 90% of the default price the day it came back, and it's Out of freezer at that value when it ships again.
- **A mistake:** Remove on Add to freezer, or Take out on the Freezer page and "added by mistake", while nothing has been taken out. The box is with its store again and the record is kept, marked undone.
- **Move it to this week** is different: it takes the box off the first store's order.
- Server: `return_box_to_inventory`. Rules shared with the phone: `lib/calc/boxReturn.ts`.

## 18. Routes, standard shipping documents, other invoices and the print center (Lucas, 12/2/26)

The plan, decisions and open questions are in `docs/shipping-documents-plan.md`. Built in five stages, stopping for review after each.

### 18.1 Stage 1: parties and routes (migration 20261205000100; revert in `supabase/rollback`)
- **Parties** (`parties`, `party_roles`, `party_contacts`): one list of companies, each with roles (customer, carrier, cross dock, distributor, other), each role in use or not. Plymouth Poultry and Corfini Gourmet moved over from `consolidation_points` with the same ids; Heritage (cross dock) and Peterson (carrier) added; each active top-level customer and Windy River Livestock got a party (`customers.party_id`; PCC is "PCC Community Markets", vendor number 212689). Corfini Gourmet's customer row and carrier are one party.
- **Routes** (`routes`, `route_legs`): legs in order, each to a party as cross dock, carrier or distributor, a ship day (weekday or days after packing Monday) and the P&L freight category whose rate applies (no rate stored on the leg). `customers.route_id` is a location's default route; none is Direct. Starting routes: Plymouth (Heritage Tue → Peterson Tue → Plymouth Poultry) for the 16 PCC stores, Key City and Port Townsend; Corfini (Corfini Gourmet, carrier, Tue) for Newport Ave; Emerson, McClendons and Seven Feathers Direct.
- **Setup > Routes** (was Ships to; `/setup/pallets` redirects): legs reorder by drag and drop or ▲ ▼; locations as cards (a chain's stores on one card) that drag to another route or pick one from the card; companies with roles, address, contacts, email group, vendor number; recent changes for admins (audit log).
- **This week** (`week_routes`, Pallets page): "Change for this week" with a required note; "Back to usual". Needs signal.
- **Scanning**: a location's shipment is its route this week (`route:<id>`) or itself for Direct, in place of its distributor; nothing else changed. `start_pallet()` takes `route_id`; a distributor sent by a phone on the old version goes on the route ending there. Open weeks' distributor shipments moved to their route; closed weeks untouched.
- **Ship dates**: a new pallet gets its route's first ship day that week, else the Tuesday after packing; editable on each pallet on the Pallets page.
- Freight coverage on the P&L is unchanged (Lucas, 12/2/26: decide later whether a category's locations come from its route).
- `consolidation_points` and `customers.ships_to_point_id` stay, unused, until the cleanup after review.

## 19. Deleted records and restore (Lucas, 12/7/26; migration 20261207000100; revert in `supabase/rollback`)

Nothing is deleted without a full copy first. A box scanned by mistake (Emerson's Short Loin, serial 2634110123, week of Dec 7, Inv 3006) had to go as if it was never scanned; the copy means it can always come back, from the app or from the back end.

### 19.1 The table: `deleted_records`
One row per delete. Never deleted (a trigger refuses DELETE and TRUNCATE, even for the back end); only `restored_at`, `restored_by`, `restored_by_name` (and `updated_at`) ever change. RLS: admins read it; nobody writes it directly (no insert, update or delete for signed-in people; only the functions below write it). Changes are in the audit log. No foreign keys, so it outlives what it points to.

| Column | What |
|---|---|
| `id` | uuid |
| `deleted_at` | when |
| `deleted_by`, `deleted_by_name` | the person's id and display name at the time ("Back end" when run from SQL with nobody signed in) |
| `reason` | optional free text ("Scanned by mistake, box is wrong") |
| `entity_type` | `box` for now |
| `entity_key` | the box serial (2634110123); a box with no serial: "label N", else the box id |
| `summary` | one line for people: "Short Loin · 43.85 lb · Emerson · Inv 3006 · P5" (product, weight, customer or "Not assigned", Inv or week, pallet tag) |
| `snapshot` | jsonb: every deleted row, by table name, each `to_jsonb(row)`: every column exactly as stored (ids, foreign keys, timestamps, `created_by`). Nothing recalculated. `{"packing_weights": [{...}], "packing_conflicts": [...]}` |
| `restore_order` | jsonb array of table names, the order to put them back, parents first: `["packing_weights"]` or `["packing_weights", "packing_conflicts"]` |
| `schema_version` | the newest migration applied at the delete (`20261207000100_deleted_records`) |
| `context` | for people only, never used to restore: `box_id`, `customer`, `customer_id`, `order_id`, `week_id`, `invoice_number`, `pallet_tag`, `product` |
| `restored_at`, `restored_by`, `restored_by_name` | null until restored |

### 19.2 What a box's snapshot holds
- `packing_weights`: the box row (serial, GTIN, product, weight, lot, pack and serial dates, case number, raw scan, order, pallet, slot, box and label number, route and stores offered, off-order and "OK to ship" stamps, client id, who and when). A box's order, customer, line, pallet and invoice are all through this row: there is no other row for them. Box counts, weights, line status, pallet totals, manifests, pallet labels and cross dock sheets are worked out from `packing_weights` whenever they're shown, and the week's draft invoices rebuild by trigger (`packing_drafts`), so deleting or restoring the row recalculates them all.
- `packing_conflicts`: any conflict flagged for the box (same client id, or same GTIN + serial).
- Not copied and not deleted: the audit log (the company's record; it keeps the box's insert and changes and adds the delete, source "deleted (Delete scan)"), the pallet, the order and its lines, the lot (`lots` is per GTIN + pack date, shared by other boxes).
- Refused instead: a box that came out of the freezer (`freezer_takes.packing_weight_id`, or a `freezer_boxes` row with the same GTIN + serial): "This box came out of the freezer. Use the freezer to put it back." A box on a finalized or sent invoice: "This store's invoice is finalized. Reopen the invoice first."

### 19.3 Functions
- `delete_box(p_box uuid, p_client_id uuid, p_reason text) returns uuid`: by box id, or by the phone's client id. Admins and anyone with Packing Change; also the back end (nobody signed in). Saves the snapshot, then deletes, in one transaction: if the copy can't be written, nothing is deleted. Returns the `deleted_records` id, or null when the box is already gone. The weigh panel's Remove and Delete scan both use it.
- `restore_deleted_record(p_id uuid) returns jsonb`: puts back every row of the snapshot in `restore_order`, with the original ids and every column as stored (`uvl.restoring` keeps `stamp_packing_weight` and `packing_weights_counts_as` from changing the row), then checks each row came back exactly as it was. Audit source "restored (Deleted boxes)". Sets `restored_at`, `restored_by`, `restored_by_name`. Who: admins; the person who deleted it within 5 minutes (Undo); the back end. Refuses, naming the row ("packing_weights row <id> (box 2634110123)"), and restores nothing, when:
  - it was already restored (says by whom and when);
  - the serial has been scanned again since (says for whom), or the same client id was saved again, or a row with that id exists;
  - the serial is in the freezer now;
  - the order, the week or the pallet no longer exists (any foreign key whose row is gone, by column);
  - the week is closed on the Weekly P&L, or the store's invoice is finalized;
  - the table is gone, or has lost a column the copy has, or now needs a column the copy doesn't have.
- `restored_boxes(p_week date)`: the week's restored boxes (box id, when, who) for "Restored · name, time" on Packing; anyone who can view Packing.

### 19.4 In the app
- **Delete scan** on every box recorded on the server: in Packing's "Not on the order" (next to Change product and Correct, ship it) and in the weigh panel's box list. It asks "Delete this box? Short Loin · 43.85 lb · 2634110123. It will be removed from [customer] and the pallet. An admin can restore it from Deleted boxes." Delete / Cancel. Then "Box deleted · Undo" for about 10 seconds; Undo restores it. Needs signal. Not offered for a box from the freezer (use the freezer).
- **Setup > Deleted boxes** (admins): the last 30 days, summary, who and when, reason, and Restore (or "Restored · name, time"). A refusal shows the reason. Older records stay in the table and can be restored from the back end.

### 19.5 By hand, from the back end
```sql
-- Find a delete by serial:
select * from deleted_records where entity_key = '2634110123';
-- What was deleted, row by row:
select d.id, t.tbl, r.row
from deleted_records d, jsonb_array_elements_text(d.restore_order) t(tbl), jsonb_array_elements(d.snapshot -> t.tbl) r(row)
where d.entity_key = '2634110123';
-- Try a restore without keeping it:
begin; select restore_deleted_record('<id>'); select * from packing_weights where serial = '2634110123'; rollback;
-- Restore it:
select restore_deleted_record('<id>');
```
Run as the database owner (`npx supabase db query --linked`), nobody signed in: `restored_by_name` reads "Back end". If it refuses for a schema change, insert the rows by hand from `snapshot` in `restore_order` (`insert into packing_weights select * from jsonb_populate_record(null::packing_weights, '<row>')`, filling any new required column), with `select set_config('uvl.restoring', 'on', true)` first so the triggers leave the row as it was, then set `restored_at`, `restored_by_name` on the record.

## 20. Customer invoice requirements (Lucas, 12/9/26; migration 20261211000100; revert in `supabase/rollback`)

Some customers need things on their invoices. These are **settings on the customer**, used by **one invoice layout** for everyone. No code is written for one customer: anything a customer needs is a setting any customer could turn on.

**One layout** (modeled on PCC's invoice; Lucas 12/9/26: fine to change every customer's invoice if it's better overall). INVOICE across the top. TO: the bill-to name (setting; blank: the customer's name) and bill-to address. FROM: business name, address and phone from Setup > Invoicing. STORE: name and number, if on. Top right: the origin line (boxed, highlighted if on), then INVOICE NO. (unchanged: week number and location code, 3006-PCC09), DATE (the existing invoice date rule, printed 12/8/26), SUPPLIER, VENDOR NO. (if set), LOT NO. (the header lot; since 12/15/26 lines show a lot only when it differs from the header: section 27). Lines, one per product: Item # (only when item codes are on), Item, Price, Shipped, Total, Cases (or Boxes when cases are off); each box's weight under the item. Total Cases and Total LBS in boxes (if on; off: "5 boxes · 104.10 lb"). TOTAL DUE. NOTES (the invoice's memo), Received by (if on), "Please send payment to" (only when a remit-to is set in Setup), the footer note from Setup (the 24-hour adjustment note), and the terms in words from the customer's terms ("Payment is due 7 days after receipt of invoice."; Lucas 12/9/26). The due date and "Net 7" no longer print. Screen-only notes (Ordered, Price needed, Not shipped, No customer item code) still never print. The PDF (lib/pdf/invoice.ts) draws the same layout.

**Settings** (`customer_invoice_requirements`, one row per customer; Setup > Invoicing > Invoice requirements). Set on a chain (covers its stores) or a customer on its own. A store's blank setting uses its chain's; a chain's blank uses the default. Admins change them; every change is in the audit log (who, when, old and new), and the latest show on the panel.

| Setting | Default |
|---|---|
| Use customer item codes | off |
| Our vendor number with them | none (moved here from the company in Setup > Routes; value kept) |
| Print store name and number | off; name and number are set on each store |
| Country of origin line, and its wording | off |
| Highlight the origin line | off |
| Show cases per line, Total Cases, Total LBS | off |
| Rounding | each line to the cent; total = sum of the printed lines (the only choice so far) |
| Supplier shown | UVL (Lucas 12/9/26: always UVL for now, not from the lot) |
| Received by line | off |
| Name after TO: | the customer's name |
| Lot numbers on invoice (12/15/26, section 27) | Header, lines only when different (the others: Every line, None) |

**Item codes** (`customer_item_codes`): customer, our product, their item number (text: leading zeros kept), their item name (stored exactly as given; only stray spaces trimmed), in use, who and when. One code in use per customer and product (a store's own code beats its chain's). Listed, added, changed and turned off on the customer's panel; never deleted. When item codes are on, a product line prints their number and name, never ours. A product with no code prints our name for now (Lucas 12/9/26) and is warned about. Charges, freight and added lines print as typed. Two of our products may share one of their item numbers (12/15/26); each still prints as its own line with its own price, weight and cases, never merged. Each code has a **note** (migration 20261219000100) for whoever keeps the codes: shown in Setup only, never on an invoice. Setup marks codes that share a number.

**Kept when finalized**: finalizing keeps the settings and codes on the invoice (`invoices.requirements`, via `invoice_requirements_for()`), so a finalized invoice never changes when a setting does. Reopening clears them. Invoices finalized before this print with the defaults.

**Warning**: "Invoice line with no customer item code: [customer · store], [product]." at the top of Print all, Invoice PDFs and Shipping documents, for a customer with codes on. Preview still works. It stays until the code is added or someone who changes invoices chooses Print anyway with a reason (`print_warning_overrides`: week, which line, reason, who, when; never changed or deleted).

### PCC

Settings: item codes on (PCC's list, loaded once Lucas OKs the match table), vendor number 212689, store name and number on (each store's as PCC prints it: GREENLAKE 009; the others in capitals until PCC says otherwise, `docs/pcc-invoice-questions.md`), origin line on, "C.O. USA", highlighted, cases and totals on, rounding each line, supplier UVL, Received by on, TO: PCC MARKETS.

The origin line supports USDA Country of Origin Labeling (COOL): lamb is a covered commodity, and suppliers must pass its origin to retailers on the product, the box, or a document such as the invoice. Keep the records 1 year.

**All shank products bill as 3001 Front Shanks** until PCC gives other codes (Lucas, 12/15/26): Front Shanks, Hind Shanks and Mixed Shanks each have a PCC code row 3001 UVL LAMB FRONT SHANKS. Hind Shanks and Mixed Shanks carry the note "Temporary: PCC has no code for this yet (12/15/26)." Lines stay one per our product (Front and Hind can have different prices). Labeled Hind Shanks has no PCC code (PCC hasn't bought it); ask Lucas before mapping it. Finalized and sent invoices keep the codes they were finalized with.

Open (asking PCC): store names for every store; codes for Hind Shanks and Mixed Shanks (3001 for now, above); Ground Lamb 1 lb has no PCC code; whether 3006-PCC09 suits PCC (Raven's invoices printed "3006 -09").

**Test case** (week 3006, Green Lake, store 009; `lib/calc/invoiceRequirements.test.ts`): 3006 UVL B/I LAMB LEG 35.00 lb @ $9.00 = $315.00; 3001 UVL LAMB FRONT SHANKS 3.85 lb @ $7.80 = $30.03; 3042 UVL LAMB Kidney/Heart/Liver 10.30 lb @ $4.00 = $41.20; 3030 UVL LAMB LETRIM 38.10 lb @ $8.85 = $337.19; 3020 UVL LAMB WHOLE LOIN 16.85 lb @ $12.50 = $210.63. Total Cases 5, Total LBS 104.10, TOTAL DUE $934.05 (Raven's unrounded invoice said $934.04; the 1¢ is expected).

## 21. Order lines filled from the freezer (Lucas, 12/10-11/26; migration 20261213000100; revert in `supabase/rollback`)

Some customers (Christmas specials) want part of an order from boxes already in the freezer. Part of a line can be marked **From freezer**.

- **Stored:** `order_lines.freezer_qty`, in the line's own unit, part of `qty` (not on top). Blank = all fresh. A trigger keeps it between 0 and `qty` (lowering the line lowers it; 0 clears it). `order_requests.freezer_qty` carries it with Move to next week, and Confirm / Undo put it back (`add_freezer_to_line`). Set with `set_order_freezer(week, customer, {product: amount}, replace)`; anyone who can change orders or calls. Voice and Ask tools read it but don't set it.
- **Firm:** the freezer part is a firm order, even on an "Only if extra" line (Lucas). On such a line extras fill only the fresh part; what goes out is the fill plus the freezer part.
- **Not counted or cut:** lambs needed, This week's balance, Put these on this set (`fill_cut_set` via `line_to_cut`) and the cut sheet all use the fresh part. The cut sheet adds one line per product, "From freezer (not cut): Racks 2 cases (Emerson)", so Mohawk sees it isn't missing. Product totals has a **From freezer** column, left out of **Total to cut**.
- **Still on the order:** read-back, order summaries, order sheets, Packing, the manifest, shipping documents and the invoice show the whole line. The invoice fingerprint adds the freezer part only when there is one, so existing drafts don't read as changed.
- **Order screen:** a "From freezer" link shows only on lines whose product has boxes in the freezer now (no clutter otherwise). It opens a small panel with what's in the freezer, what's held, and what's free. Asking for more than is free shows an alert offering to cut the rest fresh (lowers the freezer part) or keep it all from the freezer. Once set, a pale blue tag on the line ("2 cases from freezer") opens the panel again. Same as last week carries the freezer part.
- **Freezer page:** order lines From freezer count in **Held for orders**, with the customers named, until their freezer boxes are packed on that order. Free = in the freezer − held. A box with no count makes free unknown.
- **Box labels:** the freezer part gets its own labels (`customer|product~freezer|n`), printed with a dark blue band and **FROM FREEZER** on the bottom line, in a "From freezer" section at the end of the print run. Products packed together (Heart, Liver, Kidney) are not split.
- **Packing:** scanning a freezer box on the order packs it and takes it out of the freezer, as before. The line shows "From freezer: 2 cases · 1 box from the freezer packed", and notes a fresh box on an all-freezer line or a freezer box on an all-fresh line. Allowed either way. Unfilled shows like any other short line.
- **This week:** lists the From freezer lines under the balance, and warns when order lines ask the freezer for more than is free.
- **P&L:** no new rule; freezer boxes packed already show as Out of freezer.

## 22. Freezer box labels and the oldest-first pull (Lucas, 12/13/26; migration 20261214000100; revert in `supabase/rollback`)

- **Which box.** Each From freezer line is given specific freezer boxes, oldest first: pack date (not recorded last), then date in, then serial. The Freezer page lists boxes in the same order. One label per box with a barcode. A record with no barcode (ground lamb, organs from Supplemental Invoice 3004) is boxed like fresh, and its label says "Pull from freezer" with what is known (lot). A box not counted covers the rest of the line.
- **Saved.** Printing freezer labels or the Freezer pick list saves the boxes in `freezer_pulls` (`save_freezer_pulls`), so a reprint names the same boxes. When a saved box has left the freezer, the next oldest takes its place, the label shows Changed since printed, and the Labels screen says which lines changed.
- **Short.** When the freezer doesn't hold enough, one label reads "Short: 4 racks not in freezer", and the pick list lists it.
- **Label (Option A).** Fresh labels don't change. A freezer label adds a light blue band down the left edge, a drawn snowflake and PREVIOUSLY FROZEN on the bottom line, and the box to pull ("Pull 2629210071 · packed 10/19/26 · lot ...") in the top middle. Days in the freezer never go on a label.
- **Sheets.** Freezer labels print after every fresh category, never on a sheet with fresh ones, all together from a new sheet under "Freezer pull". Not split by category, so few labels go to waste (Lucas, 12/13/26). Print one category offers Freezer pull.
- **Freezer pick list.** Plain Letter page, INV# top right. By product, oldest box first: customer, serial, lb, lot, packed, days in freezer (from the date in), a box to tick.
- **Previously Frozen labels.** Avery 5963: the words in black beside the same snowflake as the freezer box labels, in a light blue rounded frame set 1/8" in from the label edge (so a sheet that feeds a little off doesn't show it lopsided). How many and where to start; a shortcut fills in this week's freezer box labels.
- **Scan boxes.** When a freezer box is scanned for a line and the labels named an older one: "An older box is in the freezer: [serial], packed [date]. Use this one anyway?" On yes the box saves, `packing_weights.freezer_skipped_box_id` keeps the named box, and that box goes back to free stock (`record_freezer_skip`, queued as `freezer-skip`).
- **Not changed.** Sale prices, closed weeks, freezer value and income, and how packing moves leftovers into the freezer. Packed-together products (HLK) keep their write-in label.

## 23. P&L Trends (Lucas, 12/10–12/13/26; migration 20261212000100; revert in `supabase/rollback`; plan in `docs/pnl-trends-plan.md`)

- **Who sees it.** One check, `can_view_pl_trends()`: all admins, or owners only (the Owners list in P&L Setup). Starts at all admins. Only an owner changes it, under P&L Setup > P&L Trends, and only owners change the Owners list. Anyone who can see Trends can set the normal range (periods back, default 8; width, default 1.5). Everyone else: "Not available for your account." The menu shows "P&L Trends" under Office, after Weekly P&L, only to those it's open to.
- **Same numbers as the Weekly P&L.** Each week's figures are worked out by the Weekly P&L's own code and saved in `pnl_week_summaries` (a copy; the Weekly P&L is the source). A closed week uses its snapshot. The page shows the saved figures at once, then works out again open weeks older than 2 minutes (Refresh: all open weeks). Months, quarters and years go by the packing Monday's month. A week with no net profit yet (no carcass weights, or no income) isn't counted in its period, and is named.
- **First view.** Net profit per lamb for the last 13 weeks: the line in forest green, the normal range in wool grey (average of the periods before ± width × standard deviation, at least 4 before), outliers in barn red, drafts as hollow dots, notes as small flags. Three plain sentences on what moved profit from the period before, then "N of 13 weeks are still drafts" with a link to the Weekly P&L.
- **More detail.** Week / Month / Quarter / Year (13 / 12 / 8 / all, or every period); Totals / Per lamb / Per carcass lb; lambs as bars; freezer on (as the Weekly P&L) or off; adjustment and reopen reasons as faint dots. Outliers listed. Sales broken down by customer (top 6 and Other customers; a chain such as PCC is one, its stores inside) or by product group (the 9 groups, their products inside, with lb, $ per lb, and the change split into price and volume).
- **What moved profit.** A waterfall from the period before (or the same period last year, when it's in the records) to this one: number of lambs, sales, freezer, other income, producer pay, Mohawk, delivery, operating, adjustments. The bars add up to the change exactly; each is its change less what the change in lambs explains. Every line in a table, biggest change first; on a week each links to the week's P&L detail. Notes for the period, with adding, editing (the author) and deleting (the author or an owner; a copy kept in Deleted records).
- **Each person's choices** are remembered (`pl_trends_prefs`). Print, and Download spreadsheet (one row per period, every line a column).
- **Ten-week trend** (Lucas, 12/28/26; `/pnl/trends/ten-weeks`, linked from P&L Trends and a card on Reports). For Kathy and Eric: the last ten finished weeks from INV# 3001 on, oldest first (this week joins when it's over; fewer until there are ten). Open to exactly who can see P&L Trends, checked on the page and in `/api/pnl-trends/ten-weeks`. Read only, no migration. Per week: INV#, kill date, lambs, average carcass weight, income, expenses (tap for each line), freezer change, net, net per lamb, the Mohawk charge and per lamb (already in expenses), and freezer value; then Total and Average (average carcass and net per lamb are across all the lambs; Mohawk per lamb across the weeks that have a charge), and what's in the freezer now.
  - **It adds up as** income − expenses + freezer change = net. Income leaves out Into freezer, so it ties to the invoices; expenses leave out Out of freezer; net is the Weekly P&L's.
  - **Flags, never guesses.** What's missing or estimated is said on the week's row and in a note: carcass weights, Mohawk cost, fuel (none, estimated, or possibly in twice: a fuel line plus a fuel note in another category), prices, invoices not finalized, orders not packed. Total and Average say "incomplete" while something is missing. A week with no net yet is on the report but not in the totals. A week with no invoices (Nov 23) isn't a row; its costs are in the note.
  - **Freezer value** (Lucas, 12/29/26). What was in the freezer when each week ended, and now: every box at the value it went in at, less what came out, by the box's and take-out's own week (`freezerWeeks`). Now is the Freezer page's value to the cent. It can rise by more than the freezer change when boxes already owned are added to the app (opening stock, 17.9); a note says how much and in which weeks.
  - **Two parts** (Lucas, 12/29/26): Graphs, then Numbers. Six graphs: income, expenses and net; net per lamb; average carcass weight; Mohawk charges; freezer change; freezer value (`lib/calc/tenWeeksChart.ts`, the same shapes on the page and in the PDF), readable in black and white, with short amounts ($12.3k). A star marks a week whose net will change because something is missing. PDF: two landscape Letter pages, graphs then numbers; Print opens it. CSV: a row per week, Total, Average, Freezer now, every expense line a column.
- **What's missing** (Lucas, 12/28/26; `/pnl/trends/whats-missing`, linked from the ten-week trend and a card on Reports). What the ten-week trend still needs, live, for the trend's weeks plus this week: Mohawk costs, fuel, products with no price, expense lines at $0 in every week, set amounts to check against bills, and questions. Each has a link to where it's entered, and drops off once it is. Open to exactly who can see P&L Trends. Invoices not finalized are left out on purpose. The PDF has blanks for the accountant, who has no login.
  - **Estimates are a guide only.** A missing Mohawk cost shows the average per lamb of the weeks entered. It's never counted in the P&L.
  - **Checked, this is right** is offered for what can't clear itself, never for a missing cost or price. It's saved in `pnl_checked_items` (migration 20261230000300) with who and when, from the login. The key includes the amounts, so a changed amount puts the item back on the list. Undo keeps the row. It changes nothing on the P&L, and the ten-week trend's own flags stay.
  - **Emerson.** Each week with no Emerson order is asked about until it's checked: the app can't tell a skipped week from a forgotten order (`WATCH` in `lib/pnl/whatsMissing.ts`).
- **Owner preview.** "Preview as a non-owner admin" (in this browser only): Trends hides, as it would for an admin who isn't an owner under Owners only, with a banner and Stop. Ask answers the same way.
- **Ask.** Views `pnl_week_trends` and `pnl_trend_notes`. Owners ask through `ai_reader_owner` (Lucas sets its password and `AI_DB_URL_OWNER`; until then owners ask as admins). Admins have the views only while Trends is open to all admins. Without them Ask says "Profit trends aren't available for your account." and gives no figures.

## 24. Staff voice tools: phone PINs, verify_pin and ask (Lucas, 12/5 and 12/13/26; migration 20261215000100; revert in `supabase/rollback`)

The "UVL Staff" ElevenLabs agent calls the app through server tools, by phone and (later) from the Ask page. Built from the 12/5 "Voice Agent Calculations and Ask Access" prompt, section 3, as changed by the 12/13 "Staff Phone PINs" prompt (where they differ, 12/13 wins). Order tools and draft review are section 25, the ElevenLabs setup 25.1, and the Talk button 25.2. The calculations guide is not built yet.

**Every voice route** (`lib/voice/guard.ts`), in order:
1. `VOICE_TOOLS_ENABLED` must be `true` (Vercel Production), else every route answers "Voice tools are turned off." (503).
2. Header `X-Voice-Tool-Secret` must match `VOICE_TOOL_SECRET`, else refused (401). It's set on each ElevenLabs tool from a workspace secret, never typed into a tool or prompt.
3. Every route except verify_pin needs to know who is calling: an app session token in `X-Voice-Session` (`{{secret__session_token}}`), or, on the phone, `X-Conversation-ID` (`{{system__conversation_id}}`) that verify_pin verified in the last 30 minutes. Anything else is refused (401). A header ElevenLabs leaves as an unfilled `{{...}}` counts as missing. The person must still be active; turning a login off or changing its role ends its voice sessions.

**Routes**
| Route | Body | Returns |
|---|---|---|
| `POST /api/voice/verify_pin` | `pin`, `caller_number` (`{{system__caller_id}}`; or header `X-Caller-Number`) | `{ ok: true, first_name }`, or `{ ok: false, message, end_call, tries_left? }` |
| `POST /api/voice/ask` | `question` | `{ ok: true, answer }`: the short spoken part only, formatting taken out |

**Staff phone PINs**
- One per person, 4 to 6 digits, stored only as a salted scrypt hash in `voice_private.staff_pins` (a schema the API never exposes; the server reaches it through service-role-only functions). The PIN is never stored, logged or shown; the audit log says only "set" or "none".
- Admins set, reset or remove a PIN on the person's page in Users, which shows only "PIN set" with the date, or "No PIN". (The prompts say owners; admins manage users, so admins set PINs. Owners in the P&L sense are a separate list.)
- PINs differ between active people, because verify_pin finds the person by PIN alone. Refused: fewer than 4 or more than 6 digits, the same run repeated (0000, 1212, 123123), counting up or down (1234, 4321). Packing logins can't have a PIN; moving someone to Packing removes theirs.
- Optional mobile number (10 digits) on the person's page. With one on file, their PIN works only when the call comes from that number.
- Not built yet: a person changing their own PIN.

**verify_pin** (`lib/voice/verifyPin.ts`). A wrong PIN doesn't say who was meant, so tries are counted by call and by caller number: 3 wrong tries in one call ends the call (`end_call: true`; the agent hangs up); 5 wrong tries from one number within 15 minutes locks that number for 15 minutes from the fifth. While locked, or once the call has used its tries, a PIN isn't checked at all. An admin can unlock a number (Users > Staff phone PIN tries), which wipes its earlier tries. With no caller number, only the call's own tries count. On a match the call's conversation ID is verified for that person for 30 minutes and only their first name goes back: never a token, role or ID.

**ask** runs the Ask assistant as the caller's role (same reader, limits and data guide as typed questions; roles in `ASK_ROLES`), as a spoken question: one to three short sentences, no lists, tables, SQL or links. P&L Trends follow the same rule as typed questions (an owner who can see them asks through the owner reader), with no preview.

**Logs** (admins read them; only the server writes them; in Export all data): `voice_pin_attempts` (time, caller number, conversation ID, ok / wrong / locked, the person when it passed), `voice_unlocks`, and `voice_calls` (every tool call: tool, phone or app, conversation ID, person, worked or not, and a short detail: the question for ask, or why it was refused). Never a PIN, token or secret.

**Open**
- The 12/5 prompt's usage logging, daily and monthly caps, "How I got this" records and owner usage panel (with a "Phone" label) don't exist in the app; voice questions are logged in `voice_calls` instead. To decide: build those for typed and voice questions together.
- Whether the conversation ID stays the same after the public agent transfers a caller to UVL Staff is untested until the ElevenLabs tools exist. If it changes, the PIN must be checked after the transfer (it is: the staff agent asks for it).

## 25. Voice orders: order tools and draft review (12/5/26)

The staff voice agent can look up a store, read back its order, check a new one and save it as a **draft**. A draft never counts toward anything (lamb count, carcass balance, cut sheet, labels, packing, invoices, Ask) until an admin approves it: drafts live in their own table (`voice_drafts`), which nothing else reads. Approving writes the order through `set_order`, exactly as the order screen does. Migration `20261216000100_voice_order_drafts.sql` (undo: `supabase/rollback/20261216000100_revert.sql`).

**Routes.** Each checks as section 24 does (off switch, secret, verified caller) and logs the call in `voice_calls`. Packing can't use them. Looking needs View on Orders or Calls; saving a draft or a note needs Change on one of them. Weeks: `current` (or `this`), `next`, `last`, an INV number, or a packing Monday.
| Route | Body | Returns |
|---|---|---|
| `POST /api/voice/find_customer` | `query` | up to 5 `{ location_id, name, chain }`: active locations that order, matched loosely ("P C C Kirkland", "store twenty three", "PCC 23", part of a name). No guesses: a chain's name alone ("PCC") matches nothing. |
| `POST /api/voice/get_order` | `location_id`, `week` | the saved lines in spoken words, the order's status, any draft waiting for review, and one `summary` sentence |
| `POST /api/voice/check_order` | `location_id`, `week`, `lines: [{ product, quantity, unit? }]` | `can_save`, the cleaned lines, a `readback` sentence, `problems` (stop saving) and `questions` (ask first). Saves nothing. |
| `POST /api/voice/save_draft_order` | the same, plus `confirmed: true` | refused unless confirmed and check_order finds no problems. The draft is the whole intended order and replaces any waiting draft for that store and week. |
| `POST /api/voice/flag_for_kathy` | `week`, `note`, `location_id?` | a note shown on Orders > Voice orders |

**Products as they're said** (`lib/voice/orderCheck.ts`). A product matches by its name, short name, or another name in Setup > a product > "Other names people say" (`product_aliases`; one product per name; admins change them). Bone-in / BI, boneless / BLS / BNLS, cap-on and plurals are understood. The migration adds the prompt's names: bone-in legs, BLS / boneless legs, bone-in loin (Short Loin), cap-on racks, BLS / boneless shoulder, BLS / boneless loins, lean trim. "HLK" on its own is asked about (Heart, Liver or Kidney). When several products fit ("shanks", "trim", "ground lamb") the agent asks which.

**Problems** (can't save): a product that can't be matched, a unit the product isn't sold in, an amount that isn't a positive number, part packs or pieces, the same product twice in different units.
**Questions** (ask, then save): an amount off the product's step (Le Trim: 10 lb steps, so 25 lb asks "twenty or thirty pounds, or is twenty-five right?"; it couldn't be saved until 12/21/26, when Lucas said other weights aren't blocked); the other of a teen / tens pair (15 or 50) when that one is nearer what they usually order; more than 3 times or under a third of what they usually order (the median of the store's last 8 orders in the past 26 weeks); single pieces of a pack product; a store with no orders before; a customer whose voice orders Kathy checks herself.

**Customer setting: "voice orders: check with Kathy"** (`customers.voice_check`; on for Emerson). The agent tells the caller Kathy will check it and leaves her a note.

**Orders > Voice orders** (`/orders/voice`; a button on Orders, and a banner on This week: "3 voice orders to review · 1 note for Kathy"). Each waiting draft shows the store, week, who said it, phone or app, when, the read-back, and, when the store already has an order that week, both side by side with changes highlighted. Buttons: **Approve**, **Edit then approve** (approves, then opens that store's order for the week to change), **Reject** (with an optional reason). Notes for Kathy below, with **Done**. Decided drafts from the last 60 days show what was approved against what was there before. Only admins approve or reject (the database checks; Lucas, 12/13/26: admins only for now). "Edit then approve" approving first and then opening the order screen is as Lucas wants (12/13/26); anyone who can change orders or calls marks notes done. The audit log keeps every order line change.

**voice-sim** (`npm run voice:sim -- --base <url> --pin <pin> --caller <number> [--store "TEST ..."] [--week next] [--save]`): verify_pin, find_customer, check_order, then (with `--save`) save_draft_order refused without confirmation, saved with it, and get_order showing the draft. It stops unless the store found is a customer whose name starts with TEST.

**Open**
- Le Trim: the prompt said 20 lb "becomes 2 units". In the app Le Trim is ordered in pounds in 10 lb steps, so 20 lb stays 20 lb.
- voice-sim was run end to end on 12/13/26 against a temporary "TEST Voice Store" (week of 6/7/2027), then the store and its records were removed. To run it again, add a TEST customer first.

### 25.1 ElevenLabs connection (12/13/26)

- **Workspace secrets** (values sent from `.env.local` by a local script, never shown): `uvl_voice_tool_secret` (VOICE_TOOL_SECRET) and `uvl_vercel_bypass` (Vercel's automation bypass, needed because Previews are behind Vercel sign-in).
- **Seven webhook tools** (POST, JSON): verify_pin, find_customer, get_order, check_order, save_draft_order, flag_for_kathy, ask. They point at the voice-order-tools branch Preview, `https://uvl-orders-git-voice-order-tools-nelson-strategy-group.vercel.app/api/voice/<tool>`, which follows the branch's latest deployment. Headers: `x-voice-tool-secret` and `x-vercel-protection-bypass` (workspace secrets), `x-conversation-id` = `{{system__conversation_id}}`, and on every tool but verify_pin `x-voice-session` = `{{secret__session_token}}`. verify_pin sends `caller_number` = `{{system__caller_id}}`. Timeouts: 15 s verify_pin, 20 s order tools, 120 s ask.
- **UVL Staff** (agent_8101m96q59z8fmt9ybm7a74ghym3): the tools are on a new branch, `voice-tools-preview`, with 0% of traffic; Main is unchanged. The branch prompt has four small changes: end the call when verify_pin returns end_call; problems vs questions from check_order; week given as current / next / last / INV number; on-screen detail by typing the question into Ask (there's no "How I got this" page). The public "Umpqua Valley Lamb" agent is untouched.
- **Before Production:** point the tools at the production address, drop the bypass header, and make Production's VOICE_TOOL_SECRET match the workspace secret (Preview uses the one in `.env.local`, which differs from Production's today).
- **12/13 simulated call (passed):** an ElevenLabs simulation test ran a typed phone call on `voice-tools-preview` against the Preview, using a temporary PIN on Lucas's login and a TEST store. In order: verify_pin, find_customer, check_order (which asked about the store having no history), a word-for-word read-back with "Is that right?", save_draft_order only after yes, flag_for_kathy, end_call. All six checks passed. ElevenLabs sent the secrets, call ID and session header as set. The PIN was never spoken back. The draft and note arrived for week of INV 3008, with no real order touched. Then the test, TEST store, draft, note, session and PIN were removed. Not covered: ask (needs ANTHROPIC_API_KEY on Preview), a real phone line (caller number), wrong-PIN lockout through ElevenLabs.
- **Live 12/13/26 (Lucas: "Merge it and start the go-live steps"):** PR #1 merged to main (dade923). Production's VOICE_TOOL_SECRET now matches the workspace secret, VOICE_TOOLS_ENABLED is true, and Production was redeployed. Checked on uvl.nelsonstrategygroup.com: a wrong secret is refused, the right secret without a PIN check gets "Please check the caller's PIN first." The seven tools now point at `https://uvl.nelsonstrategygroup.com/api/voice/<tool>` with no bypass header (`uvl_vercel_bypass` is no longer used). `voice-tools-preview` was merged into UVL Staff Main (100% of traffic); the branch is kept, not archived. To switch the voice tools off, set VOICE_TOOLS_ENABLED to false in Vercel Production and redeploy.

- **12/14 simulated call on production (passed):** the same kind of test, run on UVL Staff Main against uvl.nelsonstrategygroup.com, now with an ask question first. verify_pin, ask (it answered 148 lambs, typed in by Kathy), find_customer, check_order, word-for-word read-back, save_draft_order after yes, flag_for_kathy twice, end_call. All seven checks passed. One thing to know: check_order reads "cap-on racks" back as "Racks" (the product's name), which made the agent unsure and leave Kathy an extra note. TEST store, draft, notes, PIN, session, PIN tries and log rows were all removed afterwards.

### 25.2 Talk on Ask (12/14/26)

Built from the 12/5 prompt, section 4. Staff who are signed in talk to the same UVL Staff agent from Ask, with no PIN.

- **Who:** admins and billing (`TALK_ROLES` in `lib/voice/talk.ts`). Packing is left out until Lucas decides (OPEN). It shows only when the voice tools are on and ELEVENLABS_API_KEY and ELEVENLABS_STAFF_AGENT_ID are set.
- **`POST /api/voice/start`:** checks the Supabase login on the server (no login: 401). It opens a 30-minute app voice session (only the token's hash is stored, `voice_open_session`), gets a one-time signed URL for UVL Staff from ElevenLabs with the server-only API key, and returns the signed URL, the token and the first name. Logged in voice_calls as tool "start", channel "app".
- **In the browser** (`components/ask/VoiceTalk.tsx`, `@elevenlabs/react`): the session starts with the signed URL and the dynamic variables channel = "app", staff_name, staff_greeting ("Hi Kathy. What do you need?") and secret__session_token. The tools send the token as X-Voice-Session, so they act as that person. The model never sees it.
- **Screen:** a "Talk it through" card at the top of Ask (the Ask screen and the side panel). One big Talk button that shows Connecting, Listening, Talking; a red Stop button; a live transcript (You / Assistant); answers that came from the ask tool say "From the app's records. For the details, type the same question into Ask." The microphone is asked for only on the first tap, with a plain message if it's blocked or missing. It ends on Stop, after 5 minutes with nothing said, or when the screen goes away (signing out included); the session token runs out after 30 minutes either way.
- **Removed (12/14, Lucas: confusing):** the older microphone button on Ask (speech to text, then a typed answer), briefly called "Say it". Ask is typed only; speaking goes through Talk. "Read every answer out loud" stays. The speech-to-text helper (`useListen` in `components/ask/speech.ts`) is kept, unused, in case it's wanted back.
- **Fix 12/14 (Lucas: it typed the answer but didn't speak):** ElevenLabs had generated the spoken audio, so it was lost in the browser. Talk no longer opens and closes the microphone itself before starting; the voice library asks for it inside startSession and keeps it open while it sets up sound (on iPhones the early open-and-close can leave playback silent). Microphone errors now come back through onError with the same plain messages. While connected, a hint says: "Can't hear it? Turn the volume up, and check the phone isn't on silent."
- **Faster start (12/14, Lucas: slow to connect):** `GET /api/voice/start` returns 204 and does nothing; the Talk card calls it when Ask opens so the server is awake before the tap. The signed URL and the session are fetched at the same time, and the log row is written after the reply. On Android the voice library waits 3 seconds after the microphone opens so the phone can switch its sound over; Talk now opens the microphone at the tap and keeps it open, so that wait runs alongside the server step instead of after it.
- **Agent tone and voice (12/14, Lucas):** the UVL Staff prompt asks for an even, professional, matter-of-fact tone, with no upbeat openers or exclamations; voice stability raised from 0.5 to 0.65. Voice changed to "Jessica - Sales & Support Pro" (gIc8QsaPK81pJ73KJ6Oc), a professional female voice Lucas chose 12/14.
- **Spoken abbreviations (12/14, Lucas):** an ElevenLabs pronunciation dictionary, "UVL Staff product words" (qSPsXbDlEawpMJsBRmdc), is attached to UVL Staff's voice. It changes only what is said, on Talk and the phone line, not the text: BNLS and Bnls = boneless, BI = bone-in, AO = H-out, HLK = heart, liver, and kidney, pk = pack, lb = pound, lbs = pounds, INV = invoice. Rules match case-sensitively on whole words. A new product with a new abbreviation needs a new rule there.
- **Spoken names on products (12/14, Lucas):** each product has "Name said out loud" on Setup > Products (`products.spoken_name`, up to 60 characters; blank says the name with BNLS, BLS, BI and AO said in full, AO as "H-out"). The voice tools use it for read-backs, questions and saved orders read aloud, and also hear it as a name for the product. Ask's spoken answers are told to use it. Screens, labels, papers and drafts keep the product's name. Filled in at release for BNLS Loins, BNLS Legs, BI Legs, AO Legs, BNLS Shoulder, BI Shoulder and Chops 4 pk. The ElevenLabs dictionary above stays as a backstop for words the app doesn't control.
- **Phone calls start (12/15, Lucas: the main line hung up at once):** both agents' opening lines and prompts use dynamic variables (greeting, channel; staff_greeting, staff_name, secret__session_token) that the website and Talk fill in. A phone call fills in none, the agents' default values are only used in tests, and ElevenLabs ends a call when one is missing. ElevenLabs' conversation initiation webhook (workspace Agents settings) now calls `POST /api/voice/call_start`, which returns them for every incoming call: channel "phone", the main-line greeting, and "Staff line. Please say your PIN." It needs no secret and reads no data, because a failed answer stops the call. The main line also gained a warm transfer to a staff phone, after taking the caller's message.
- **Incoming calls (12/15, Lucas):** Sales > Incoming calls (`/incoming-calls`), for whoever has Call notes (admins and operations leads by default; Viewer logins can look). It reads the main-line agent's conversations from ElevenLabs when it opens (`ELEVENLABS_MAIN_AGENT_ID`, `ELEVENLABS_API_KEY`; latest 100), phone calls and website chats where the visitor said something: when, caller ID, the agent's name/number/town/reason/share fields, its "Callback Requested" result, and whether the call was put through. "Waiting for a call back" lists calls that asked for one and weren't put through, and phone calls that dropped before the assistant answered; "Called back" (Call notes at Change) records who and when in `incoming_call_marks`, the only thing the app stores. "Show the call" opens the transcript. No alerts yet (Lucas: page only for now). **Hiding (12/15):** "Hide" (Call notes at Change) moves a call into a closed "Hidden calls" list (`incoming_call_hidden`, who and when), with "Show again". Admins keep "Numbers to hide" (`incoming_call_skip_numbers`): calls from those numbers always go to Hidden calls (staff phones used for testing). On 12/15 every call up to then was hidden as a test (Lucas), and 541-735-4917 was put on the list.
- **Not built from section 4:** links to a "How I got this" record (voice answers aren't stored as records) and ai_usage logging with caps (that table doesn't exist; voice calls are logged in voice_calls).
- **Tested:** unit tests for who gets Talk and for the start route (no login refused, tools off, signed URL failure opens no session, only the hash stored). In the browser: the card shows, the blocked-microphone message shows, and `/api/voice/start` returned a signed URL for Lucas (session and log row removed after). A spoken conversation needs a real microphone, so it wasn't tried here.

## 26. Donated product (Lucas, 12/14-15/26; migration 20261218000100; revert in `supabase/rollback`)

Kathy sometimes gives product away, such as to the Oregon Sheep Growers Association (OSGA) for its convention. A donation is not income. It goes out like any order, but the P&L shows it on its own lines so a donation week doesn't look like a slow week. The CPA handles the tax write-off outside the app.

- **Marking a donation:** on the order (Orders, Calls or a customer), admins see "Mark as a donation (admins)". The order's customer is who it was donated to ("Donated to"); a note is optional ("OSGA convention 2026"). "Make it a sale again" undoes it. Only admins can mark or unmark it (`set_order_donation`; the `orders_donation_guard` trigger refuses anyone else). Every change is in the change log ("marked a donation (order)", "marked a sale, not a donation (order)"). It can't be changed while the week's invoice for that customer is finalized: reopen it first. Everyone sees a "Donation to …" note on the order.
- **Columns:** `orders.donation` (true/false), `orders.donation_note`; `invoices.donation` (copied from the order) and `invoices.donated_value` (the value at normal prices, set when finalized). `pnl_week_summaries.donated` and `product_moved`. Ask's orders, invoices and pnl_week_trends views have them.
- **Pricing:** lines are priced as on any order: the customer's price, else the default, editable per line on the invoice.
- **Receipt:** the weekly invoice becomes a "Donation Receipt". The number gets -D ("3007-OSGA-D"; a reissue is "3007-OSGA-D-R1"). Every line is at its normal price, then "Value at normal prices", then "Donated, no charge" for the same amount, and Amount due $0.00. No remit-to; the footer says no payment is due. When finalized, `total` is 0 and `donated_value` holds the value.
- **Never owed:** a donation takes no payment (the database refuses one), isn't on Open invoices and has no due balance. The invoice list shows it as $0.00 with "$x donated" and a Donation tag, and leaves it out of the week's total.
- **Inventory:** packing, scanning, labels and shipping documents work as for any order. A freezer box scanned to it comes out of the freezer in that week as usual ("Out of freezer"), and stays traceable by serial, product, lb, pack date and lot.
- **Weekly P&L:** Sales, Into freezer, Other income and Total income never include a donation, and neither does Marketing's percent of income or profit. Two grey "not income" lines sit right under Sales, only in a week with a donation: **Donated product** (its value at normal prices; projected until the receipt is finalized) and **Total product moved** (Sales with freight charged + Donated product). The same in projected and final, and in closed-week snapshots from now on. P&L is admin only, so packing sees no dollars.
- **P&L detail:** Donated product lists each donation ("Donated to OSGA", its receipt and note), then each box: product, serial, lb × price = value, lot and pack date, and its **cost basis**. Cost basis (Lucas, 12/15/26) is the freezer value: a box from the freezer at the value it went in at (the same as its Out of freezer line); a fresh box at its lb × the default price on the receipt date × the freezer percent then (90% from 10/8/26), to the cent. It shows only in the P&L detail.
- **Kept out of sales numbers:** price history (Reports > Prices), average $/lb, sales by customer and product (P&L Trends), money owed, and Ask / the voice assistant (their guide says to leave donations out of sales). P&L Trends: Sales excludes donations; "Show donated product" (only when a period has one) lists Sales, Donated product and Total product moved per period, and the Trends spreadsheet has both as columns.
- **QuickBooks lines download** (Lucas, 12/15/26: include it at $0): the receipt's lines at normal prices, then a "Donated, no charge" line for minus the value, so it totals $0. QuickBooks needs an item named "Donated, no charge" for it.
- **Not changed:** sale prices, closed weeks, freezer value rules, and how packing moves leftovers into the freezer.
- **Order of release:** apply the migration before the code goes live (the Trends summary rows write the two new columns).
- **Released 12/15/26 (Lucas OK):** migration applied to live first (all 138 existing invoice numbers unchanged). Checked on a TEST week (6/7/2027, since removed) at phone width: marking the donation from the order, receipt 9907-TSGA-D at $1,569.35 value and $0.00 due, no payments, and the P&L's grey lines with box-by-box cost basis ($1,412.42 for 80 / 41 / 35 lb).

## 27. Lot numbers on invoices: in the header, on a line only when different (Raven via Lucas, 12/15/26; migration 20261221000100; revert in `supabase/rollback`)

Printing a lot on every line pushed some invoices onto two pages and wasn't needed. This changes only how the **shared invoice layout** prints lots (screen, print and PDF; every customer). Box lots, scanning, pallet manifests, packing lists, cut sheets and the invoice's box detail page keep their lots exactly as before (traceability and USDA country-of-origin records). Code: `lib/calc/invoiceLots.ts` (tests in `invoiceLots.test.ts`).

**The week's standard lot.** Each week has one. Worked out by itself: the lot on the most boxes on the week's orders (a tie: the lot packed most recently, then the first in plain text order). An admin can type another one on the Invoices page (Standard lot · Edit), or go back to the worked-out one ("Use the lot on the most boxes"). Stored as `weeks.standard_lot` (blank = worked out; `week_standard_lot()` in the database); only an admin can change it (the database refuses anyone else); every change is in the audit log (who, when, old and new). The Invoices page shows how it was chosen ("The lot on the most boxes: 140 of 152 boxes with a lot") and the week's other lots. No box with a lot yet: blank, invoices print no header lot, and Print all, Invoice PDFs and Shipping documents warn **"No standard lot for this week"** (a note; printing isn't stopped).

**The header lot.** LOT NO. in the top-right block (with Supplier, Vendor no., Invoice no. and Date) prints the standard lot when at least one box on the invoice is from it. When none is, it prints the invoice's own most common lot (same tie rule). An invoice with no boxes (a sale) prints none.

**Lines.** By default a line prints no lot. **Exception:** a line with a box whose lot differs from the header lot (freezer stock, a carry-over, a different kill) prints that lot in small text under the item name: "Lot 111526". Several: only the ones that differ, in order, separated by commas ("Lot 111526, 120426"). Only product lines (packed, or from the freezer) have boxes and so lots.

**Customer setting** "Lot numbers on invoice" (`customer_invoice_requirements.lot_mode`, Setup > Invoicing > Invoice requirements; a store uses its chain's):
- **Header, lines only when different** (`header`): the default for everyone. PCC uses it.
- **Every line** (`every_line`): the header lot as above, and every line lists all its lots.
- **None** (`none`): no lot in the header or on any line.

**Sent invoices stay as sent.** Finalizing keeps the setting and the week's standard lot at that moment in `invoices.requirements` (`lot_mode`, `standard_lot`; `invoice_requirements_for()` and `invoices_keep_requirements()`), so changing the week's lot or a setting later never changes a finalized invoice. Invoices finalized before 12/15/26 kept no lot setting and print the old way (one lot in the header when every box shared it; several: each line its own). Drafts follow today's setting and the week's lot; a reopened invoice picks up the new layout.

## 28. How the invoice looks (Lucas, 12/15/26; no migration)

Lucas approved a mockup of Redmond's 3007 invoice (`backups/invoice-redesign-20261215/`, not committed) and asked for "UVL" in the circle. The one invoice layout (section 20) now looks like this, on screen, in Print all and in the PDF (`InvoiceSheet.tsx`, `lib/pdf/invoice.ts`), for every customer:

- **Top:** the clover mark and the business name, with the address, phone and email on one line under it, top left. The title (INVOICE, DRAFT INVOICE, DONATION RECEIPT) top right, the origin line boxed under it. A rule under both. The mark, the title and the rule are the box label's teal (#00897C). Until 12/22/26 they were the brand green, with "UVL" in a circle where the mark is. The mark's shape and color are in `lib/brand/clover.ts`, used on screen and in the PDF.
- **Bill to and facts side by side:** BILL TO (the name after TO:, then the bill-to address) and STORE (name and number) on the left; Invoice no., Date, Supplier, Vendor no. and Lot no. in one block on the right. FROM no longer prints as its own block: it is the top line.
- **Lines:** small grey column headings; the item name bold; box weights small and grey under it; a lot that differs from the header in small bold (section 27); numbers right-aligned; every other line lightly shaded.
- **Totals together:** Total cases (Total boxes when cases are off) and Total lbs on the left, TOTAL DUE (AMOUNT DUE on a donation, with its value lines above) on the right, the largest text on the page.
- **Bottom:** Notes and Received by (if on) in two boxes side by side, then remit-to (if set), the footer note and the terms, centered.

Nothing on the invoice was added or dropped: every required item from section 20 still prints. Week 3007: all 20 invoices fit one page in the PDF (Redmond 3007-PCC12 had run to two); printed from the browser, Redmond measures 9.4 in of a 10.2 in page.

## 29. Navigation (Lucas, 12/15/26)

- **One list:** the top tabs, their pages and each page's own tabs are defined once, in `TABS` in `lib/auth/roles.ts`. The Setup pages come from `lib/setupSections.ts` (`SETUP_SECTIONS`), and the Reports tabs from `REPORT_TABS`. The section links under the top bar, the Reports tabs, the Setup list, the phone bar, More and the desktop menus all read it, so the labels can't drift apart.
- **Every tab has its own address:** pages by their path (`/setup/routes`). Reports tabs by `/print?tab=week|reports|setup`: clicking a tab changes the address without reloading, so refresh and Back keep the tab. Plain `/print` opens the last tab used on that device.
- **Desktop menus (`components/NavMenu.tsx`):** only on wide screens (900 px and up) with a mouse or trackpad. Phones and touch screens keep the plain tabs, the bottom bar and More, unchanged. A top tab with more than one page gets a small arrow. Hovering opens its menu after about 150 ms and closes it about 300 ms after the mouse leaves, so moving down into the menu keeps it open. Clicking the tab name still opens its page. One menu at a time; Esc or a click elsewhere closes it. The menu is lined up with the tab's right edge when it would run off the screen. The current page and tab are highlighted.
- **What's listed:** each tab's pages, with a page's own tabs in its place: Reports lists This week, Reports, Setup checks; Setup lists its pages, then Users. Orders has one page, so no menu. Left out (views and filters, not places): Packing's To pack / Done / All, Orders' One customer at a time / Spreadsheet grid, Customers' Active / Inactive / All, and the Prices views.
- **Keyboard:** Tab reaches each tab name and then its arrow button. Down arrow on either opens the menu on its first item, and Enter or Space on the arrow does too. Up and Down move through it, Home and End jump, Enter opens a page, and Esc closes it and returns to the arrow. ARIA: the arrow is a button with `aria-haspopup="menu"` and `aria-expanded`; the list is `role="menu"` with `menuitem` links. Enter on a tab name opens its page, as before.
- **Access:** a menu lists only what the person can open (`navFor`, `canSee`, P&L Trends through `withTrends`). Hiding a page in a menu isn't the lock: `proxy.ts` and the database still check every page.

## 30. The Plymouth Poultry package: PCC's invoices and weight summary (Lucas, 12/21/26; migration 20261224000100; revert in `supabase/rollback`)

**Section 31 (12/22/26) replaces what Plymouth gets.** The weight summary below still works, but no company is ticked for it.

What Plymouth Poultry's shipping documents hold, in this order, however they come out (Print package, Save PDF, Print all, Save all PDFs):

1. The bill of lading from Peterson.
2. The PCC weight summary, always page 2.
3. Each location on the route in pallet order: its packing list, then its full invoice. Key City and Port Townsend get a packing list only.

**The price rule still holds.** Heritage, Peterson and Corfini never get an invoice or a price. Plymouth is the one exception, for PCC only, with the reason kept: "PCC requested full invoices with deliveries (12/21/26)". It is an approved, standing choice, so nothing warns about it each week.

- **Whose invoices** (`party_documents.only_customer_id`): a company's invoices can be limited to one customer; a chain covers all its stores. Empty means every location on its routes. Setup > Routes asks whose and why before invoices can be ticked. The column is not a foreign key on purpose (a second link to `customers` breaks API embeds).
- **Undo:** the rollback turns a limited company's invoices off. It never widens them to everyone.

**The weight summary** (`weight_summary` in `party_documents`): one customer's cases and weight on a route, on one page. It names its customer, is offered only for the last company on a route, and has its own PDF link in the list. No products, no prices.

- **By pallet:** each pallet with that customer's boxes, as named on the bill of lading ("Plymouth 3 of 3", P3), its stores, cases and weight. Other customers' boxes are never counted; a mixed pallet says "Non-PCC boxes on this pallet: 12 cases, 284.00 lb (not included)".
- **By delivery:** each store on the route that week, in packing list order: store number, delivery date, pallet, cases, weight. Subtotals by date only when the dates differ. A store moved for one week moves on or off, as its packing list does.
- **Weights** are the net box weights the bill of lading and packing lists use.
- **The two totals must match.** If not, the page says "Totals don't match by X lb" in red, and Office > Shipping documents warns before printing. The usual cause is a box on no pallet. Boxes with no weight are warned about too.

**Who a bill of lading is for** (Lucas, 12/22/26): the company it ships to runs across the top at up to 48 pt, the biggest thing on the page, with who it ships from beside the address. The cross dock sheet prints the distributor, carrier and cross dock names large too.

## 31. The check-off sheet, and invoices for Plymouth (Lucas, 12/22/26; migrations 20261229000100 and 20261230000100; revert in `supabase/rollback`)

Plymouth Poultry asked for one sheet listing every case, so they can tick each one off by the weight on its label, and for the invoices, not the packing lists. Their shipping documents are now, in this order, however they come out (Print package, Save PDF, Print all, Save all PDFs):

1. The bill of lading from Peterson.
2. The check-off sheet, landscape.
3. The invoice of every location on the Plymouth route that week: PCC's stores in the sheet's order, then everyone else by name (Key City, Port Townsend). Drafts are included and marked DRAFT. Void invoices aren't.

No packing lists and no weight summary. Packing lists still print in every location's own package.

**The price rule** (12/2/26) is overridden for Plymouth only, with the reason kept: "Plymouth requested invoices, 12/22/26 (Lucas)". Heritage, Peterson and Corfini never get an invoice or a price.

**The check-off sheet** (`check_off` in `party_documents`; `lib/pdf/checkOff.ts`): **every case on the route's pallets, whoever it's for**, because Plymouth checks in the whole load with it (it was PCC's cases only for a few hours). Its cases and pounds match the bill of lading, pallet by pallet. It's offered only for the last company on a route. No product, box ID, lot or price.

- **A column per store**, under a band for its pallet: a chain's stores first in packing list order, then everyone else (Key City, Port Townsend), headed by name. Each cell is a case's net weight, heaviest first, to cross off. No tick box or row number by the cases: they crowded the page (Lucas, 12/22/26). Then Boxes, lb and All here for each store, the total, and blanks to fill in.
- **Every case once.** A store split across pallets has a column under each. Cases on no pallet of the route go last, under "Not on a Plymouth pallet". A case with no weight gets a blank line.
- **A box assigned to nobody** is on neither the sheet nor the bill of lading. Office > Shipping documents warns about it.
- **Weights** are the net box weights the bill of lading and packing lists use.
- **Moving a store** off the route for one week takes its invoice out. Cases still on a Plymouth pallet stay on the sheet, since Plymouth receives them, and are warned about, as are cases with no weight or no pallet.
- **Size:** nothing under 9 pt. Up to 21 cases in a store and 18 stores fit one page. Past that it carries on to another page under the same headings, with the totals at the end.
- **It reads in black and white:** heavy lines split the pallets, every other row is lightly shaded, and grey means the store has no more cases.
- **Excel:** the same layout (`lib/checkOffXlsx.ts`), from its own link in the list. The weights are numbers, so they add up in Excel.
- **UVL contact** is the first paperwork contact with a phone (Setup > Routes > Paperwork); with none it's a blank line.

## 32. Pet Mix is Organ Grind (Lucas, 12/28/26; migration 20261230000200; revert in `supabase/rollback`)

The same product under two names. USDA requires "Organ Grind", so that is the only name used from now on.

- **Pet Mix (`cp-pet`) is turned off, never deleted.** Order entry, packing, product pickers, the price list and box sizes list only products that are on. Its two old box labels (163 and 164, Key City, week of 10/26/26) and the change log still read.
- **Nothing was moved.** On 12/28/26 no order line, request, box, freezer box, invoice line, price or barcode was on Pet Mix. Kathy had changed its only lasting order (Key City, 54 lb, week of 10/26) to Organ Grind on 10/25. The migration stops if something has been put on it since.
- **The old name still finds it.** "Pet Mix" and "Petmix" are other names for Organ Grind (`product_aliases`). "Add a product" on the order screen now searches every product's other names, and shows which one matched. Voice orders match them already and read back "Organ Grind". Ask's guide says the same.
- **Never pet food.** Organ Grind is sold under the human-use label. Nothing describes it as pet food or for pets. The UVL Staff voice agent's knowledge base did ("Organ Grind is pet food made from trim, heart, and liver"); fixed live 12/28/26.
- **Not changed:** prices ($6.70 default, PCC $7.20) and box sizes (18 lb, Jerky; Kathy turned off Roll Stock on 10/25/26). Raven's sheet also lists a 35 lb Roll Stock box. OPEN: whether Organ Grind should have it.
- **Log:** the change log's source is "Pet Mix folded into Organ Grind (Lucas 12/28/26)".

## 33. Truck fuel: a weekly estimate, and the real charges beside it (Lucas, 12/29/26; migrations 20261231000200 and 20261231000300; revert in `supabase/rollback`)

Fuel was on the P&L three ways at once: truck runs (none entered), statement amounts typed as adjustments, and $175 entries under Other. Some weeks had it twice.

**The P&L uses the estimate.** "Truck fuel (estimate)" is a fixed weekly line, $175 from 10/8/26, with or without a truck run. Its amount is a dated rate in P&L Setup, so a new amount from a later week never changes earlier weeks. Real charges never touch the P&L, a closed week or Trends.

**No processing this week** ("Yes, all at $0"): driver pay, payroll taxes (SAIF and FICA), truck fuel, maintenance, insurance and depreciation are $0 in a marked week. Each has its own tick in P&L Setup (`expense_categories.skip_no_processing`). Anything typed in for the week still counts. The Weekly P&L has the button too; turning processing back on brings the costs back.

**Fuel charges** (Office > Fuel charges, `fuel_charges`): one row per card charge: date, amount, UVL truck or Other, and if wanted the station, gallons, card (last 4 digits at most), note and receipt. Several at once, with one photo of the statement for all. The date on the charge is used; nobody picks a week. A refund is a minus. The same date and amount asks first, and can be saved. Delete keeps a copy (`delete_fuel_charge()`), with Undo.
- **Who:** the `trucks` permission, now called Truck fuel. Whoever sees the Weekly P&L can read them. Packing sees nothing.

**Estimate against actual** (`/pnl/fuel`, linked from the P&L line; `lib/calc/fuel.ts`): one plain sentence, then the last 4 weeks, last 13, the year and since the start, and a chart of the two running totals.
- Whole order weeks, from the first with both an estimate and a charge (an admin can set another date) through the week of the latest UVL truck charge, so charges not entered yet don't look like savings.
- A no-processing week has no estimate and isn't in the weekly average. Its charges still count.
- No single week is called over or under: a fill-up can cover parts of two weeks.
- A closed week uses the estimate it was closed with. After three weeks with no charge, a small reminder shows.
- Ask answers from `ai.fuel_weeks`, which works it out the same way.

**Truck runs are set aside.** They take too long to enter for now. `TRUCK_RUNS_ON` in `lib/calc/truck.ts` is off: not in the menu, no "no truck run" warnings on the Weekly P&L, the ten-week trend or What's missing, no cost per stop, and no drivers panel in P&L Setup. Nothing was deleted, and the page still opens at `/truck-runs`.

**Moved from the P&L** (migration 0300): the nine statement charges, $1,766.22, with their real dates, photos and Adele's name. Adele's nine adjustments are voided and Lucas's three $175 entries removed, with copies in `deleted_records`. Thanksgiving week (11/23) is marked No processing.

OPEN (Lucas decides later): a button to put the difference on the P&L as a true-up, and suggesting a new weekly amount. Neither is built.

## 34. Scan a box (Lucas, 12/29/26; migration 20261231000400; revert in `supabase/rollback`)

Scan first, then say what happens to the box. **Freezer > Scan a box** (`/freezer/scan`), a big button at the top of Freezer and Packing.

- **Reading saves nothing.** Only a tap on a button saves. Scanning another label closes the card and shows the new box. If something was typed on the card, it asks first.
- **A scanner never presses a button.** On this page the scanner's typing is caught for the whole screen (`lib/scan/catcher.ts`, `components/scan/ScanCatcher.tsx`), and Enter does nothing to a button.
- Bluetooth or camera is remembered on the phone, with a small link to change it.
- Which card shows is worked out in `lib/calc/boxStatus.ts`: in the freezer first, else the store that has it, else the newest take-out, else a box in Not assigned.

| Where the box is | What it offers |
|---|---|
| In the freezer | Pack for an order, Grind or combine, Take out for another reason (Sold, Discarded, Other) |
| Taken out (grind, used, discarded, not found, other) | Put it back in the freezer |
| Sold with no order | It came back |
| Half or whole order, or an Add or take out entry | Nothing: it says where to change it |
| Packed for a store today | Open in Scan boxes |
| Packed on an earlier day | Return to inventory (17.10) |
| Not assigned, never in the freezer | Put in freezer, Pack for an order |
| Not assigned, from the freezer | Put it back in the freezer, Pack for an order |
| Not in the app | Put in freezer, Pack for an order (an unknown product is asked first) |

- **Pack for an order** opens Scan boxes with the label already read; every rule there still applies. A freezer box's card on Scan boxes has **Not for an order**, which comes back here.
- Buttons follow permissions: freezer actions need Freezer, packing ones need Packing. View only sees the card.

**Grind or combine** (`freezer_grinds`; take-outs with reason `combined` and `grind_id`)
- "What is it going into?" Ground Lamb, Le Trim, Stew Meat, Organ Grind or Other, and one optional note. The whole box comes out.
- The bar "Out for Ground Lamb: 2 boxes, 86.3 lb" stays until Done, or the end of the day, on that phone. While it's up the next freezer box's main button is **Add to this grind**. A scan alone never adds a box.
- A box on a From freezer label still waiting, or whose product is held with none to spare, asks first. On yes, the label's box goes back to the order as still needed.
- An older box of the same product is mentioned, never forced. A missing lot can be typed from the label.
- It never adds ground lamb to the freezer, and doesn't link a grind to what came out of it.
- **Freezer page, "Out for grinding or combining":** the last 30 days, with **Put boxes back** (tick the boxes; none ticked to start). Nobody marks a grind finished.
- "Used" is no longer offered anywhere, including freezer counts. Old records keep it, and those boxes can be put back.

**Put it back** (`put_back_in_freezer`)
- The same freezer box: serial, lot, pack date, date in, value and income week unchanged. The take-out stays, marked put back, by whom and when. Recent changes shows both.
- Twice, or from two phones, saves once. Refused, saying where it is, if the box is somewhere else now.
- A freezer box in Not assigned goes back as its own record; its packing row is copied to `deleted_records` first.
- **It came back** (sold with no order) is a new return (`box_returns` with `freezer_take_id`), valued that day, never income. The sale stays. The app says: "The invoice may need a credit. Tell Raven."
- **Add to freezer** offers Put it back for a box that was taken out, and the server refuses a second record. A **freezer count** that finds one puts it back when the count is applied.

**P&L.** Putting a box back cancels Out of freezer in the week it came out. It is never freezer income. If that week is closed, the week stays as it was and the amount is fixed as a credit in the week it went back, on its own line, "Put back in the freezer". Opening the closed week again never gives the money back twice.

**No signal.** Taking out, grinding and putting back are saved on the phone, show there at once, and upload in order. A label the phone doesn't have says "This phone doesn't have this box. It may be older, or new. Check again with signal." Anything the server refuses later is listed as not saved.

Not built: taking part of a box for a grind; linking a grind to the ground lamb that came out.
