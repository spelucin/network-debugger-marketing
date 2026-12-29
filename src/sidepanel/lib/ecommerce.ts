import type {
  EcommerceData,
  EcommerceItem,
  MarketingRequest,
  Parameter,
  Platform,
} from "../../core/types";
import { bareName } from "../../definitions";

/** True when `data` contains at least one displayable ecommerce field or item. */
export function hasEcommerceContent(
  data: EcommerceData | undefined
): data is EcommerceData {
  if (!data) return false;
  return (
    data.items.length > 0 ||
    data.value !== undefined ||
    Boolean(data.transaction_id) ||
    typeof data.shipping === "number" ||
    typeof data.tax === "number" ||
    Boolean(data.coupon) ||
    Boolean(data.affiliation)
  );
}

/** Sum `price * (quantity ?? 1)` across items when at least one item carries a numeric price. */
export function computeItemsSubtotal(items: EcommerceItem[]): number | undefined {
  let sum = 0;
  let hasPricedItem = false;
  for (const item of items) {
    if (typeof item.price === "number" && Number.isFinite(item.price)) {
      hasPricedItem = true;
      const qty =
        typeof item.quantity === "number" && Number.isFinite(item.quantity)
          ? item.quantity
          : 1;
      sum += item.price * qty;
    }
  }
  return hasPricedItem ? Math.round(sum * 100) / 100 : undefined;
}

const UNIVERSAL_PURCHASE_EVENTS = new Set([
  "purchase",
  "$purchase",
  "order completed",
  "order_completed",
]);

/**
 * Classifies whether a captured marketing request represents a completed
 * purchase / order conversion across all supported platforms.
 */
export function isPurchaseRequest(request: MarketingRequest): boolean {
  if (request.decoded?.ecommerce?.isPurchase === true) return true;

  const eventName = (request.decoded?.eventName ?? request.eventName ?? "")
    .trim()
    .toLowerCase();
  if (!eventName) return false;

  if (UNIVERSAL_PURCHASE_EVENTS.has(eventName)) return true;

  switch (request.platform) {
    case "openai_ads":
      return eventName === "order_created";
    case "tiktok":
      return eventName === "completepayment";
    case "pinterest":
      return eventName === "checkout";
    case "criteo":
      return eventName === "tracktransaction" || eventName === "vc";
    case "adobe":
      return eventName === "commerce.purchases";
    case "universal_analytics":
      return eventName === "transaction";
    case "matomo":
      return eventName === "ecommerce order";
    case "google_ads": {
      if (eventName !== "conversion") return false;
      const ecom = request.decoded?.ecommerce;
      return Boolean(ecom && (ecom.value !== undefined || ecom.transaction_id));
    }
    default:
      return false;
  }
}

const VALUE_KEYS = new Set([
  "value",
  "ed[value]",
  "m.value",
  "revenue",
  "$revenue",
  "total",
  "order_total",
  "gv",
  "ecomm_totalvalue",
  "tw_sale_amount",
  "tw_value",
  "xdm.commerce.order.pricetotal",
]);

const CURRENCY_KEYS = new Set([
  "currency",
  "ed[currency]",
  "m.currency",
  "currency_code",
  "order_currency",
  "gc",
  "tw_currency",
  "xdm.commerce.order.currencycode",
]);

const TRANSACTION_ID_KEYS = new Set([
  "transaction_id",
  "order_id",
  "ed[order_id]",
  "transactionid",
  "m.transactionid",
  "tw_order_id",
  "ec_id",
  "purchaseid",
  "oid",
  "xdm.commerce.order.purchaseid",
]);

const SHIPPING_KEYS = new Set(["shipping", "order_shipping", "ec_sh"]);
const TAX_KEYS = new Set(["tax", "order_tax", "ec_tx"]);
const COUPON_KEYS = new Set(["coupon", "order_coupon", "promo_code"]);
const AFFILIATION_KEYS = new Set(["affiliation"]);

const ITEM_BLOB_KEYS = new Set([
  "items",
  "contents",
  "cd[contents]",
  "products",
  "m.products",
  "ec_items",
  "ed[line_items]",
  "line_items",
  "item",
  "item_ids",
  "productid",
  "ecomm_prodid",
  "xdm.productlistitems",
]);

function matchesAny(set: ReadonlySet<string>, rawLower: string, bareLower: string): boolean {
  return set.has(rawLower) || set.has(bareLower);
}

/**
 * Hides top-level scalar and item-array parameters from `Parameters` / `Custom parameters`
 * ONLY when their corresponding values are already rendered inside `EcommerceSection`.
 */
