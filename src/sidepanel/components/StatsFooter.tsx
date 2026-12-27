import type { GatewayInfo, MatcherPerf } from "../../core/types";

interface Props {
  perf: MatcherPerf;
  gateway?: GatewayInfo;
}

/** Thin throughput line under the request list, fed by the observation plane. */
export function StatsFooter({ perf, gateway }: Props) {
  if (perf.observed === 0 && !gateway) return null;
  return (
    <footer className="stats-footer" aria-label="Capture throughput">
      {perf.observed > 0 && (
        <>
          {perf.observed.toLocaleString()} observed · {perf.matched.toLocaleString()}{" "}
          matched
          {perf.avgMs > 0 && <> · {perf.avgMs} ms avg classify time</>}
        </>
      )}
      {gateway && (
        <span
          className="stats-gateway"
          title={`Google Tag Gateway detected on ${gateway.host}${gateway.pathPrefix}`}
        >
          {perf.observed > 0 ? " · " : ""}GTG ({gateway.pathPrefix})
        </span>
      )}
    </footer>
  );
}
