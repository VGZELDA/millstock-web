import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createHash, randomBytes } from "node:crypto";
import {
  assert,
  HttpError,
  password,
  phoneEmail,
  phoneNumber,
  tokenSessionId,
} from "../lib/validation.js";
import {
  parseImport,
  stockExcel,
  stockReportExcel,
  type Stock,
  type HistoricalStockExcelReport,
} from "../lib/spreadsheets.js";
import { dispatchPhotoJob, type PhotoDeploy } from "../lib/photo-jobs.js";

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });

const options = {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
  },
};

function config() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const anon = process.env.SUPABASE_ANON_KEY;

  assert(
    url && key && anon,
    "Server is not configured. Set the Supabase environment variables in Netlify.",
    503
  );

  return { url, key, anon };
}

function check(
  error: { message: string; code?: string; details?: string } | null
) {
  if (!error) return;

  if (error.code === "P0001") {
    throw new HttpError(Number(error.details) || 422, error.message);
  }

  if (error.code === "23505") {
    throw new HttpError(409, "This product or account already exists.");
  }

  if (
    error.code?.startsWith("22") ||
    error.code === "23514" ||
    error.code === "23502"
  ) {
    throw new HttpError(
      422,
      "Some fields are invalid. Check dimensions, category, date and weight."
    );
  }

  console.error("Supabase operation failed", {
    code: error.code,
    message: error.message,
  });

  throw new HttpError(500, "Database request failed. Please try again.");
}

async function limit(
  db: SupabaseClient,
  key: string,
  count: number,
  seconds: number
) {
  const { data, error } = await db.rpc("ms_rate_limit", {
    p_key: key,
    p_limit: count,
    p_seconds: seconds,
  });

  check(error);
  assert(data, "Too many attempts. Please try again later.", 429);
}

async function body(request: Request) {
  try {
    const text = await request.text();

    assert(
      Buffer.byteLength(text) <= 1024 * 1024,
      "Request is too large",
      413
    );

    const data = text ? JSON.parse(text) : {};

    assert(
      data && typeof data === "object" && !Array.isArray(data),
      "Expected a JSON object",
      400
    );

    return data as Record<string, any>;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, "Invalid JSON request.");
  }
}

function validISODate(value: string | null): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const parsed = new Date(`${value}T00:00:00Z`);

  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

function nextISODate(value: string): string {
  const parsed = new Date(`${value}T00:00:00Z`);
  parsed.setUTCDate(parsed.getUTCDate() + 1);
  return parsed.toISOString().slice(0, 10);
}

function displayDate(value: string): string {
  const [year, month, day] = value.split("-");
  return `${day}-${month}-${year}`;
}

