import type {
  GatewayInfo,
  MatcherPerf,
  ServerSideInfo,
} from "../../core/types";
import {
  formatServerSideEndpoint,
  formatServerSideTitle,
} from "../lib/signals";

interface Props {
  perf: MatcherPerf;
  gateway?: GatewayInfo;
  serverSide?: ServerSideInfo;
}

/** Thin throughput line under the request list, fed by the observation plane. */
export function StatsFooter({ perf, gateway, serverSide }: Props) {
  if (perf.observed === 0 && !gateway && !serverSide) return null;
  return (
    <footer className="stats-footer" aria-label="Capture throughput">
      {perf.observed > 0 && (
        <>
          {perf.observed.toLocaleString()} observed · {perf.matched.toLocaleString()}{" "}
          matched
          {perf.avgMs > 0 && <> · {perf.avgMs} ms avg classify time</>}
        </>
      )}
      {serverSide && (
        <span
          className="stats-server"
          title={`${formatServerSideTitle(serverSide)} (${formatServerSideEndpoint(serverSide)})`}
        >
          {perf.observed > 0 ? " · " : ""}
          {serverSide.badge} ({serverSide.host})
        </span>
      )}
      {gateway && (
        <span
          className="stats-gateway"
          title={`Google Tag Gateway detected on ${gateway.host}${gateway.pathPrefix}`}
        >
          {perf.observed > 0 || serverSide ? " · " : ""}GTG ({gateway.pathPrefix})
        </span>
      )}
    </footer>
  );
}
