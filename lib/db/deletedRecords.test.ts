import { describe, expect, test } from "vitest";
import { plainRestoreError } from "./deletedRecords";

describe("plainRestoreError", () => {
  test("names the box by its serial, not the row id", () => {
    expect(
      plainRestoreError(
        "Can't restore packing_weights row 52f93afc-0d8f-4573-b06b-038724ba3c66 (box 2634110123): serial 2634110123 has been scanned again since (Emerson, week of Dec 7).",
      ),
    ).toBe("Can't restore box 2634110123: serial 2634110123 has been scanned again since (Emerson, week of Dec 7).");
    expect(plainRestoreError("Can't restore packing_weights row 52f93afc-0d8f-4573-b06b-038724ba3c66: its pallet P5 no longer exists.")).toBe(
      "Can't restore this box: its pallet P5 no longer exists.",
    );
  });
});
