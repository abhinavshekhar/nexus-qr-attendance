import { Hono } from "hono";
import { handle } from "hono/cloudflare-pages";
import { signJwt, verifyJwt, verifyGoogleIdToken } from "../_lib/auth.js";
import { normalizeEmail, normalizeRegNumber, sanitizeCell, toCsvString } from "../_lib/csv.js";
import { sendWebPush, notifyParticipantPush } from "../_lib/webpush.js";

const app = new Hono().basePath("/api");

// Utility: Parse boolean env flag
const isTrue = (val) => String(val ?? "").toLowerCase() === "true";

// Utility: Check bootstrap admin emails from Cloudflare env
function isBootstrapAdmin(email, env) {
  const list = String(env.BOOTSTRAP_ADMIN_EMAILS || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return list.includes(email.toLowerCase());
}

// ---------------------------------------------------------------------------
// Middleware: JWT Auth & Role Guards
// ---------------------------------------------------------------------------
async function requireAuth(c, next) {
  const authHeader = c.req.header("Authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const user = await verifyJwt(token, c.env.JWT_SECRET);
  if (!user) {
    return c.json({ error: "Unauthorized. Please sign in again." }, 401);
  }
  c.set("user", user);
  await next();
}

function requireRoles(...allowedRoles) {
  return async (c, next) => {
    const user = c.get("user");
    if (!user || !allowedRoles.includes(user.role)) {
      return c.json({ error: "Forbidden: insufficient role permissions." }, 403);
    }
    await next();
  };
}

async function requireStudentDashboardEnabled(c, next) {
  if (!isTrue(c.env.ENABLE_STUDENT_DASHBOARD)) {
    return c.json(
      {
        code: "DASHBOARD_DISABLED",
        error: "Dashboard is currently disabled for this event",
      },
      503
    );
  }
  await next();
}

// ---------------------------------------------------------------------------
// 1. PUBLIC CONFIG & AUTHENTICATION
// ---------------------------------------------------------------------------
app.get("/config/public", (c) => {
  return c.json({
    eventName: c.env.EVENT_NAME || "Nexus Club Event",
    enableStudentDashboard: isTrue(c.env.ENABLE_STUDENT_DASHBOARD),
    enableDevLogin: isTrue(c.env.ENABLE_DEV_LOGIN),
    googleClientId: c.env.GOOGLE_CLIENT_ID || "",
    vapidPublicKey: c.env.VAPID_PUBLIC_KEY || "",
    emailRelayConfigured: Boolean(c.env.GAS_EMAIL_WEBHOOK_URL),
  });
});

async function resolveRoleAndIssueSession(c, email, name) {
  const db = c.env.DB;
  const normalizedEmail = normalizeEmail(email);

  // Auto-provision bootstrap admins from env variable
  if (isBootstrapAdmin(normalizedEmail, c.env)) {
    const existing = await db
      .prepare("SELECT id, email, name, role FROM staff_users WHERE email = ?")
      .bind(normalizedEmail)
      .first();

    if (!existing) {
      const id = crypto.randomUUID();
      await db
        .prepare("INSERT INTO staff_users (id, email, name, role) VALUES (?, ?, ?, 'ADMIN')")
        .bind(id, normalizedEmail, name || "Admin")
        .run();
    }
  }

  // 1. Check staff_users (ADMIN / OC)
  const staff = await db
    .prepare("SELECT id, email, name, role FROM staff_users WHERE email = ?")
    .bind(normalizedEmail)
    .first();

  if (staff) {
    const token = await signJwt(
      { sub: staff.id, email: staff.email, name: staff.name, role: staff.role },
      c.env.JWT_SECRET
    );
    return c.json({
      token,
      user: {
        id: staff.id,
        email: staff.email,
        name: staff.name,
        role: staff.role,
      },
      route: staff.role === "ADMIN" ? "/admin" : "/scanner",
      studentDashboardEnabled: isTrue(c.env.ENABLE_STUDENT_DASHBOARD),
    });
  }

  // 2. Check participants (STUDENT)
  const participant = await db
    .prepare("SELECT id, reg_number, name, email, qr_token FROM participants WHERE email = ?")
    .bind(normalizedEmail)
    .first();

  if (participant) {
    const token = await signJwt(
      {
        sub: participant.id,
        email: participant.email,
        name: participant.name,
        regNumber: participant.reg_number,
        role: "STUDENT",
      },
      c.env.JWT_SECRET
    );
    return c.json({
      token,
      user: {
        id: participant.id,
        email: participant.email,
        name: participant.name,
        regNumber: participant.reg_number,
        role: "STUDENT",
      },
      route: "/dashboard",
      studentDashboardEnabled: isTrue(c.env.ENABLE_STUDENT_DASHBOARD),
    });
  }

  return c.json(
    {
      error: `Account (${normalizedEmail}) is not registered as an Admin, Coordinator, or Event Participant.`,
    },
    403
  );
}

app.post("/auth/google", async (c) => {
  try {
    const { credential } = await c.req.json();
    const profile = await verifyGoogleIdToken(credential, c.env.GOOGLE_CLIENT_ID);
    return await resolveRoleAndIssueSession(c, profile.email, profile.name);
  } catch (err) {
    return c.json({ error: err.message || "Google authentication failed" }, 401);
  }
});

// Optional Local Development / Demo Login (strictly gated by ENABLE_DEV_LOGIN=true)
app.post("/auth/dev-login", async (c) => {
  if (!isTrue(c.env.ENABLE_DEV_LOGIN)) {
    return c.json({ error: "Dev login is disabled in production" }, 403);
  }

  const { role, email } = await c.req.json();
  const db = c.env.DB;

  if (email) {
    return await resolveRoleAndIssueSession(c, email, email.split("@")[0]);
  }

  if (role === "ADMIN") {
    const demoEmail = "admin@nexusclub.edu";
    await db
      .prepare("INSERT OR IGNORE INTO staff_users (id, email, name, role) VALUES (?, ?, ?, 'ADMIN')")
      .bind("dev-admin-1", demoEmail, "Nexus Admin (Dev)")
      .run();
    return await resolveRoleAndIssueSession(c, demoEmail, "Nexus Admin (Dev)");
  }

  if (role === "OC") {
    const demoEmail = "oc@nexusclub.edu";
    await db
      .prepare("INSERT OR IGNORE INTO staff_users (id, email, name, role) VALUES (?, ?, ?, 'OC')")
      .bind("dev-oc-1", demoEmail, "Gate Coordinator (Dev)")
      .run();
    return await resolveRoleAndIssueSession(c, demoEmail, "Gate Coordinator (Dev)");
  }

  if (role === "STUDENT") {
    const demoEmail = "student@nexusclub.edu";
    await db
      .prepare(
        `INSERT OR IGNORE INTO participants (id, reg_number, name, email, qr_token, email_status)
         VALUES (?, ?, ?, ?, ?, 'SENT')`
      )
      .bind(
        "dev-student-1",
        "NX2026001",
        "Aarav Sharma (Dev)",
        demoEmail,
        "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d"
      )
      .run();
    return await resolveRoleAndIssueSession(c, demoEmail, "Aarav Sharma (Dev)");
  }

  return c.json({ error: "Specify role (ADMIN, OC, STUDENT) or email" }, 400);
});

app.get("/auth/me", requireAuth, (c) => {
  return c.json({
    user: c.get("user"),
    studentDashboardEnabled: isTrue(c.env.ENABLE_STUDENT_DASHBOARD),
  });
});

// ---------------------------------------------------------------------------
// 2. OC & ADMIN ATTENDANCE SCANNING ENGINE
// ---------------------------------------------------------------------------
app.get("/oc/active-round", requireAuth, requireRoles("ADMIN", "OC"), async (c) => {
  const activeRound = await c.env.DB.prepare(
    "SELECT id, name, sort_order, is_active FROM rounds WHERE is_active = 1 LIMIT 1"
  ).first();

  const stats = activeRound
    ? await c.env.DB.prepare("SELECT COUNT(*) as count FROM attendance_logs WHERE round_id = ?")
        .bind(activeRound.id)
        .first()
    : { count: 0 };

  return c.json({ activeRound: activeRound || null, checkedInCount: stats?.count || 0 });
});

async function performCheckIn(c, participant, method) {
  const db = c.env.DB;
  const user = c.get("user");

  const activeRound = await db
    .prepare("SELECT id, name FROM rounds WHERE is_active = 1 LIMIT 1")
    .first();

  if (!activeRound) {
    return c.json(
      { error: "No attendance round is currently active. Ask an Admin to activate a round." },
      409
    );
  }

  const logId = crypto.randomUUID();
  const nowIso = new Date().toISOString();

  try {
    await db
      .prepare(
        `INSERT INTO attendance_logs (id, participant_id, round_id, scanned_by, scanned_by_email, check_in_method, checked_in_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(logId, participant.id, activeRound.id, user.sub, user.email, method, nowIso)
      .run();

    // Non-blocking Web Push receipt notification to student
    const pushPromise = notifyParticipantPush(db, c.env, participant.id, {
      title: `Checked In: ${activeRound.name}`,
      body: `Welcome ${participant.name} (${participant.reg_number})! Your attendance has been verified.`,
      url: "/",
    });
    if (c.executionCtx?.waitUntil) {
      c.executionCtx.waitUntil(pushPromise);
    }

    return c.json(
      {
        status: "VERIFIED",
        duplicate: false,
        checkedInAt: nowIso,
        round: activeRound,
        participant: {
          id: participant.id,
          name: participant.name,
          regNumber: participant.reg_number,
          email: participant.email,
        },
      },
      201
    );
  } catch (err) {
    const msg = String(err?.message || "");
    if (msg.includes("UNIQUE") || msg.includes("constraint")) {
      const existing = await db
        .prepare(
          "SELECT checked_in_at, check_in_method FROM attendance_logs WHERE participant_id = ? AND round_id = ?"
        )
        .bind(participant.id, activeRound.id)
        .first();

      return c.json(
        {
          status: "DUPLICATE",
          duplicate: true,
          error: `Already checked in for ${activeRound.name}`,
          checkedInAt: existing?.checked_in_at || null,
          checkInMethod: existing?.check_in_method || null,
          round: activeRound,
          participant: {
            id: participant.id,
            name: participant.name,
            regNumber: participant.reg_number,
            email: participant.email,
          },
        },
        409
      );
    }
    throw err;
  }
}

app.post("/oc/checkin/scan", requireAuth, requireRoles("ADMIN", "OC"), async (c) => {
  const { qrToken } = await c.req.json();
  const cleanToken = String(qrToken || "").trim();
  if (!cleanToken) {
    return c.json({ error: "Empty QR code payload" }, 400);
  }

  const participant = await c.env.DB.prepare(
    "SELECT id, name, reg_number, email FROM participants WHERE qr_token = ?"
  )
    .bind(cleanToken)
    .first();

  if (!participant) {
    return c.json({ status: "INVALID", error: "Invalid QR Pass — participant not found." }, 404);
  }

  return await performCheckIn(c, participant, "QR_SCAN");
});

app.get("/oc/participants/search", requireAuth, requireRoles("ADMIN", "OC"), async (c) => {
  const q = String(c.req.query("q") || "").trim();
  if (q.length < 2) {
    return c.json({ participants: [] });
  }
  const like = `%${q}%`;
  const activeRound = await c.env.DB.prepare(
    "SELECT id FROM rounds WHERE is_active = 1 LIMIT 1"
  ).first();

  const { results } = await c.env.DB.prepare(
    `SELECT p.id, p.name, p.reg_number, p.email, p.is_walk_in,
            al.checked_in_at AS active_round_checked_in_at
     FROM participants p
     LEFT JOIN attendance_logs al
       ON al.participant_id = p.id AND al.round_id = ?
     WHERE UPPER(p.reg_number) LIKE UPPER(?) OR LOWER(p.email) LIKE LOWER(?) OR LOWER(p.name) LIKE LOWER(?)
     ORDER BY p.reg_number ASC
     LIMIT 25`
  )
    .bind(activeRound?.id || "__none__", like, like, like)
    .all();

  return c.json({ participants: results || [] });
});

app.post("/oc/checkin/manual", requireAuth, requireRoles("ADMIN", "OC"), async (c) => {
  const { participantId } = await c.req.json();
  if (!participantId) return c.json({ error: "participantId is required" }, 400);

  const participant = await c.env.DB.prepare(
    "SELECT id, name, reg_number, email FROM participants WHERE id = ?"
  )
    .bind(participantId)
    .first();

  if (!participant) return c.json({ error: "Participant not found" }, 404);
  return await performCheckIn(c, participant, "MANUAL_SEARCH");
});

app.post("/oc/spot-register", requireAuth, requireRoles("ADMIN", "OC"), async (c) => {
  const body = await c.req.json();
  const name = sanitizeCell(body.name);
  const regNumber = normalizeRegNumber(body.regNumber);
  const email = normalizeEmail(body.email);

  if (!name || !regNumber || !email) {
    return c.json({ error: "Name, Registration Number, and Email are required." }, 400);
  }

  const db = c.env.DB;
  const existing = await db
    .prepare("SELECT id, name, reg_number, email FROM participants WHERE reg_number = ? OR email = ?")
    .bind(regNumber, email)
    .first();

  let participant = existing;
  if (!participant) {
    const id = crypto.randomUUID();
    const qrToken = crypto.randomUUID();
    await db
      .prepare(
        `INSERT INTO participants (id, reg_number, name, email, qr_token, email_status, is_walk_in)
         VALUES (?, ?, ?, ?, ?, 'PENDING', 1)`
      )
      .bind(id, regNumber, name, email, qrToken)
      .run();
    participant = { id, name, reg_number: regNumber, email };
  }

  return await performCheckIn(c, participant, "SPOT_REG");
});

// ---------------------------------------------------------------------------
// 3. STUDENT PORTAL (Gated by ENABLE_STUDENT_DASHBOARD)
// ---------------------------------------------------------------------------
app.get(
  "/student/me",
  requireAuth,
  requireRoles("STUDENT"),
  requireStudentDashboardEnabled,
  async (c) => {
    const user = c.get("user");
    const db = c.env.DB;

    const participant = await db
      .prepare("SELECT id, reg_number, name, email, qr_token, email_status, created_at FROM participants WHERE id = ?")
      .bind(user.sub)
      .first();

    if (!participant) return c.json({ error: "Participant record not found" }, 404);

    const { results: rounds } = await db
      .prepare(
        `SELECT r.id, r.name, r.sort_order, r.is_active, al.checked_in_at, al.check_in_method
         FROM rounds r
         LEFT JOIN attendance_logs al ON al.round_id = r.id AND al.participant_id = ?
         ORDER BY r.sort_order ASC, r.created_at ASC`
      )
      .bind(participant.id)
      .all();

    return c.json({ participant, rounds: rounds || [] });
  }
);

app.get(
  "/student/queries",
  requireAuth,
  requireRoles("STUDENT"),
  requireStudentDashboardEnabled,
  async (c) => {
    const user = c.get("user");
    const { results } = await c.env.DB.prepare(
      `SELECT id, category, message, admin_response, status, created_at, updated_at
       FROM support_queries
       WHERE participant_id = ?
       ORDER BY created_at DESC`
    )
      .bind(user.sub)
      .all();
    return c.json({ queries: results || [] });
  }
);

app.post(
  "/student/queries",
  requireAuth,
  requireRoles("STUDENT"),
  requireStudentDashboardEnabled,
  async (c) => {
    const user = c.get("user");
    const { category, message } = await c.req.json();
    const validCategories = ["Logistics", "Attendance Error", "General"];
    if (!validCategories.includes(category)) {
      return c.json({ error: "Invalid support category" }, 400);
    }
    const cleanMsg = String(message || "").trim();
    if (cleanMsg.length < 4) {
      return c.json({ error: "Please enter a brief description of your query." }, 400);
    }

    const id = crypto.randomUUID();
    await c.env.DB.prepare(
      "INSERT INTO support_queries (id, participant_id, category, message) VALUES (?, ?, ?, ?)"
    )
      .bind(id, user.sub, category, cleanMsg)
      .run();

    return c.json({ ok: true, id }, 201);
  }
);

app.post(
  "/student/push/subscribe",
  requireAuth,
  requireRoles("STUDENT"),
  requireStudentDashboardEnabled,
  async (c) => {
    const user = c.get("user");
    const { endpoint, keys } = await c.req.json();
    if (!endpoint || !keys?.p256dh || !keys?.auth) {
      return c.json({ error: "Invalid Web Push subscription object" }, 400);
    }

    const id = crypto.randomUUID();
    await c.env.DB.prepare(
      `INSERT INTO push_subscriptions (id, participant_id, endpoint, p256dh_key, auth_key)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET
         participant_id = excluded.participant_id,
         p256dh_key = excluded.p256dh_key,
         auth_key = excluded.auth_key`
    )
      .bind(id, user.sub, endpoint, keys.p256dh, keys.auth)
      .run();

    return c.json({ ok: true }, 201);
  }
);

// ---------------------------------------------------------------------------
// 4. ADMIN CENTRAL HUB API
// ---------------------------------------------------------------------------
app.get("/admin/stats", requireAuth, requireRoles("ADMIN"), async (c) => {
  const db = c.env.DB;
  const activeRound = await db
    .prepare("SELECT id, name, sort_order FROM rounds WHERE is_active = 1 LIMIT 1")
    .first();

  const totalParticipants = (await db.prepare("SELECT COUNT(*) as c FROM participants").first())?.c || 0;
  const walkIns = (await db.prepare("SELECT COUNT(*) as c FROM participants WHERE is_walk_in = 1").first())?.c || 0;

  const { results: statusCounts } = await db
    .prepare("SELECT email_status, COUNT(*) as count FROM participants GROUP BY email_status")
    .all();

  const emailSummary = { PENDING: 0, QUEUED: 0, SENT: 0, FAILED: 0 };
  for (const row of statusCounts || []) {
    emailSummary[row.email_status] = row.count;
  }

  const activeRoundCheckIns = activeRound
    ? (
        await db
          .prepare("SELECT COUNT(*) as c FROM attendance_logs WHERE round_id = ?")
          .bind(activeRound.id)
          .first()
      )?.c || 0
    : 0;

  const openQueries =
    (await db.prepare("SELECT COUNT(*) as c FROM support_queries WHERE status != 'RESOLVED'").first())?.c || 0;

  const pushSubscribers =
    (await db.prepare("SELECT COUNT(DISTINCT participant_id) as c FROM push_subscriptions").first())?.c || 0;

  const { results: recentFeed } = await db
    .prepare(
      `SELECT al.id, al.checked_in_at, al.check_in_method, al.scanned_by_email,
              p.name AS participant_name, p.reg_number, p.email AS participant_email,
              r.name AS round_name
       FROM attendance_logs al
       JOIN participants p ON p.id = al.participant_id
       JOIN rounds r ON r.id = al.round_id
       ORDER BY al.checked_in_at DESC
       LIMIT 20`
    )
    .all();

  return c.json({
    activeRound: activeRound || null,
    totalParticipants,
    walkIns,
    activeRoundCheckIns,
    emailSummary,
    openQueries,
    pushSubscribers,
    recentFeed: recentFeed || [],
  });
});

// Participants List & Bulk CSV Import
app.get("/admin/participants", requireAuth, requireRoles("ADMIN"), async (c) => {
  const status = c.req.query("status");
  const search = String(c.req.query("search") || "").trim();

  let sql = `SELECT id, reg_number, name, email, qr_token, email_status, email_error, is_walk_in, created_at
             FROM participants WHERE 1=1`;
  const binds = [];

  if (status && ["PENDING", "QUEUED", "SENT", "FAILED"].includes(status)) {
    sql += " AND email_status = ?";
    binds.push(status);
  }
  if (search) {
    sql += " AND (UPPER(reg_number) LIKE UPPER(?) OR LOWER(email) LIKE LOWER(?) OR LOWER(name) LIKE LOWER(?))";
    const like = `%${search}%`;
    binds.push(like, like, like);
  }
  sql += " ORDER BY created_at DESC LIMIT 1000";

  const { results } = await c.env.DB.prepare(sql).bind(...binds).all();
  return c.json({ participants: results || [] });
});

app.post("/admin/participants/import", requireAuth, requireRoles("ADMIN"), async (c) => {
  const { rows } = await c.req.json();
  if (!Array.isArray(rows) || rows.length === 0) {
    return c.json({ error: "No valid CSV rows provided." }, 400);
  }

  const db = c.env.DB;
  let inserted = 0;
  let skipped = 0;
  const invalid = [];

  // Process in chunks of 50 for fast D1 batch transactions
  const chunkSize = 50;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    const statements = [];

    for (const raw of chunk) {
      const name = sanitizeCell(raw.name || raw.Name || raw["Full Name"] || "");
      const regNumber = normalizeRegNumber(
        raw.regNumber || raw.reg_number || raw["Registration Number"] || raw["Reg No"] || raw["Reg Number"] || ""
      );
      const email = normalizeEmail(raw.email || raw.Email || raw["Email Address"] || "");

      if (!name || !regNumber || !email || !email.includes("@")) {
        invalid.push({ name, regNumber, email });
        continue;
      }

      statements.push(
        db
          .prepare(
            `INSERT OR IGNORE INTO participants (id, reg_number, name, email, qr_token, email_status)
             VALUES (?, ?, ?, ?, ?, 'PENDING')`
          )
          .bind(crypto.randomUUID(), regNumber, name, email, crypto.randomUUID())
      );
    }

    if (statements.length > 0) {
      const results = await db.batch(statements);
      for (const res of results) {
        if (res.meta?.changes > 0) inserted++;
        else skipped++;
      }
    }
  }

  return c.json({
    totalReceived: rows.length,
    inserted,
    skippedDuplicates: skipped,
    invalidRows: invalid.length,
  });
});

app.delete("/admin/participants/:id", requireAuth, requireRoles("ADMIN"), async (c) => {
  const id = c.req.param("id");
  await c.env.DB.prepare("DELETE FROM participants WHERE id = ?").bind(id).run();
  return c.json({ ok: true });
});

// Email Queue Dispatch (Single Item invoked by Throttled Admin Queue Worker: 1 email / 2.5s)
app.post("/admin/queue/dispatch/:id", requireAuth, requireRoles("ADMIN"), async (c) => {
  const id = c.req.param("id");
  const { qrPngBase64 } = await c.req.json();
  const db = c.env.DB;

  const participant = await db
    .prepare("SELECT id, name, reg_number, email, qr_token FROM participants WHERE id = ?")
    .bind(id)
    .first();

  if (!participant) return c.json({ error: "Participant not found" }, 404);
  if (!c.env.GAS_EMAIL_WEBHOOK_URL) {
    return c.json(
      {
        error:
          "GAS_EMAIL_WEBHOOK_URL is not configured in Cloudflare Environment Variables. Deploy gas/EmailRelay.gs first.",
      },
      400
    );
  }

  // Transition PENDING/FAILED -> QUEUED
  await db
    .prepare(
      "UPDATE participants SET email_status = 'QUEUED', email_error = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?"
    )
    .bind(id)
    .run();

  try {
    const gasRes = await fetch(c.env.GAS_EMAIL_WEBHOOK_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        secret: c.env.GAS_WEBHOOK_SECRET || "",
        to: participant.email,
        name: participant.name,
        regNumber: participant.reg_number,
        eventName: c.env.EVENT_NAME || "Nexus Club Event",
        qrPngBase64,
      }),
    });

    const gasData = await gasRes.json().catch(() => ({ ok: false, error: `HTTP ${gasRes.status}` }));
    if (!gasRes.ok || !gasData.ok) {
      throw new Error(gasData.error || `Email relay failed (${gasRes.status})`);
    }

    await db
      .prepare(
        "UPDATE participants SET email_status = 'SENT', email_error = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?"
      )
      .bind(id)
      .run();

    return c.json({
      ok: true,
      status: "SENT",
      remainingDailyQuota: gasData.remainingDailyQuota ?? null,
    });
  } catch (err) {
    const errMsg = String(err.message || err);
    await db
      .prepare(
        "UPDATE participants SET email_status = 'FAILED', email_error = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?"
      )
      .bind(errMsg, id)
      .run();

    return c.json({ ok: false, status: "FAILED", error: errMsg }, 502);
  }
});

// Status override (used by optional CLI Nodemailer script)
app.patch("/admin/participants/:id/email-status", requireAuth, requireRoles("ADMIN"), async (c) => {
  const id = c.req.param("id");
  const { status, error } = await c.req.json();
  if (!["PENDING", "QUEUED", "SENT", "FAILED"].includes(status)) {
    return c.json({ error: "Invalid status" }, 400);
  }
  await c.env.DB.prepare(
    "UPDATE participants SET email_status = ?, email_error = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?"
  )
    .bind(status, error || null, id)
    .run();
  return c.json({ ok: true });
});

// Rounds Management
app.get("/admin/rounds", requireAuth, requireRoles("ADMIN"), async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT r.id, r.name, r.sort_order, r.is_active, r.created_at,
            COUNT(al.id) AS check_in_count
     FROM rounds r
     LEFT JOIN attendance_logs al ON al.round_id = r.id
     GROUP BY r.id
     ORDER BY r.sort_order ASC, r.created_at ASC`
  ).all();
  return c.json({ rounds: results || [] });
});

app.post("/admin/rounds", requireAuth, requireRoles("ADMIN"), async (c) => {
  const { name, setActive } = await c.req.json();
  const cleanName = String(name || "").trim();
  if (!cleanName) return c.json({ error: "Round name is required" }, 400);

  const db = c.env.DB;
  const maxOrder = (await db.prepare("SELECT COALESCE(MAX(sort_order), 0) as m FROM rounds").first())?.m || 0;
  const id = crypto.randomUUID();

  if (setActive) {
    await db.batch([
      db.prepare("UPDATE rounds SET is_active = 0 WHERE is_active = 1"),
      db
        .prepare("INSERT INTO rounds (id, name, sort_order, is_active) VALUES (?, ?, ?, 1)")
        .bind(id, cleanName, maxOrder + 1),
    ]);
  } else {
    await db
      .prepare("INSERT INTO rounds (id, name, sort_order, is_active) VALUES (?, ?, ?, 0)")
      .bind(id, cleanName, maxOrder + 1)
      .run();
  }

  return c.json({ ok: true, id }, 201);
});

app.patch("/admin/rounds/:id/activate", requireAuth, requireRoles("ADMIN"), async (c) => {
  const id = c.req.param("id");
  const db = c.env.DB;
  await db.batch([
    db.prepare("UPDATE rounds SET is_active = 0 WHERE is_active = 1"),
    db.prepare("UPDATE rounds SET is_active = 1 WHERE id = ?").bind(id),
  ]);
  return c.json({ ok: true });
});

app.delete("/admin/rounds/:id", requireAuth, requireRoles("ADMIN"), async (c) => {
  const id = c.req.param("id");
  await c.env.DB.prepare("DELETE FROM rounds WHERE id = ?").bind(id).run();
  return c.json({ ok: true });
});

// Staff (OC / Admin) Role Management
app.get("/admin/staff", requireAuth, requireRoles("ADMIN"), async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT id, email, name, role, created_at FROM staff_users ORDER BY role ASC, created_at DESC"
  ).all();
  return c.json({ staff: results || [] });
});