export default async function handler(
  request: Request,
  context?: PhotoDeploy
) {
  try {
    const url = new URL(request.url);

    const path =
      url.pathname.replace(
        /^\/(?:api|\.netlify\/functions\/api)(?=\/|$)/,
        ""
      ) || "/";

    assert(
      ["GET", "POST", "PUT", "DELETE"].includes(request.method),
      "Method not allowed",
      405
    );

    if (path === "/health" && request.method === "GET") {
      return json({ status: "ok", backend: "supabase" });
    }

    const env = config();
    const db = createClient(env.url, env.key, options);

    const authClient = () =>
      createClient(env.url, env.anon, options);

    const timezone = process.env.APP_TIMEZONE || "Asia/Kolkata";

    const ip =
      request.headers.get("x-nf-client-connection-ip") || "local";

    const ipKey = createHash("sha256").update(ip).digest("hex");

    if (path === "/auth/signup" && request.method === "POST") {
      await limit(db, `signup:${ipKey}`, 10, 3600);

      const input = await body(request);
      const phone = phoneNumber(input.phone);
      const pw = password(input.password);

      const name = String(input.name ?? "").trim();

      assert(
        name.length > 0 && name.length <= 60,
        "Enter your name (max 60 characters)."
      );

      const {
        data: existing,
        error: findError,
      } = await db
        .from("profiles")
        .select("user_id,status")
        .eq("phone", phone)
        .maybeSingle();

      check(findError);

      if (existing) {
        assert(
          ["rejected", "removed"].includes(existing.status),
          "This number already has an account. Ask the owner for approval or a password reset.",
          409
        );

        await limit(db, `rerequest:${phone}`, 5, 900);

        const auth = authClient();

        const {
          data: verified,
          error: verifyError,
        } = await auth.auth.signInWithPassword({
          email: phoneEmail(phone),
          password: pw,
        });

        assert(
          !verifyError && verified.user?.id === existing.user_id,
          "Use this account's existing password to request access again, or contact the project administrator.",
          403
        );

        const { error: updateError } = await db
          .from("profiles")
          .update({
            name,
            status: "pending",
            perms: [],
          })
          .eq("user_id", existing.user_id);

        check(updateError);

        const { error: revokeError } = await db
          .from("app_sessions")
          .delete()
          .eq("user_id", existing.user_id);

        check(revokeError);

        await auth.auth.signOut();

        return json({ status: "pending" });
      }

      const {
        data,
        error,
      } = await db.auth.admin.createUser({
        email: phoneEmail(phone),
        password: pw,
        email_confirm: true,
      });

      if (error) {
        throw new HttpError(
          error.status === 422 ? 409 : 400,
          "Could not create this account. Contact the owner if the number is already registered."
        );
      }

      const { error: insertError } = await db
        .from("profiles")
        .insert({
          user_id: data.user.id,
          email: phoneEmail(phone),
          phone,
          name,
          role: "staff",
          status: "pending",
          auth: "phone",
        });

      if (insertError) {
        await db.auth.admin.deleteUser(data.user.id);
        check(insertError);
      }

      return json({ status: "pending" });
    }

    if (path === "/auth/login" && request.method === "POST") {
      const input = await body(request);

      const email = input.email
        ? String(input.email).trim().toLowerCase()
        : phoneEmail(phoneNumber(input.phone));

      assert(
        email.length <= 254 &&
          typeof input.password === "string" &&
          input.password.length <= 128,
        "Enter your login and password."
      );

      const loginKey = createHash("sha256")
        .update(email)
        .digest("hex");

      await limit(db, `login-ip:${ipKey}`, 100, 900);
      await limit(db, `login:${loginKey}`, 5, 900);

      const auth = authClient();

      const {
        data,
        error,
      } = await auth.auth.signInWithPassword({
        email,
        password: input.password,
      });

      assert(
        !error && data.user && data.session,
        "Incorrect login or password.",
        401
      );

      const {
        data: profile,
        error: profileError,
      } = await db
        .from("profiles")
        .select("*")
        .eq("user_id", data.user.id)
        .maybeSingle();

      check(profileError);

      assert(
        profile,
        "This account has not been set up. Contact the owner.",
        403
      );

      if (profile.status !== "approved") {
        await auth.auth.signOut();

        throw new HttpError(
          403,
          profile.status === "pending"
            ? "Waiting for the owner's approval."
            : "Access has been removed or rejected. Contact the owner."
        );
      }

      const { error: sessionError } = await db
        .from("app_sessions")
        .insert({
          session_id: tokenSessionId(data.session.access_token),
          user_id: profile.user_id,
        });

      check(sessionError);

      const { error: clearError } = await db
        .from("rate_limits")
        .delete()
        .eq("key", `login:${loginKey}`);

      check(clearError);

      return json({ session: data.session });
    }

    const token = request.headers
      .get("authorization")
      ?.match(/^Bearer (.+)$/)?.[1];

    assert(token, "Not authenticated", 401);

    const {
      data: identity,
      error: authError,
    } = await db.auth.getUser(token);

    assert(
      !authError && identity.user,
      "Session expired. Sign in again.",
      401
    );

    const sessionId = tokenSessionId(token);

    const rpc = async (
      method: string,
      route: string,
      input: unknown = {}
    ) => {
      const {
        data,
        error,
      } = await db.rpc("millstock_api", {
        p_user_id: identity.user.id,
        p_session_id: sessionId,
        p_method: method,
        p_path: route,
        p_body: input,
        p_query: Object.fromEntries(url.searchParams),
        p_timezone: timezone,
      });

      check(error);
      return data;
    };

    const user = await rpc("GET", "/auth/me");

    const photoRpc = async (
      action: string,
      input: unknown
    ) => {
      const {
        data,
        error,
      } = await db.rpc("millstock_photo_job", {
        p_user_id: identity.user.id,
        p_session_id: sessionId,
        p_action: action,
        p_body: input,
      });

      if (error?.code === "PGRST202") {
        throw new HttpError(
          503,
          "Photo scan setup is incomplete. Apply database update 006, then retry."
        );
      }

      check(error);
      return data;
    };

    if (
      /^\/entries\/extract\/[0-9a-f-]{36}$/i.test(path) &&
      request.method === "GET"
    ) {
      return json(
        await photoRpc("status", {
          job_id: path.split("/")[3],
        })
      );
    }

    if (path === "/auth/logout" && request.method === "POST") {
      const { error } = await db
        .from("app_sessions")
        .delete()
        .eq("session_id", sessionId)
        .eq("user_id", identity.user.id);

      check(error);

      await db.auth.admin.signOut(token, "local");

      return json({ ok: true });
    }

    if (
      path === "/auth/change-password" &&
      request.method === "POST"
    ) {
      const input = await body(request);
      const pw = password(input.new_password);
      const auth = authClient();

      await limit(db, `password:${identity.user.id}`, 5, 900);

      const {
        data: verified,
        error,
      } = await auth.auth.signInWithPassword({
        email: identity.user.email!,
        password: String(input.current_password ?? ""),
      });

      assert(
        !error && verified.user?.id === identity.user.id,
        "Current password is incorrect.",
        400
      );

      const { error: updateError } = await db.auth.admin.updateUserById(
        identity.user.id,
        { password: pw }
      );

      check(updateError);

      const { error: flagError } = await db
        .from("profiles")
        .update({ must_change_password: false })
        .eq("user_id", identity.user.id);

      check(flagError);

      const { error: revokeError } = await db
        .from("app_sessions")
        .delete()
        .eq("user_id", identity.user.id)
        .neq("session_id", sessionId);

      check(revokeError);

      await auth.auth.signOut();

      return json({ ok: true });
    }

    if (
      /^\/admin\/users\/[^/]+\/reset-password$/.test(path) &&
      request.method === "POST"
    ) {
      assert(user.role === "admin", "Only the owner can do this", 403);
      assert(
        !user.must_change_password,
        "Change your password first.",
        403
      );

      const id = path.split("/")[3];

      const {
        data: staff,
        error,
      } = await db
        .from("profiles")
        .select("user_id,email")
        .eq("user_id", id)
        .eq("role", "staff")
        .maybeSingle();

      check(error);
      assert(staff, "Person not found", 404);

      const temporary = randomBytes(12).toString("base64url");

      const { error: updateError } = await db.auth.admin.updateUserById(
        id,
        { password: temporary }
      );

      check(updateError);

      const { error: flagError } = await db
        .from("profiles")
        .update({ must_change_password: true })
        .eq("user_id", id);

      check(flagError);

      const { error: revokeError } = await db
        .from("app_sessions")
        .delete()
        .eq("user_id", id);

      check(revokeError);

      const loginKey = createHash("sha256")
        .update(staff.email)
        .digest("hex");

      const { error: clearError } = await db
        .from("rate_limits")
        .delete()
        .in("key", [`login:${loginKey}`, `password:${id}`]);

      check(clearError);

      return json({ temp_password: temporary });
    }

    // ============================================================
    // Stock Excel export: opening stock statement
    //
    // The date entered by the user is the OPENING date.
    // The stock quantity is the closing balance of the previous day.
    //
    // Special baseline:
    // Opening date 27-10-2026 means baseline stock as at 26-10-2026.
    // Migration 018 stores this baseline as opening transactions dated
    // 27-10-2026. Therefore use opening_mt, not closing_mt, for this case.
    // ============================================================

    if (
      path === "/stock/export.xlsx" &&
      request.method === "GET"
    ) {
      const date = url.searchParams.get("date");
      const openingDate = url.searchParams.get("opening_date");

      assert(
        validISODate(date),
        "Select a valid stock closing date."
      );

      assert(
        validISODate(openingDate),
        "Select a valid opening stock date."
      );

      assert(
        openingDate >= "2026-10-27",
        "Opening stock reporting starts from 27-10-2026."
      );

      assert(
        nextISODate(date) === openingDate,
        "The opening date must be one day after the stock closing date."
      );

      const isBaseline = openingDate === "2026-10-27";

      // The RPC does not permit p_date_from before 27-10-2026.
      // For the baseline, request the first reporting day and read
      // opening_mt, which contains the fixed-date opening imports only.
      //
      // For later dates, read closing_mt as at the selected date.

      const { data, error } = await db.rpc("ms_stock_report", {
        p_user_id: identity.user.id,
        p_session_id: sessionId,
        p_date_from: "2026-10-27",
        p_date_to: isBaseline ? "2026-10-27" : date,
      });

      if (error?.code === "PGRST202") {
        throw new HttpError(
          503,
          "Historical stock report setup is incomplete. Apply migration 018."
        );
      }

      check(error);

      assert(
        data && Array.isArray(data.rows),
        "Historical stock calculation returned invalid data.",
        500
      );

      const items: Stock[] = data.rows
  .map((r: any) => ({
    item_id: r.item_id,
    width: Number(r.width),
    thickness: Number(r.thickness),
    length: r.length == null ? null : Number(r.length),
    grade: r.grade,
    category: r.category,
    weight_mt: Number(
      isBaseline ? r.opening_mt || 0 : r.closing_mt || 0
    ),
  }))
  .filter((item) => Math.abs(item.weight_mt) > 0.0005);

// Optional grade filter supplied by the Excel export screen.
// No grades supplied means all grades.
const selectedGrades = (url.searchParams.get("grades") || "")
  .split("|")
  .map((value) => value.trim().toUpperCase())
  .filter(Boolean);

const filteredItems = selectedGrades.length
  ? items.filter((item) =>
      selectedGrades.includes(String(item.grade ?? "").trim().toUpperCase())
    )
  : items;

      const closingDisplayDate = displayDate(date);
      const openingDisplayDate = displayDate(openingDate);

      const buffer = await stockExcel(
  filteredItems,
  timezone,
  closingDisplayDate,
  openingDisplayDate
);

      return new Response(new Uint8Array(buffer), {
        headers: {
          "Content-Type":
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition":
            `attachment; filename="Stock_Statement_${openingDisplayDate}.xlsx"`,
          "Cache-Control": "no-store",
        },
      });
    }

    // Historical stock report in JSON format.
    if (path === "/stock/report" && request.method === "GET") {
      const dateFrom = url.searchParams.get("date_from");
      const dateTo = url.searchParams.get("date_to");

      assert(dateFrom, "Select a starting date.");
      assert(dateTo, "Select an ending date.");

      const {
        data,
        error,
      } = await db.rpc("ms_stock_report", {
        p_user_id: identity.user.id,
        p_session_id: sessionId,
        p_date_from: dateFrom,
        p_date_to: dateTo,
      });

      if (error?.code === "PGRST202") {
        throw new HttpError(
          503,
          "Historical stock report setup is incomplete. Apply database migration 017."
        );
      }

      check(error);

      return json(data);
    }

    // Historical stock report in Excel format.
    if (
      path === "/stock/report.xlsx" &&
      request.method === "GET"
    ) {
      const dateFrom = url.searchParams.get("date_from");
      const dateTo = url.searchParams.get("date_to");

      assert(dateFrom, "Select a starting date.");
      assert(dateTo, "Select an ending date.");

      const {
        data,
        error,
      } = await db.rpc("ms_stock_report", {
        p_user_id: identity.user.id,
        p_session_id: sessionId,
        p_date_from: dateFrom,
        p_date_to: dateTo,
      });

      if (error?.code === "PGRST202") {
        throw new HttpError(
          503,
          "Historical stock report setup is incomplete. Apply database migration 017."
        );
      }

      check(error);

      assert(
        data && Array.isArray(data.rows),
        "Historical stock report returned invalid data.",
        500
      );

      const report = data as HistoricalStockExcelReport;
      const category = url.searchParams.get("category");
      const grade = (url.searchParams.get("grade") || "").trim().toLowerCase();
      const sizeQuery = (url.searchParams.get("q") || "").trim().toLowerCase();

      // Apply the same History row filters to the spreadsheet export.
      if (category || grade || sizeQuery) {
        report.rows = report.rows.filter((row) => {
          if (category && row.category !== category) return false;
          if (grade && String(row.grade || "").trim().toLowerCase() !== grade) return false;
          if (sizeQuery && !String(row.size_label || "").toLowerCase().includes(sizeQuery)) return false;
          return true;
        });
      }

      const buffer = await stockReportExcel(report);

      return new Response(new Uint8Array(buffer), {
        headers: {
          "Content-Type":
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition":
            'attachment; filename="MILLSTOCK_Historical_Report.xlsx"',
          "Cache-Control": "no-store",
        },
      });
    }
    // Read one transfer with its source and destination stock items.
    const transferDetailsMatch = path.match(
      /^\/transactions\/([^/]+)\/transfer-details$/
    );

    if (transferDetailsMatch && request.method === "GET") {
      const txnId = decodeURIComponent(transferDetailsMatch[1]);

      const { data, error } = await db.rpc(
        "millstock_transfer_get",
        {
          p_user_id: identity.user.id,
          p_session_id: sessionId,
          p_txn_id: txnId,
        }
      );

      if (error?.code === "PGRST202") {
        throw new HttpError(
          503,
          "Transfer editing setup is incomplete. Apply migration 023."
        );
      }

      check(error);
      return json(data);
    }

    // Correct one transfer entry and its stock balances atomically.
    const transferEditMatch = path.match(
      /^\/transactions\/([^/]+)\/transfer-edit$/
    );

    if (transferEditMatch && request.method === "POST") {
      const input = await body(request);
      const txnId = decodeURIComponent(transferEditMatch[1]);

      const { data, error } = await db.rpc(
        "millstock_transfer_edit",
        {
          p_user_id: identity.user.id,
          p_session_id: sessionId,
          p_txn_id: txnId,
          p_body: input,
          p_timezone: timezone,
        }
      );

      if (error?.code === "PGRST202") {
        throw new HttpError(
          503,
          "Transfer editing setup is incomplete. Apply migration 023."
        );
      }

      check(error);
      return json(data);
    }
    
    if (
      path === "/transactions/bulk-edit" &&
      request.method === "POST"
    ) {
      const input = await body(request);

      const {
        data,
        error,
      } = await db.rpc("millstock_bulk_edit", {
        p_user_id: identity.user.id,
        p_session_id: sessionId,
        p_body: input,
        p_timezone: timezone,
      });

      if (error?.code === "PGRST202") {
        throw new HttpError(
          503,
          "Bulk entry edit setup is incomplete. Apply database update 005, then retry."
        );
      }

      check(error);
      return json(data);
    }

    if (
      path === "/stock/merge" &&
      request.method === "POST"
    ) {
      const input = await body(request);

      const {
        data,
        error,
      } = await db.rpc("millstock_merge", {
        p_user_id: identity.user.id,
        p_session_id: sessionId,
        p_body: input,
        p_timezone: timezone,
      });

      if (error?.code === "PGRST202") {
        throw new HttpError(
          503,
          "Stock merge setup is incomplete. Apply database update 004, then retry."
        );
      }

      check(error);
      return json(data);
    }

    if (
      (path === "/stock/import" || path === "/entries/extract") &&
      request.method === "POST"
    ) {
      assert(
        !user.must_change_password,
        "Change your password first.",
        403
      );

      assert(
        user.role === "admin" ||
          user.perms.includes("opening_import"),
        "You do not have permission to import.",
        403
      );

      const declared = Number(
        request.headers.get("content-length") || 0
      );

      assert(
        declared <= 4 * 1024 * 1024,
        "Upload a file smaller than 4 MB.",
        413
      );

      const form = await request.formData();
      const file = form.get("file");

      assert(
        file instanceof File && file.size > 0,
        "Select a file.",
        400
      );

      assert(
        file.size <= 4 * 1024 * 1024,
        "Upload a file smaller than 4 MB.",
        413
      );

      if (path === "/stock/import") {
        return json(
          await rpc("POST", "/stock/import-rows", {
            rows: await parseImport(file),
          })
        );
      }

      assert(
        process.env.GEMINI_API_KEY,
        "Photo scanning is optional and has not been configured. Enter rows manually or import Excel/CSV.",
        503
      );

      const bytes = Buffer.from(await file.arrayBuffer());

      const mime =
        bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
          ? "image/jpeg"
          : bytes.subarray(0, 8).equals(
              Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
            )
            ? "image/png"
            : bytes.subarray(0, 4).toString() === "RIFF" &&
                bytes.subarray(8, 12).toString() === "WEBP"
              ? "image/webp"
              : null;

      assert(mime, "Upload a JPEG, PNG or WEBP photo.", 400);

      const job = await photoRpc("create", {
        mime,
        image_base64: bytes.toString("base64"),
      });

      try {
        await dispatchPhotoJob(
          job.job_id,
          job.worker_token,
          context
        );
      } catch (error) {
        const { error: finishError } = await db.rpc(
          "ms_photo_finish",
          {
            p_job_id: job.job_id,
            p_token: job.worker_token,
            p_result: null,
            p_error:
              "Could not start the photo worker. Try scanning again.",
          }
        );

        if (finishError) {
          console.error("Photo dispatch cleanup failed", {
            code: finishError.code,
          });
        }

        throw error;
      }

      return json(
        {
          job_id: job.job_id,
          status: "queued",
        },
        202
      );
    }

    const result = await rpc(
      request.method,
      path,
      request.method === "GET" ? {} : await body(request)
    );

    return json(
      result,
      result?.duplicate_review_required === true ? 409 : 200
    );
  } catch (error) {
    if (error instanceof HttpError) {
      return json({ detail: error.message }, error.status);
    }

    console.error(
      "API request failed",
      error instanceof Error ? error.message : "Unknown error"
    );

    return json(
      { detail: "Request failed. Please try again or contact the owner." },
      500
    );
  }
}
