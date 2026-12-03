// Supabase Edge Function — CORS Proxy for Official USITC HTSUS REST API
// Deploy with: `supabase functions deploy usitc-proxy --no-verify-jwt`
// Then set VITE_USITC_PROXY_URL=https://<project-ref>.supabase.co/functions/v1/usitc-proxy

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }

  const url = new URL(req.url);
  // Expect paths ending in `/search?keyword=...` or `/releaseList`
  const suffix = url.pathname.replace(/^.*\/usitc-proxy/, "");
  if (suffix !== "/search" && suffix !== "/releaseList") {
    return new Response(JSON.stringify({ error: "Allowed endpoints: /search, /releaseList" }), {
      status: 400,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  const target = `https://hts.usitc.gov/reststop${suffix}${url.search}`;
  try {
    const upstream = await fetch(target, { headers: { Accept: "application/json" } });
    const body = await upstream.text();
    return new Response(body, {
      status: upstream.status,
      headers: {
        ...CORS_HEADERS,
        "Content-Type": upstream.headers.get("content-type") || "application/json",
        "Cache-Control": suffix === "/releaseList" ? "public, max-age=3600" : "public, max-age=600",
      },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: `USITC upstream unreachable: ${err instanceof Error ? err.message : String(err)}` }),
      {
        status: 502,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      },
    );
  }
});
