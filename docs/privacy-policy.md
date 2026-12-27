# Privacy Policy

*Last updated: 2026-10-24*

## What Network Decoder does

Network Decoder helps you inspect analytics and advertising requests made by
websites in your browser. To find supported tracking requests, it runs a small
content script on HTTP and HTTPS pages. The script checks request and resource
URLs locally and reports matching traffic to the extension. It does not read
page text, cookies, or network response contents. URL checks continue while
capture is paused, but paused requests are not added to the capture session.

## Information handled

When capture is enabled, Network Decoder handles matching request URLs, HTTP
methods, timestamps, query parameters, and request bodies when the browser
provides them. Some requests can contain identifiers or other information
included by the website in its tracking calls. The extension decodes this
information and displays it in the side panel. It does not use it for
advertising or any purpose unrelated to request inspection.

Capture is on by default. In the default capture-only mode, the current tab's
view clears on navigation and tab changes. If you enable recording for this
tab or all tabs, requests are retained up to the configured request count and
storage safety limits. Captured requests and settings are held in Chrome's
`storage.session`, in memory for the current browser session; Chrome clears
that data when the browser restarts or the extension is reloaded, disabled,
updated, or uninstalled. You can also clear the capture from the side panel at
any time.

## Local processing and Limited Use

Network Decoder processes captured request data locally to provide its
request-inspection and decoding features. It does not send captured request
data to the developer or other third parties, and it does not sell the data,
use it for advertising, or allow people to read it. The website still sends
its own network requests to their original destinations; Network Decoder does
not block or reroute them. If you use Export, the extension creates a file on
your device at your request.

## Services and contact

The extension has no backend, accounts, telemetry, or analytics of its own.
For support, open an issue in the
[project's GitHub repository](https://github.com/spelucin/network-debugger-marketing/issues).
