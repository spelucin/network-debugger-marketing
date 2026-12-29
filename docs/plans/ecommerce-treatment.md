# Implementation Plan: Special Treatment for Ecommerce & Cross-Platform Purchase Marking

## Goal Description
Give ecommerce data and purchase conversions first-class visual and functional treatment across every supported platform:
1. **Mark all Purchase events across platforms** — unify vendor-specific purchase signals (`purchase`, `Purchase`, `PURCHASE`, OpenAI Ads `order_created`, TikTok `CompletePayment`, Pinterest `checkout`, Criteo `trackTransaction` / `vc`, Segment `Order Completed`, Adobe `events=purchase` & `commerce.purchases`, Matomo `idgoal=0` / `ec_id`, Twitter `Purchase` / `tw_sale_amount`, UA `transaction` / `pa=purchase`, Google Ads value/order conversions) with a consistent **`Purchase`** badge, emerald conversion value styling in the request list, and a 1-click **`All purchases`** option in the Events filter dropdown.
2. **Complete `EcommerceData` extraction across remaining platforms** — upgrade `BingParser`, `SnapchatParser`, `TwitterParser`, `CriteoParser`, `PinterestParser`, `MatomoParser`, `AdobeParser` (Web SDK), `GoogleAdsParser`, and `Amplitude`/`Mixpanel` so every platform's purchase and cart beacons populate `EcommerceData` (values, currencies, transaction IDs, and line items).
3. **Prominent Ecommerce card at the top of `Decoded` view** — promote `EcommerceSection` above generic `Parameters`, hide redundant top-level scalar/array fields from `Parameters` and `Custom parameters` when already shown in `EcommerceSection`, and support **expandable line-item attributes & custom item dimensions** plus **Copy Table (TSV)** and **Copy JSON**.
4. **Fix real-world GA4 `pr1=id...~nm...` tilde-encoded items & `brand`/`category` mapping** so live `gtag.js` (`v=2`) ecommerce sites decode all item fields and custom `k0`/`v0` item parameters.

---

## Cross-Platform Purchase Matrix

| Platform | Purchase Signal(s) Recognized | Parser `EcommerceData` Upgrade |
| --- | --- | --- |
| **GA4** | `eventName === "purchase"` | Add tilde-delimited `pr1=id...~nm...~k0...~v0...` decoding, `brand`/`category` normalization, and secondary item fields (`discount`, `item_list_name`, `c2..c5`) |
| **OpenAI Ads** | `eventName === "order_created"` | Converts minor-unit `amount` to major units + `contents` items; mark `isPurchase` |
| **Meta** | `eventName === "Purchase"` (Pixel & CAPI) | Already populates `EcommerceData`; mark `isPurchase` |
| **TikTok** | `CompletePayment`, `Purchase` | Already populates `EcommerceData`; mark `isPurchase` |
| **Google Ads** | `conversion` (excluding linker/remarketing/viewthrough/log/config) with `value` or `oid`/`transaction_id` | Extract `oid` / `transaction_id` into `EcommerceData.transaction_id`; mark `isPurchase` |
| **Pinterest** | `event === "checkout"` | Populate `EcommerceData` even when `line_items` is omitted (`ed[value]`, `ed[currency]`, `ed[order_id]`); mark `isPurchase` |
| **Snapchat** | `PURCHASE` | **New**: extract `price`, `currency`, `transaction_id`, and `item_ids` / `item_category` into `EcommerceData`; mark `isPurchase` |
| **Bing UET** | `evt === "purchase"` or `ecomm_pagetype === "purchase"` (or `transaction_id` present) | **New**: extract `gv` / `ecomm_totalvalue`, `gc` / `currency`, `transaction_id`, and `items` / `ecomm_prodid` into `EcommerceData`; mark `isPurchase` |
| **Criteo** | `e === "trackTransaction"` / `"vc"` / `"purchase"` or `transactionid` present | **New**: extract `transactionid`, `item` JSON/list (`id`, `price`, `quantity`), and `productid` into `EcommerceData`; mark `isPurchase` |
| **Twitter / X** | `event === "Purchase"` or `tw_order_id` / `tw_sale_amount > 0` | **New**: extract `tw_sale_amount` / `tw_value`, `tw_currency`, `tw_order_id`, and `contents` JSON items into `EcommerceData`; mark `isPurchase` |
| **Segment / Tealium** | Segment `Order Completed` / `Purchase`; Tealium `order_id` + `order_total` | Add Tealium order extraction; mark `isPurchase` |
| **Adobe** | AppMeasurement `events` contains `purchase` (even when `eventName` is `"PageView"`) or `purchaseID`; Web SDK `commerce.purchases` | **New for Web SDK**: extract `xdm.commerce.order` (`purchaseID`, `priceTotal`, `currencyCode`) + `xdm.productListItems`; mark `isPurchase` on both |
| **Matomo** | `idgoal === "0"` or `ec_id` present | Populate `EcommerceData` even without `ec_items` (including `revenue`, `ec_id`, `ec_tx` tax, `ec_sh` shipping) and name bare `idgoal=0` hits `"Ecommerce Order"`; mark `isPurchase` |
| **Reddit** | `Purchase` | Already populates `EcommerceData`; mark `isPurchase` |
| **Universal Analytics** | `t === "transaction"` or `pa === "purchase"` | Extract `pa=purchase` signals; mark `isPurchase` |
| **Amplitude / Mixpanel / Heap** | Event `Purchase` / `Order Completed` / `$purchase` (or `$revenue` / `revenue` on purchase events) | **New**: populate `EcommerceData` (`value`, `currency`, `transaction_id`) when revenue/order properties are present; mark `isPurchase` |

