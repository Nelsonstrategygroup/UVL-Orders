// "How to use this" (SPEC 10, Phase 6): a short guide for Kathy and Chris,
// with screenshots from the app. Open to every role, from Settings.

import Link from "next/link";
import { requireUser } from "@/lib/auth/current-user";
import { homeFor, onlyPacking } from "@/lib/auth/roles";

export const metadata = { title: "How to use this · Umpqua Valley Lamb" };

function Shot({ src, alt, caption }: { src: string; alt: string; caption: string }) {
  return (
    <figure className="m-0 my-3">
      {/* eslint-disable-next-line @next/next/no-img-element -- plain screenshots, no resizing needed */}
      <img
        src={src}
        alt={alt}
        width={500}
        height={863}
        className="h-auto w-full max-w-[320px] rounded-[12px] border border-line"
        loading="lazy"
      />
      <figcaption className="small muted mt-1 max-w-[320px]">{caption}</figcaption>
    </figure>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <section className="mt-6">
      <h3 className="mb-1">
        {n}. {title}
      </h3>
      <div className="text-[1.02rem] leading-relaxed">{children}</div>
    </section>
  );
}

export default async function HelpPage() {
  const user = await requireUser();
  // Someone who only packs gets Chris's steps first.
  const packer = onlyPacking(user.perms, user.role);
  const home = homeFor(user.perms, user.role);

  const chris = (
    <section className="panel mt-4" aria-labelledby="for-chris">
      <h2 id="for-chris">For packing (Chris)</h2>
      <Step n={1} title="Open the app">
        Tap the <b>UV</b> icon on the tablet&apos;s home screen. You only log in once a day. If it asks in the morning, log in
        again. You only see the Packing screen.
      </Step>
      <Step n={2} title="Tap a row to weigh it">
        Type the weight in pounds and tap <b>Save weight</b>. The row turns green with a check. For something in several
        boxes or cases, save each weight; they add up. Made a mistake? Tap <b>Remove</b> next to it, or <b>Undo</b> at the top.
      </Step>
      <Step n={3} title="Short, over, not filled, or a problem">
        For orders in pounds, the row says how much short or over. For orders in pieces, type <b>How many</b> to show 13 of
        14. Couldn&apos;t fill it at all? Tick <b>Not filled</b>. Something wrong? Tick <b>Flag this line</b> and say why; Kathy
        sees it.
      </Step>
      <Step n={4} title="Scan boxes onto pallets">
        Tap <b>Scan boxes</b> and scan a box. If more than one store needs it, tap the store on the box&apos;s label (the label
        number is on each button). The app then shows the pallet in big letters (<b>→ P3</b>). Tap <b>Put on P3</b> and carry it
        there. If it says <b>Over the order</b>, check the label. Scanned a box twice, or put one in the wrong place? Scan it
        again and tap <b>Wrong store</b> or <b>Wrong pallet</b>. No pallet yet? Write a tag on the pallet, type it, and tap <b>Start</b>. When a pallet is
        full, tap <b>Pallet full</b>. Packing one customer at a time? <b>Lock to a customer</b> and every scan goes to them.
        Each box holds one product only.
      </Step>
      <Step n={5} title="Scan a box, for anything else">
        Tap <b>Scan a box</b> at the top of Packing or Freezer and scan. It says what the box is and where it is. Just checking?
        Scan the next box. Nothing is saved until you tap a button. To pull boxes for ground lamb, tap{" "}
        <b>Grind or combine</b> and pick what they&apos;re going into. For the next boxes tap <b>Add to this grind</b>, then{" "}
        <b>Done</b>. Didn&apos;t use one? Scan it again and tap <b>Put it back in the freezer</b>.
      </Step>
      <Step n={6} title="To pack, Done, All">
        <b>To pack</b> shows what&apos;s left. <b>Done</b> shows finished customers. <b>All</b> shows everyone. New orders show
        up by themselves within a few seconds.
      </Step>
      <Step n={7} title="Paper copy">
        If the internet is down, pack on the <Link href="/packing/weigh">Box weight sheet</Link>: find the product, then the
        store, and write each box&apos;s weight in a box on that row. The <Link href="/packing/print">Pallet Sheet</Link> lists
        each store&apos;s products to check off on the pallet. Print both before packing day. Afterwards, type the weights in on{" "}
        <Link href="/packing/paper">Type in from paper</Link>, which is laid out the same. Both are also under <b>More</b>,{" "}
        <b>Reports</b>.
      </Step>
    </section>
  );

  const kathy = (
    <section className="panel mt-4" aria-labelledby="for-kathy">
      <h2 id="for-kathy">For orders (Kathy)</h2>
      <Step n={1} title="Calls: one customer at a time">
        Open <b>Calls</b>. Customers whose call day is today come first, then call-backs. Tap the big button to call them.
        <Shot
          src="/help/calls.jpg"
          alt="The Calls screen showing one customer with a Call button and big buttons for their answer"
          caption="Tap Same as last week, Different order, No order this week, or Call back later."
        />
      </Step>
      <Step n={2} title="Entering an order">
        Tap <b>+</b> and <b>−</b>, or type a number. It saves by itself as you go. Cuts they usually buy are at the top.
        <Shot
          src="/help/order-editor.jpg"
          alt="The order screen with plus and minus buttons beside each cut"
          caption="Tap Done when you're finished. You can always come back and change it."
        />
      </Step>
      <Step n={3} title="Read it back">
        After saving, the order shows in big type. Read it back to the customer, then tap <b>Next</b>. If you tapped the wrong
        thing, tap <b>Undo</b> at the top.
        <Shot
          src="/help/read-back.jpg"
          alt="Saved. Read this back to them, with the order in large type"
          caption="Fix something opens the order again."
        />
      </Step>
      <Step n={4} title="This week: how many lambs">
        <b>This week</b> shows how many lambs to order and which part sets that number. Type <b>Your number</b> to use a
        different count. Fill in the producer and the processing day, then tap <b>Copy message</b> to text the producer.
        <Shot
          src="/help/this-week.jpg"
          alt="This week with 6 lambs to order and the message for the producer"
          caption="Follow-ups that are due show further down, each with a Done button."
        />
      </Step>
      <Step n={5} title="The cut sheet">
        Open <b>Cut sheet</b> from <b>More</b>. For a new week, tap <b>Copy the sheet for ...</b> and change the numbers. Red counts
        mean a set doesn&apos;t add up to whole lambs.
        <Shot
          src="/help/cut-sheet-check.jpg"
          alt="A set with a red count that says Front shanks 160 of 80"
          caption="Here the sheet lists front shanks twice: 160 of 80. Fix the line and the red goes away."
        />
        If customers are linked to a set, <b>Put these on this set</b> adds their orders to it.
      </Step>
      <Step n={6} title="Print it for Mohawk">
        At the bottom, <b>What Mohawk gets</b> shows the sheet as it prints. Tap <b>Print or save as PDF</b>. Afterward it asks
        <b> Did this go to Mohawk?</b> Tap <b>Yes</b> once it&apos;s on its way, or <b>Not yet</b> if you only printed a copy to
        check. If you change it after that, the app says <b>Send an update</b>.
        <Shot
          src="/help/cut-sheet-print.jpg"
          alt="The printed sheet preview with the Print or save as PDF button"
          caption="Email to Mohawk sends a plain-text copy. Print is the colored one."
        />
      </Step>
      <Step n={7} title="Half and whole lambs, freezer, customers">
        <b>Half and whole</b> walks you through each cut. It says <b>In freezer</b> or <b>Cut fresh</b> for each, and anything
        the freezer can&apos;t cover is added to this week&apos;s order. Tap <b>Mark filled</b> when it&apos;s picked up.{" "}
        <b>Freezer</b> shows the boxes, pounds and counts in the freezer; tap a product to see its boxes, oldest first. On a customer&apos;s page, <b>Log a contact</b> keeps notes and follow-ups.{" "}
        <b>Reports</b> has everything to print or download, by day of the week: order sheets,
        the cut sheet, the Box Label Report, the paper packing copy, and spreadsheets of the week&apos;s orders, product totals,
        the packing record, customers, a customer&apos;s history, sales over a date range, and the freezer.
      </Step>
    </section>
  );

  return (
    <div className="mx-auto max-w-[760px]">
      <h2>How to use this</h2>
      <p className="muted mt-1">Short steps for the jobs you do each week.</p>

      <section className="panel mt-4">
        <h3>For everyone</h3>
        <ul className="mb-0 list-disc space-y-2 pl-5 text-[1.02rem] leading-relaxed">
          <li>
            You stay logged in all day. At 3 in the morning it logs you out; the next time you open it, log in again.
          </li>
          <li>Almost everything saves by itself. Quick taps show an <b>Undo</b> button at the top for a few seconds.</li>
          <li>If it says &ldquo;Couldn&apos;t save,&rdquo; check the internet and try again.</li>
          <li>
            Passwords: to change yours, tap <b>My account</b>, then <b>Change my password</b>. Forgot it? On the login page,
            tap <b>Forgot password?</b> and we&apos;ll email you a link to set a new one.
          </li>
          <li>
            Words too small? Tap <b>My account</b> at the top and turn on <b>Larger text</b>.
          </li>
          <li>
            Put it on your home screen like an app. On an iPhone or iPad, open it in Safari, tap the Share button, then{" "}
            <b>Add to Home Screen</b>. On Android, open it in Chrome, tap the menu, then <b>Install app</b> or{" "}
            <b>Add to Home screen</b>.
          </li>
        </ul>
      </section>

      {packer ? chris : kathy}
      {!packer && chris}

      <p className="mt-6">
        <Link href={home} className="btn">
          Back
        </Link>
      </p>
    </div>
  );
}
