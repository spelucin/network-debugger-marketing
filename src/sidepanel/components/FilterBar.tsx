import type { RefObject } from "react";
import { ChevronDown, Search, X } from "lucide-react";
import type { MarketingRequest } from "../../core/types";
import {
  collectEvents,
  type FilterState,
  type SignalFilter,
} from "../lib/filters";
import { isPurchaseRequest } from "../lib/ecommerce";
import {
  isConsentRequest,
  isEcommerceRequest,
  isGatewayRequest,
  isGtmRequest,
  isServerSideRequest,
} from "../lib/signals";
import type { ListView } from "./RequestList";
import { Segmented } from "./Segmented";
import { PlatformDropdown } from "./PlatformDropdown";

interface Props {
  filters: FilterState;
  requests: MarketingRequest[];
  searchInputRef?: RefObject<HTMLInputElement>;
  onFiltersChange: (filters: FilterState) => void;
  view: ListView;
  onViewChange: (view: ListView) => void;
}

export function FilterBar({
  filters,
  requests,
  searchInputRef,
  onFiltersChange,
  view,
  onViewChange,
}: Props) {
  const events = collectEvents(requests);
  const activeSignal: SignalFilter = filters.signal ?? "all";
  const signalPills: Array<{
    id: Exclude<SignalFilter, "all">;
    label: string;
    tone: "purchase" | "ecom" | "gtm" | "consent" | "server" | "gtg";
    count: number;
  }> = [
    {
      id: "purchase",
      label: "Purchases",
      tone: "purchase",
      count: requests.filter(isPurchaseRequest).length,
    },
    {
      id: "ecommerce",
      label: "Ecommerce",
      tone: "ecom",
      count: requests.filter(isEcommerceRequest).length,
    },
    {
      id: "gtm",
      label: "GTM",
      tone: "gtm",
      count: requests.filter(isGtmRequest).length,
    },
    {
      id: "consent",
      label: "Consent",
      tone: "consent",
      count: requests.filter(isConsentRequest).length,
    },
    {
      id: "server_side",
      label: "Server-side",
      tone: "server",
      count: requests.filter(isServerSideRequest).length,
    },
    {
      id: "gtg",
      label: "GTG",
      tone: "gtg",
      count: requests.filter(isGatewayRequest).length,
    },
  ];
  const visibleSignalPills = signalPills.filter(
    (pill) => pill.count > 0 || activeSignal === pill.id
  );

  return (
    <div className="filter-bar">
      <div className="search-row">
        <div className="search-box">
          <Search size={13} className="search-icon" />
          <input
            ref={searchInputRef}
            type="text"
            className="search-input"
            placeholder="Filter requests… (/)"
            value={filters.query}
            onChange={(e) => onFiltersChange({ ...filters, query: e.target.value })}
            spellCheck={false}
          />
          {filters.query && (
            <button
              type="button"
              className="search-clear"
              onClick={() => onFiltersChange({ ...filters, query: "" })}
              aria-label="Clear filter"
            >
              <X size={12} />
            </button>
          )}
        </div>
      </div>

      <div className="tab-row tab-row-options">
        <div className="filter-controls">
          <PlatformDropdown
            requests={requests}
            value={filters.platform}
            onChange={(platform) => onFiltersChange({ ...filters, platform })}
          />
          <div className="event-select-wrap">
            <select
              className="event-select"
              value={filters.event}
              onChange={(e) => onFiltersChange({ ...filters, event: e.target.value })}
              aria-label="Filter by event"
            >
              <option value="">All events</option>
              {events.map((ev) => (
                <option key={ev} value={ev}>
                  {ev}
                </option>
              ))}
            </select>
            <ChevronDown size={12} className="event-select-caret" />
          </div>
        </div>
        <Segmented
          ariaLabel="List layout"
          className="view-toggle"
          value={view}
          options={[
            { id: "history", label: "History" },
            { id: "grouped", label: "Platforms" },
          ]}
          onChange={onViewChange}
        />
      </div>

      {visibleSignalPills.length > 0 && (
        <div
          className="signal-filter-row"
          role="group"
          aria-label="Filter by request distinction"
        >
          {visibleSignalPills.map((pill) => {
            const active = activeSignal === pill.id;
            return (
              <button
                key={pill.id}
                type="button"
                className={`signal-pill ${pill.tone} ${active ? "active" : ""}`}
                aria-pressed={active}
                onClick={() =>
                  onFiltersChange({
                    ...filters,
                    signal: active ? "all" : pill.id,
                  })
                }
              >
                <span className="signal-pill-dot" />
                <span>{pill.label}</span>
                <span className="signal-pill-count num">{pill.count}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