export function filterRedundantEcommerceParams(
  params: Parameter[],
  ecommerce: EcommerceData | undefined,
  platform: Platform
): Parameter[] {
  if (!hasEcommerceContent(ecommerce)) return params;

  const hasValue = ecommerce.value !== undefined;
  const hasCurrency = Boolean(ecommerce.currency);
  const hasTxId = Boolean(ecommerce.transaction_id);
  const hasShipping = typeof ecommerce.shipping === "number";
  const hasTax = typeof ecommerce.tax === "number";
  const hasCoupon = Boolean(ecommerce.coupon);
  const hasAffiliation = Boolean(ecommerce.affiliation);
  const hasItems = ecommerce.items.length > 0;

  return params.filter((p) => {
    const rawLower = p.key.toLowerCase();
    const bareLower = bareName(platform, p.key).toLowerCase();

    if (hasValue) {
      if (matchesAny(VALUE_KEYS, rawLower, bareLower)) return false;
      if (platform === "snapchat" && bareLower === "price") return false;
      if (platform === "universal_analytics" && rawLower === "tr") return false;
    }

    if (hasCurrency) {
      if (matchesAny(CURRENCY_KEYS, rawLower, bareLower)) return false;
      if (platform === "universal_analytics" && rawLower === "cu") return false;
      if (platform === "adobe" && rawLower === "cc") return false;
    }

    if (hasTxId) {
      if (matchesAny(TRANSACTION_ID_KEYS, rawLower, bareLower)) return false;
      if (platform === "universal_analytics" && rawLower === "ti") return false;
    }

    if (hasShipping) {
      if (matchesAny(SHIPPING_KEYS, rawLower, bareLower)) return false;
      if (platform === "universal_analytics" && rawLower === "ts") return false;
    }

    if (hasTax) {
      if (matchesAny(TAX_KEYS, rawLower, bareLower)) return false;
      if (platform === "universal_analytics" && rawLower === "tt") return false;
    }

    if (hasCoupon) {
      if (matchesAny(COUPON_KEYS, rawLower, bareLower)) return false;
      if (platform === "universal_analytics" && rawLower === "tcc") return false;
    }

    if (hasAffiliation) {
      if (matchesAny(AFFILIATION_KEYS, rawLower, bareLower)) return false;
      if (platform === "universal_analytics" && rawLower === "ta") return false;
    }

    if (hasItems) {
      if (matchesAny(ITEM_BLOB_KEYS, rawLower, bareLower)) return false;
      if (platform === "twitter" && /^contents\[\d+\]$/.test(rawLower)) return false;
    }

    return true;
  });
}

export interface ItemExtraAttribute {
  key: string;
  label: string;
  value: unknown;
  isCustom: boolean;
}

const PRIMARY_ITEM_KEYS = new Set([
  "item_id",
  "item_name",
  "item_variant",
  "price",
  "quantity",
  "brand",
  "category",
  "currency",
  "custom",
]);

const SECONDARY_ITEM_SPECS: ReadonlyArray<{ key: keyof EcommerceItem & string; label: string }> = [
  { key: "discount", label: "Discount" },
  { key: "coupon", label: "Coupon" },
  { key: "item_list_name", label: "List name" },
  { key: "item_list_id", label: "List ID" },
  { key: "position", label: "Position" },
  { key: "affiliation", label: "Affiliation" },
  { key: "location_id", label: "Location ID" },
  { key: "item_category2", label: "Category 2" },
  { key: "item_category3", label: "Category 3" },
  { key: "item_category4", label: "Category 4" },
  { key: "item_category5", label: "Category 5" },
];

const SECONDARY_ITEM_KEY_SET = new Set<string>(SECONDARY_ITEM_SPECS.map((s) => s.key));

/**
 * Extracts secondary standard item fields and item-scoped custom dimensions
 * for an expandable item drawer.
 */
export function getItemExtraAttributes(item: EcommerceItem): ItemExtraAttribute[] {
  const attrs: ItemExtraAttribute[] = [];

  for (const spec of SECONDARY_ITEM_SPECS) {
    const val = item[spec.key];
    if (val !== undefined && val !== null && val !== "") {
      attrs.push({
        key: spec.key,
        label: spec.label,
        value: val,
        isCustom: false,
      });
    }
  }

  if (item.custom && typeof item.custom === "object") {
    for (const [k, v] of Object.entries(item.custom)) {
      if (v !== undefined && v !== null && v !== "") {
        attrs.push({
          key: k,
          label: k,
          value: v,
          isCustom: true,
        });
      }
    }
  }

  for (const [k, v] of Object.entries(item)) {
    if (PRIMARY_ITEM_KEYS.has(k) || SECONDARY_ITEM_KEY_SET.has(k)) continue;
    if (v !== undefined && v !== null && v !== "") {
      attrs.push({
        key: k,
        label: k,
        value: v,
        isCustom: true,
      });
    }
  }

  return attrs;
}

function escapeTsvCell(val: unknown): string {
  if (val === undefined || val === null) return "";
  const str = typeof val === "object" ? JSON.stringify(val) : String(val);
  return str.replace(/[\t\r\n]+/g, " ").trim();
}

/** Formats ecommerce line items as a tab-separated table ready to paste into Sheets/Excel. */
export function formatEcommerceTable(data: EcommerceData): string {
  const headers = [
    "#",
    "Item ID",
    "Item Name",
    "Variant",
    "Brand",
    "Category",
    "Quantity",
    "Unit Price",
    "Line Total",
    "Currency",
    "Coupon",
    "Discount",
  ];

  const rows = data.items.map((item, idx) => {
    const qty = typeof item.quantity === "number" ? item.quantity : 1;
    const lineTotal =
      typeof item.price === "number"
        ? Math.round(item.price * qty * 100) / 100
        : undefined;
    return [
      idx + 1,
      item.item_id ?? "",
      item.item_name ?? "",
      item.item_variant ?? "",
      item.brand ?? "",
      item.category ?? "",
      item.quantity ?? "",
      item.price ?? "",
      lineTotal ?? "",
      item.currency ?? data.currency ?? "",
      item.coupon ?? "",
      item.discount ?? "",
    ]
      .map(escapeTsvCell)
      .join("\t");
  });

  return [headers.join("\t"), ...rows].join("\n");
}

/** Formats normalized `EcommerceData` as pretty-printed JSON. */
export function formatEcommerceJson(data: EcommerceData): string {
  return JSON.stringify(data, null, 2);
}
