import assert from "node:assert/strict";
import test from "node:test";

import { parseApplyCardPurchaseSplitInput } from "./card-purchase-split.dto.js";

test("apply input: an omitted subcategory stays omitted, an explicit null means uncategorized, a value is trimmed (S3, L19)", () => {
  assert.deepEqual(parseApplyCardPurchaseSplitInput("m", "s", undefined), { monthId: "m", splitId: "s" });
  assert.deepEqual(parseApplyCardPurchaseSplitInput("m", "s", {}), { monthId: "m", splitId: "s" });
  assert.deepEqual(parseApplyCardPurchaseSplitInput("m", "s", { subcategoryId: null }), { monthId: "m", splitId: "s", subcategoryId: null });
  assert.deepEqual(parseApplyCardPurchaseSplitInput("m", "s", { subcategoryId: " sub-1 " }), { monthId: "m", splitId: "s", subcategoryId: "sub-1" });
  assert.throws(() => parseApplyCardPurchaseSplitInput("m", "s", { subcategoryId: "  " }), { message: "Subcategoría: valor obligatorio." });
});
