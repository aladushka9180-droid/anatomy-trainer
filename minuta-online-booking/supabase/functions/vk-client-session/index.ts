import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, apikey, content-type",
  "access-control-allow-methods": "POST, OPTIONS",
};

const VK_CLIENT_ID = "54976599";
const VK_REDIRECT_URI = "https://aladushka9180-droid.github.io/anatomy-trainer/minuta-online-booking/my-bookings.html";
const VK_TOKEN_URL = "https://id.vk.ru/oauth2/auth";
const VK_USER_INFO_URL = "https://id.vk.ru/oauth2/user_info";
const CODE_VERIFIER_PATTERN = /^[A-Za-z0-9_-]{43,128}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VK_USER_ID_PATTERN = /^[0-9]{1,20}$/;

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { ...corsHeaders, "cache-control": "no-store" } });
}

function cleanString(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

async function exchangeCode(code: string, deviceId: string, codeVerifier: string): Promise<string | null> {
  try {
    const response = await fetch(VK_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: VK_CLIENT_ID,
        code,
        code_verifier: codeVerifier,
        device_id: deviceId,
        redirect_uri: VK_REDIRECT_URI,
      }),
    });
    const payload = await response.json().catch(() => null) as Record<string, unknown> | null;
    if (!response.ok || !payload || typeof payload.access_token !== "string" || !payload.access_token) return null;
    return payload.access_token;
  } catch {
    return null;
  }
}

async function fetchVkUserId(accessToken: string): Promise<string | null> {
  try {
    const response = await fetch(VK_USER_INFO_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ access_token: accessToken, client_id: VK_CLIENT_ID }),
    });
    const payload = await response.json().catch(() => null) as { user?: { user_id?: unknown } } | null;
    const raw = payload?.user?.user_id;
    const userId = typeof raw === "number" ? String(raw) : typeof raw === "string" ? raw : "";
    if (!response.ok || !VK_USER_ID_PATTERN.test(userId)) return null;
    return userId;
  } catch {
    return null;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error_code: "method_not_allowed" }, 405);
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error_code: "invalid_request" }, 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return json({ error_code: "invalid_request" }, 400);
  const code = cleanString(body.code, 512);
  const deviceId = cleanString(body.device_id, 256);
  const codeVerifier = cleanString(body.code_verifier, 128);
  const manageToken = body.manage_token == null || body.manage_token === "" ? null : cleanString(body.manage_token, 64);
  const deviceName = body.device_name == null ? null : cleanString(body.device_name, 120) || null;
  if (!code || !deviceId || !CODE_VERIFIER_PATTERN.test(codeVerifier)) return json({ error_code: "invalid_request" }, 400);
  if (manageToken !== null && !UUID_PATTERN.test(manageToken)) return json({ error_code: "invalid_request" }, 400);

  const accessToken = await exchangeCode(code, deviceId, codeVerifier);
  if (!accessToken) return json({ error_code: "vk_auth_failed" }, 401);
  const vkUserId = await fetchVkUserId(accessToken);
  if (!vkUserId) return json({ error_code: "vk_auth_failed" }, 401);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!supabaseUrl || !serviceRoleKey) return json({ error_code: "server_error" }, 500);
  const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  try {
    const { data, error } = await admin.rpc("bootstrap_client_vk_session", {
      p_vk_user_id: vkUserId,
      p_manage_token: manageToken,
      p_device_name: deviceName,
    });
    if (error) return json({ error_code: "server_error" }, 500);
    const result = Array.isArray(data) ? data[0] : data;
    if (!result) return json({ error_code: "server_error" }, 500);
    return json({
      session_token: result.session_token ?? null,
      session_expires_at: result.session_expires_at ?? null,
      error_code: result.error_code ?? null,
    });
  } catch {
    return json({ error_code: "server_error" }, 500);
  }
});
