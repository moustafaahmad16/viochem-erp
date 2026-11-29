// Loaded into the preview server (NODE_OPTIONS=--import): the made-up online inbox for sales reps
// answers from here, as an empty inbox, so the settings show it working without anything online.
const INBOX = "https://viochem-inbox.demo.workers.dev";
const real = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (!url.startsWith(INBOX)) return real(input, init);
  const body = url.endsWith("/api/requests") && (init?.method ?? "GET") === "GET" ? { requests: [] } : { ok: true };
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
};
