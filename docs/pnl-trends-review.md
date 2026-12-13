# P&L Trends: what to review before stages 1–2 go live (12/13/26)

Built 12/10 as commits afe694e (stage 1) and da2a4f5 (stage 2). They are in local `main` only. Migration `20261212000100_pl_trends.sql` is **not applied**. The full plan and your 12/10 decisions are in `docs/pnl-trends-plan.md`.

## What changes for people if it goes live now

There are **no Trends screens yet** (they come in stage 3), so almost nothing looks different. The two visible changes are:

1. **Owners list (Setup > P&L Setup > Owners).** Only owners can add, change or remove owners. Today any admin can. Owners after the change: **Lucas** (added and linked to your login) and **Kathy**. Eric's entry stays on the list but is not linked to his login. Chris, Raven and Adele can still see the list but can't change it. The list can never be left empty.
2. **Weekly P&L.** Its working-out moved into a shared file so Trends uses the exact same math. The page should look and add up the same. Checked on live data: INV 3001–3006 match to the cent.

## What it adds behind the scenes

- **One access check** for Trends: Admins by default (everyone today, since all 6 users are admins), or "Owners only" when an owner switches it in P&L Setup. Weekly P&L access doesn't change.
- **Settings:** who can see Trends (owners change it), and the outlier window (8 periods) and band (1.5). Anyone who can see Trends can change those two.
- **Week summaries** saved per week, so Trends loads fast and Ask can read them.
- **Notes on weeks.** Deleting one saves a copy first, so it can be restored.
- **Per-person view choices**, so Kathy's settings follow her from phone to tablet.
- **A separate Ask login for owners** (`ai_reader_owner`) and two Ask views for trends. Ask doesn't use any of it until stage 4. Before then you'll need to set that login's password and add `AI_DB_URL_OWNER` in Vercel. I'll walk you through it.

## The math (stage 2)

- Each period's figures (income, expenses, net, with and without freezer, per lamb, per carcass lb) come from the same numbers as the weekly P&L. Months, quarters and years add up the weeks; they never average the averages.
- **A week with no net yet** (no carcass weights or no income) is left out of its month's totals and named, so one unfinished week doesn't blank the month. Today that's Oct 5, Oct 12, Oct 19, Nov 23 and Dec 14.
- **Waterfall** from the last period's net to this one's, in 9 bars:
  1. Volume (the change in lambs)
  2. Sales price and mix
  3. Freezer
  4. Other income
  5. Producer pay
  6. Processing
  7. Delivery
  8. Operating
  9. Adjustments (including one-off expense lines)

  The bars always add up exactly to the change in net.
- **"What moved most"** sentences come from the three biggest bars. For example: "Producer pay was up $11,916, $913 more than expected with 29 more lambs."
- **Outliers:** outside 1.5 times the normal spread of up to the last 8 periods. Draft weeks count toward the normal range (your Q4 answer).

## Questions for you

1. Are the owners right: you and Kathy, with Eric left unlinked?
2. Are you OK with Chris, Raven and Adele no longer being able to edit the Owners list?
3. Should Trends start as "Admins" (everyone) and you switch it to "Owners only" when you want? Or should it start as Owners only?

## If you OK it

I back up the P&L tables, apply the migration, and push. Then I check the Weekly P&L for INV 3004–3006 against today's figures and the Owners setup screen. Stage 3 (the Trends screens) comes after that, for your review.
