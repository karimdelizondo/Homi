// Read-only configuration/schema probe. Never prints configuration, tokens or user data.
const url = process.env.SUPABASE_URL?.trim();
const key = process.env.SUPABASE_PUBLISHABLE_KEY?.trim();
if (!url || !key || !/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(url)) {
  console.log("Supabase configuration is missing or URL format is unsupported.");
  process.exitCode = 1;
} else {
  try {
    const auth = await fetch(`${url.replace(/\/$/, "")}/auth/v1/settings`, {
      headers: { apikey: key }, signal: AbortSignal.timeout(15000),
    });
    const authData = await auth.json();
    console.log(`Supabase Auth settings: HTTP ${auth.status}`);
    if (auth.ok) console.log(`Email login enabled: ${authData.external?.email === true}; email confirmation required: ${authData.mailer_autoconfirm === false}`);
    for (const table of ["profiles", "households", "household_members", "inventory_items", "inventory_events"]) {
      const result = await fetch(`${url.replace(/\/$/, "")}/rest/v1/${table}?select=*&limit=0`, {
        headers: { apikey: key }, signal: AbortSignal.timeout(15000),
      });
      const data = await result.json();
      console.log(`${table}: HTTP ${result.status}; ${result.ok ? "table exposed (privileged structure/RLS not inspected)" : `code ${String(data.code ?? "unknown").slice(0, 20)}`}`);
    }
  } catch {
    console.log("Supabase connection failed or timed out. No credentials were printed.");
    process.exitCode = 1;
  }
}
