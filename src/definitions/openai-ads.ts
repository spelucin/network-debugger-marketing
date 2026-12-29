import { define, type ParameterDefinition } from "./types";
import type { KnownEventSpec } from "./index";

export const OPENAI_ADS_DOCS = "https://openai.com/business/";

export const OPENAI_ADS_DEFINITIONS: ParameterDefinition[] = [
  // Standard / payload data fields
  define(
    "type",
    "Data Type",
    "OpenAI Ads event data shape: contents, customer_action, plan_enrollment, or custom.",
    "standard",
    { documentationUrl: OPENAI_ADS_DOCS }
  ),
  define(
    "amount",
    "Amount (Minor Units)",
    "Integer monetary value in the currency's standard minor unit (e.g. 12999 = $129.99 USD).",
    "standard",
    { type: "number", documentationUrl: OPENAI_ADS_DOCS }
  ),
  define(
    "value",
    "Value",
    "Monetary value associated with the conversion event.",
    "standard",
    { type: "currency", documentationUrl: OPENAI_ADS_DOCS }
  ),
  define(
    "currency",
    "Currency",
    "3-letter ISO 4217 currency code (e.g. USD, EUR, JPY).",
    "standard",
    { documentationUrl: OPENAI_ADS_DOCS }
  ),
  define(
    "contents",
    "Contents",
    "List of products or content items involved in the event.",
    "ecommerce",
    { type: "json", documentationUrl: OPENAI_ADS_DOCS }
  ),
  define(
    "custom_event_name",
    "Custom Event Name",
    "User-defined event label required when the event type is custom.",
    "standard",
    { documentationUrl: OPENAI_ADS_DOCS }
  ),
  define(
    "order_id",
    "Order ID",
    "Unique order or transaction identifier.",
    "standard",
    { type: "id", documentationUrl: OPENAI_ADS_DOCS }
  ),
  define(
    "transaction_id",
    "Transaction ID",
    "Unique transaction identifier.",
    "standard",
    { type: "id", documentationUrl: OPENAI_ADS_DOCS }
  ),

  // Context / attribution / deduplication / user matching
  define(
    "pid",
    "Pixel ID",
    "OpenAI Ads Pixel identifier (e.g. px_...).",
    "context",
    { type: "id", documentationUrl: OPENAI_ADS_DOCS }
  ),
  define(
    "event_id",
    "Event ID",
    "Unique identifier used to deduplicate browser (oaiq) and Conversions API events.",
    "context",
    { type: "id", documentationUrl: OPENAI_ADS_DOCS }
  ),
  define(
    "oppref",
    "OpenAI Click Reference",
    "Encrypted ad-click attribution token appended to landing URLs from ChatGPT Ads.",
    "context",
    { type: "id", documentationUrl: OPENAI_ADS_DOCS }
  ),
  define(
    "obref",
    "OpenAI Browser Reference",
    "First-party browser attribution token stored by the OpenAI Ads SDK.",
    "context",
    { type: "id", documentationUrl: OPENAI_ADS_DOCS }
  ),
  define(
    "action_source",
    "Action Source",
    "Where the conversion took place (e.g. website, app).",
    "context",
    { documentationUrl: OPENAI_ADS_DOCS }
  ),
  define(
    "event_time",
    "Event Time",
    "Unix timestamp (seconds) when the event occurred.",
    "context",
    { type: "timestamp", documentationUrl: OPENAI_ADS_DOCS }
  ),
  define(
    "validate_only",
    "Validate Only",
    "When true, validates the Conversions API payload without recording conversions.",
    "context",
    { type: "boolean", documentationUrl: OPENAI_ADS_DOCS }
  ),
  define(
    "emails_sha256",
    "Hashed Emails (SHA-256)",
    "SHA-256 hashed, normalized user email addresses for attribution matching.",
    "context",
    { type: "json", documentationUrl: OPENAI_ADS_DOCS }
  ),
  define(
    "email",
    "Hashed Email",
    "Hashed user email list for Conversions API matching.",
    "context",
    { type: "json", documentationUrl: OPENAI_ADS_DOCS }
  ),
  define(
    "em",
    "Hashed Email",
    "SHA-256 hashed user email for Conversions API matching.",
    "context",
    { type: "json", documentationUrl: OPENAI_ADS_DOCS }
  ),
  define(
    "phones_sha256",
    "Hashed Phones (SHA-256)",
    "SHA-256 hashed user phone numbers for attribution matching.",
    "context",
    { type: "json", documentationUrl: OPENAI_ADS_DOCS }
  ),
  define(
    "phone",
    "Hashed Phone",
    "Hashed user phone list for Conversions API matching.",
    "context",
    { type: "json", documentationUrl: OPENAI_ADS_DOCS }
  ),
  define(
    "external_id",
    "External ID",
    "Advertiser-assigned user identifier (hashed).",
    "context",
    { type: "id", documentationUrl: OPENAI_ADS_DOCS }
  ),
  define(
    "countries",
    "Countries",
    "ISO country codes supplied for user matching.",
    "context",
    { documentationUrl: OPENAI_ADS_DOCS }
  ),
  define(
    "cities",
    "Cities",
    "User city names supplied for user matching.",
    "context",
    { documentationUrl: OPENAI_ADS_DOCS }
  ),
  define(
    "postal_codes",
    "Postal Codes",
    "User postal codes supplied for user matching.",
    "context",
    { documentationUrl: OPENAI_ADS_DOCS }
  ),
];

export const OPENAI_ADS_DEFINITION_MAP = new Map(
  OPENAI_ADS_DEFINITIONS.map((d) => [d.name, d])
);

export const OPENAI_ADS_KNOWN_EVENTS: KnownEventSpec[] = [
  { name: "page_viewed", label: "Page Viewed", expected: ["type"], description: "Fired when a visitor views a page (contents data type)." },
  { name: "contents_viewed", label: "Contents Viewed", expected: ["type", "contents"], description: "Fired when a visitor views a product or content detail page." },
  { name: "items_added", label: "Items Added", expected: ["type", "contents"], description: "Fired when items are added to a cart or list." },
  { name: "checkout_started", label: "Checkout Started", expected: ["type", "amount", "currency"], description: "Fired when a visitor begins checkout." },
  { name: "order_created", label: "Order Created", expected: ["type", "amount", "currency"], description: "Fired when an order or purchase is completed." },
  { name: "lead_created", label: "Lead Created", expected: ["type"], description: "Fired when a visitor submits lead information." },
  { name: "registration_completed", label: "Registration Completed", expected: ["type"], description: "Fired when a visitor finishes account registration." },
  { name: "appointment_scheduled", label: "Appointment Scheduled", expected: ["type"], description: "Fired when an appointment or demo is booked." },
  { name: "subscription_created", label: "Subscription Created", expected: ["type", "amount", "currency"], description: "Fired when a paid subscription starts." },
  { name: "trial_started", label: "Trial Started", expected: ["type"], description: "Fired when a free or paid trial begins." },
  { name: "app_installed", label: "App Installed", expected: ["type"], description: "Server-side event fired when an app is installed." },
  { name: "app_opened", label: "App Opened", expected: ["type"], description: "Server-side event fired when an app is opened." },
  { name: "custom", label: "Custom Event", expected: ["type", "custom_event_name"], description: "Custom advertiser-defined conversion event." },
];
