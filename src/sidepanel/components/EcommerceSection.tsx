import { useState } from "react";
import { Check, ChevronDown, Copy } from "lucide-react";
import type { EcommerceData, EcommerceItem } from "../../core/types";
import { formatMoney } from "../../core/url";
import {
  computeItemsSubtotal,
  formatEcommerceJson,
  formatEcommerceTable,
  getItemExtraAttributes,
  hasEcommerceContent,
} from "../lib/ecommerce";
import { CopyButton, copyText } from "./CopyButton";

function ActionCopyPill({
  label,
  title,
  getText,
}: {
  label: string;
  title: string;
  getText: () => string;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={`ecom-action-btn ${copied ? "copied" : ""}`}
      title={title}
      aria-label={title}
      onClick={() => {
        copyText(getText());
        setCopied(true);
        setTimeout(() => setCopied(false), 1200);
      }}
    >
      {copied ? <Check size={11} /> : <Copy size={11} />}
      <span>{copied ? "Copied" : label}</span>
    </button>
  );
}

function formatAttrValue(
  key: string,
  value: unknown,
  currency: string | undefined
): string {
  if (key === "discount" && typeof value === "number") {
    return formatMoney(value, currency);
  }
  if (typeof value === "object" && value !== null) {
    return JSON.stringify(value);
  }
  return String(value);
}