app.post("/admin/staff", requireAuth, requireRoles("ADMIN"), async (c) => {
  const { email, name, role } = await c.req.json();
  const cleanEmail = normalizeEmail(email);
  const cleanName = sanitizeCell(name || cleanEmail.split("@")[0]);
  if (!cleanEmail || !["ADMIN", "OC"].includes(role)) {
    return c.json({ error: "Valid email and role (ADMIN or OC) are required" }, 400);
  }
  const id = crypto.randomUUID();
  await c.env.DB.prepare(
    `INSERT INTO staff_users (id, email, name, role) VALUES (?, ?, ?, ?)
     ON CONFLICT(email) DO UPDATE SET name = excluded.name, role = excluded.role`
  )
    .bind(id, cleanEmail, cleanName, role)
    .run();
  return c.json({ ok: true }, 201);
});

app.delete("/admin/staff/:id", requireAuth, requireRoles("ADMIN"), async (c) => {
  const id = c.req.param("id");
  await c.env.DB.prepare("DELETE FROM staff_users WHERE id = ?").bind(id).run();
  return c.json({ ok: true });
});

// Support Desk Management
app.get("/admin/queries", requireAuth, requireRoles("ADMIN"), async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT sq.id, sq.category, sq.message, sq.admin_response, sq.status, sq.created_at, sq.updated_at,
            p.id AS participant_id, p.name AS participant_name, p.reg_number, p.email AS participant_email
     FROM support_queries sq
     JOIN participants p ON p.id = sq.participant_id
     ORDER BY CASE sq.status WHEN 'OPEN' THEN 1 WHEN 'IN_PROGRESS' THEN 2 ELSE 3 END, sq.created_at DESC`
  ).all();
  return c.json({ queries: results || [] });
});

app.patch("/admin/queries/:id", requireAuth, requireRoles("ADMIN"), async (c) => {
  const id = c.req.param("id");
  const { status, adminResponse } = await c.req.json();
  if (!["OPEN", "IN_PROGRESS", "RESOLVED"].includes(status)) {
    return c.json({ error: "Invalid status" }, 400);
  }

  const db = c.env.DB;
  const queryRow = await db
    .prepare("SELECT id, participant_id, category FROM support_queries WHERE id = ?")
    .bind(id)
    .first();
  if (!queryRow) return c.json({ error: "Query not found" }, 404);

  await db
    .prepare(
      `UPDATE support_queries
       SET status = ?, admin_response = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
       WHERE id = ?`
    )
    .bind(status, adminResponse || null, id)
    .run();

  const pushPromise = notifyParticipantPush(db, c.env, queryRow.participant_id, {
    title: `Support Update (${status})`,
    body: adminResponse
      ? `${queryRow.category}: ${adminResponse}`
      : `Your ${queryRow.category} query is now marked as ${status}.`,
    url: "/",
  });
  if (c.executionCtx?.waitUntil) c.executionCtx.waitUntil(pushPromise);

  return c.json({ ok: true });
});

// Web Push Event-Wide Broadcast
app.post("/admin/broadcast", requireAuth, requireRoles("ADMIN"), async (c) => {
  const { title, body } = await c.req.json();
  if (!title || !body) {
    return c.json({ error: "Broadcast title and message body are required." }, 400);
  }
  if (!c.env.VAPID_PUBLIC_KEY || !c.env.VAPID_PRIVATE_KEY) {
    return c.json(
      { error: "VAPID keys are not configured. Run `npm run vapid:gen` and add them in Cloudflare." },
      400
    );
  }

  const db = c.env.DB;
  const { results } = await db
    .prepare("SELECT id, endpoint, p256dh_key, auth_key FROM push_subscriptions")
    .all();

  let sent = 0;
  let failed = 0;
  for (const sub of results || []) {
    try {
      const outcome = await sendWebPush(sub, { title, body, url: "/" }, c.env);
      if (outcome.ok) sent++;
      else {
        failed++;
        if (outcome.status === 404 || outcome.status === 410) {
          await db.prepare("DELETE FROM push_subscriptions WHERE id = ?").bind(sub.id).run();
        }
      }
    } catch {
      failed++;
    }
  }

  return c.json({ ok: true, totalSubscriptions: (results || []).length, sent, failed });
});

// Attendance Logs & CSV Export
app.get("/admin/logs", requireAuth, requireRoles("ADMIN"), async (c) => {
  const roundId = c.req.query("roundId");
  let sql = `SELECT al.id, al.checked_in_at, al.check_in_method, al.scanned_by_email,
                    p.name AS participant_name, p.reg_number, p.email AS participant_email,
                    r.id AS round_id, r.name AS round_name
             FROM attendance_logs al
             JOIN participants p ON p.id = al.participant_id
             JOIN rounds r ON r.id = al.round_id`;
  const binds = [];
  if (roundId) {
    sql += " WHERE al.round_id = ?";
    binds.push(roundId);
  }
  sql += " ORDER BY al.checked_in_at DESC LIMIT 2000";

  const { results } = await c.env.DB.prepare(sql).bind(...binds).all();
  return c.json({ logs: results || [] });
});

app.get("/admin/logs/export", requireAuth, requireRoles("ADMIN"), async (c) => {
  const roundId = c.req.query("roundId");
  let sql = `SELECT p.reg_number, p.name, p.email, r.name AS round_name,
                    al.check_in_method, al.scanned_by_email, al.checked_in_at
             FROM attendance_logs al
             JOIN participants p ON p.id = al.participant_id
             JOIN rounds r ON r.id = al.round_id`;
  const binds = [];
  if (roundId) {
    sql += " WHERE al.round_id = ?";
    binds.push(roundId);
  }
  sql += " ORDER BY al.checked_in_at ASC";

  const { results } = await c.env.DB.prepare(sql).bind(...binds).all();
  const csv = toCsvString(
    ["Registration Number", "Name", "Email", "Round", "Method", "Scanned By", "Checked In At (UTC)"],
    (results || []).map((r) => [
      r.reg_number,
      r.name,
      r.email,
      r.round_name,
      r.check_in_method,
      r.scanned_by_email || "",
      r.checked_in_at,
    ])
  );

  return new Response(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="nexus-attendance-logs-${new Date().toISOString().slice(0, 10)}.csv"`,
    },
  });
});

// Clear Progress / Reset Logs (Dry-Run & Multi-Event Reset)
app.post("/admin/system/reset", requireAuth, requireRoles("ADMIN"), async (c) => {
  const { confirmation } = await c.req.json();
  if (confirmation !== "RESET") {
    return c.json({ error: 'Confirmation phrase must equal "RESET".' }, 400);
  }

  const db = c.env.DB;
  await db.batch([
    db.prepare("DELETE FROM attendance_logs"),
    db.prepare(
      "UPDATE participants SET email_status = 'PENDING', email_error = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')"
    ),
  ]);

  return c.json({
    ok: true,
    message: "All attendance logs wiped and participant email statuses reset to PENDING.",
  });
});

export const onRequest = handle(app);