---

## Proposed Changes

### 1. Core Types & Cross-Platform Ecommerce Parser Upgrades

- **`src/core/types.ts`**:
  - Extend `EcommerceItem` with optional typed fields (`discount?: number`, `affiliation?: string`, `item_list_id?: string`, `item_list_name?: string`, `location_id?: string`, `item_category2?: string`, `item_category3?: string`, `item_category4?: string`, `item_category5?: string`, `custom?: Record<string, unknown>`).
  - Add `isPurchase?: boolean` to `EcommerceData`.
- **Platform Parsers**:
  - `ga4/parser.ts`: Add `extractTildeItems(q)` (`pr1=id...~nm...~k0...~v0...`), fix `br` → `brand` and `ca` → `category`, decode `c2..c5`/`ds`/`ln`/`li`/`lp`/`af`/`lo`, skip `^pr\d+$` from custom params, and set `isPurchase: eventName.toLowerCase() === "purchase"`.
  - `snapchat`, `bing`, `criteo`, `twitter`: Populate `EcommerceData` (`items`, `value`, `currency`, `transaction_id`, `isPurchase`).
  - `pinterest` & `matomo`: Populate `EcommerceData` even when line items are absent (`ed[value]` / `ed[order_id]`; Matomo `idgoal=0` / `ec_id` / `revenue` / `ec_sh` / `ec_tx`) and set `isPurchase`.
  - `adobe`: Set `isPurchase` on AppMeasurement when `q.events` includes `purchase` or `purchaseID` is set; extract AEP Web SDK `xdm.commerce.order` + `xdm.productListItems` into `EcommerceData` with `isPurchase` on `commerce.purchases`.
  - `google-ads`: Extract `oid` / `transaction_id` into `EcommerceData.transaction_id` and mark `eventName === "conversion"` with `value !== undefined || transaction_id !== undefined` as `isPurchase: true`.
  - `openai-ads`, `meta`, `tiktok`, `reddit`, `segment`, `universal-analytics`, `amplitude`, `mixpanel`: Ensure `ecommerce` (and `isPurchase: true`) is set for all purchase events.

---

### 2. Shared Purchase Classifier, De-duplication & Export Helpers (`src/sidepanel/lib/ecommerce.ts`)

- `isPurchaseRequest(request: MarketingRequest): boolean` — checks `request.decoded?.ecommerce?.isPurchase` first, then falls back to platform-aware event matching (`purchase`, `order_created` on OpenAI Ads, `completepayment`, `checkout` on Pinterest, `tracktransaction` / `vc` on Criteo, `order completed`, `commerce.purchases`, `transaction` on UA, `ecommerce order` on Matomo).
- `filterRedundantEcommerceParams(params, ecommerce, platform)` — hides scalar/array keys from `Parameters` and `Custom parameters` *only* when their values are already rendered in `EcommerceSection`.
- `getItemExtraAttributes(item)` — returns secondary standard item attributes and custom item dimensions for the expandable item drawer.
- `formatEcommerceTable(data)` & `formatEcommerceJson(data)` — clipboard formatters for TSV spreadsheet paste and normalized JSON.

---

### 3. UI Marking in `RequestList`, `FilterBar` & Promoted Ecommerce Card in `Detail`

- **`RequestList.tsx`**: Render compact emerald `Purchase` badge (`.row-badge-purchase`) + emerald-tinted `.row-value.purchase` on purchase rows.
- **`FilterBar.tsx` & `filters.ts`**: Support pinned `"__purchases__"` (`"All purchases"`) option at the top of the `All events` `<select>` whenever any captured request is a purchase.
- **`EcommerceSection.tsx` & `Detail.tsx`**:
  - Promote `<EcommerceSection />` **above** `<ParamSection title="Parameters" />` in `DetailDecoded` and show the `Purchase` badge in the detail/card header.
  - Render structured order metadata (`Total` or computed `Items subtotal`, `Transaction` with copy button, `Shipping`, `Tax`, `Coupon`, `Affiliation`), **Copy Table** & **Copy JSON** actions, and **expandable numbered product rows** revealing all secondary item fields and custom item parameters.
  - Apply `filterRedundantEcommerceParams` to `standardParameters` and `customParameters` in `DetailDecoded`.