function EcommerceItemRow({
  item,
  index,
  fallbackCurrency,
}: {
  item: EcommerceItem;
  index: number;
  fallbackCurrency: string | undefined;
}) {
  const [open, setOpen] = useState(false);
  const extraAttrs = getItemExtraAttributes(item);
  const expandable = extraAttrs.length > 0;
  const itemCurrency = item.currency ?? fallbackCurrency;
  const title = item.item_name || item.item_id || `Item ${index + 1}`;
  const showSku = Boolean(item.item_id && item.item_id !== title);

  const content = (
    <>
      <span className="ecom-item-index num">{index + 1}</span>
      <div className="ecom-item-main">
        <div className="ecom-item-title-row">
          <span className="ecom-item-name">{title}</span>
          {item.item_variant && (
            <span className="ecom-item-variant">{item.item_variant}</span>
          )}
        </div>
        {(showSku || item.brand || item.category || item.quantity !== undefined) && (
          <div className="ecom-item-sub">
            {showSku && <span className="value-mono">{item.item_id}</span>}
            {item.brand && <span>{item.brand}</span>}
            {item.category && <span>{item.category}</span>}
            {item.quantity !== undefined && (
              <span className="num">Qty {item.quantity}</span>
            )}
          </div>
        )}
      </div>
      <div className="ecom-item-aside">
        {typeof item.price === "number" && (
          <div className="ecom-item-price num">
            <span>{formatMoney(item.price, itemCurrency)}</span>
            {item.quantity !== undefined && item.quantity !== 1 && (
              <span className="ecom-item-total">
                = {formatMoney(item.price * item.quantity, itemCurrency)}
              </span>
            )}
          </div>
        )}
        {expandable && (
          <ChevronDown
            size={13}
            className={`ecom-item-caret ${open ? "open" : ""}`}
          />
        )}
      </div>
    </>
  );

  return (
    <div className={`ecom-item-block ${open ? "open" : ""}`}>
      {expandable ? (
        <button
          type="button"
          className="ecom-item expandable"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          title={
            open
              ? "Hide item attributes"
              : `Show ${extraAttrs.length} more item attribute${extraAttrs.length === 1 ? "" : "s"}`
          }
        >
          {content}
        </button>
      ) : (
        <div className="ecom-item">{content}</div>
      )}
      {open && expandable && (
        <div className="ecom-item-drawer">
          {extraAttrs.map((attr) => (
            <div key={attr.key} className="ecom-attr-row">
              <span className="ecom-attr-label">
                <span>{attr.label}</span>
                {attr.isCustom && <span className="ecom-attr-custom">custom</span>}
              </span>
              <span className="ecom-attr-val value-mono">
                {formatAttrValue(attr.key, attr.value, itemCurrency)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function EcommerceSection({
  data,
  isPurchase = false,
}: {
  data: EcommerceData;
  isPurchase?: boolean;
}) {
  if (!hasEcommerceContent(data)) {
    return null;
  }

  const subtotal = data.value === undefined ? computeItemsSubtotal(data.items) : undefined;
  const displayTotal = data.value ?? subtotal;
  const totalLabel =
    data.value !== undefined
      ? isPurchase
        ? "Order total"
        : "Value"
      : "Items subtotal";

  const hasSummary =
    displayTotal !== undefined ||
    Boolean(data.transaction_id) ||
    Boolean(data.currency) ||
    typeof data.shipping === "number" ||
    typeof data.tax === "number" ||
    Boolean(data.coupon) ||
    Boolean(data.affiliation);

  const hasMetaFields =
    Boolean(data.transaction_id) ||
    (displayTotal === undefined && Boolean(data.currency)) ||
    typeof data.shipping === "number" ||
    typeof data.tax === "number" ||
    Boolean(data.coupon) ||
    Boolean(data.affiliation);

  return (
    <section className={`detail-section ecom-card ${isPurchase ? "is-purchase" : ""}`}>
      <div className="ecom-header">
        <div className="ecom-header-left">
          <h3 className="ecom-header-title">Ecommerce</h3>
          {data.items.length > 0 && (
            <span className="ecom-header-count num">
              {data.items.length} item{data.items.length === 1 ? "" : "s"}
            </span>
          )}
        </div>
        <div className="ecom-header-actions">
          {data.items.length > 0 && (
            <ActionCopyPill
              label="Table"
              title="Copy items as TSV table"
              getText={() => formatEcommerceTable(data)}
            />
          )}
          <ActionCopyPill
            label="JSON"
            title="Copy ecommerce JSON"
            getText={() => formatEcommerceJson(data)}
          />
        </div>
      </div>

      {hasSummary && (
        <div className="ecom-summary">
          {displayTotal !== undefined && (
            <div className="ecom-total-row">
              <span className="ecom-total-label">{totalLabel}</span>
              <div className="ecom-total-value">
                <span className={`ecom-total num ${isPurchase ? "purchase" : ""}`}>
                  {formatMoney(displayTotal, data.currency)}
                </span>
                {data.currency && (
                  <span className="ecom-currency-code num">{data.currency}</span>
                )}
              </div>
            </div>
          )}

          {hasMetaFields && (
            <div className="ecom-meta-grid">
              {data.transaction_id && (
                <div className="ecom-meta-item ecom-meta-tx">
                  <span className="ecom-meta-key">Transaction</span>
                  <span className="ecom-meta-val">
                    <span className="value-mono">{data.transaction_id}</span>
                    <CopyButton
                      getText={() => data.transaction_id!}
                      label="Copy transaction ID"
                      className="ecom-tx-copy"
                    />
                  </span>
                </div>
              )}
              {displayTotal === undefined && data.currency && (
                <div className="ecom-meta-item">
                  <span className="ecom-meta-key">Currency</span>
                  <span className="ecom-meta-val value-mono">{data.currency}</span>
                </div>
              )}
              {typeof data.shipping === "number" && (
                <div className="ecom-meta-item">
                  <span className="ecom-meta-key">Shipping</span>
                  <span className="ecom-meta-val num">
                    {formatMoney(data.shipping, data.currency)}
                  </span>
                </div>
              )}
              {typeof data.tax === "number" && (
                <div className="ecom-meta-item">
                  <span className="ecom-meta-key">Tax</span>
                  <span className="ecom-meta-val num">
                    {formatMoney(data.tax, data.currency)}
                  </span>
                </div>
              )}
              {data.coupon && (
                <div className="ecom-meta-item">
                  <span className="ecom-meta-key">Coupon</span>
                  <span className="ecom-meta-val value-mono">{data.coupon}</span>
                </div>
              )}
              {data.affiliation && (
                <div className="ecom-meta-item">
                  <span className="ecom-meta-key">Affiliation</span>
                  <span className="ecom-meta-val">{data.affiliation}</span>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {data.items.length > 0 && (
        <div className="ecom-items">
          {data.items.map((item, i) => (
            <EcommerceItemRow
              key={i}
              item={item}
              index={i}
              fallbackCurrency={data.currency}
            />
          ))}
        </div>
      )}
    </section>
  );
}
