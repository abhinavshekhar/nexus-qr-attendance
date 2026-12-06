/**
 * Optional CLI Batch Email Dispatcher using Gmail App Password + Nodemailer.
 * Use this if you prefer Nodemailer over the built-in Cloudflare + Google Apps Script relay.
 *
 * Required env vars:
 *   API_BASE_URL=https://your-project.pages.dev
 *   ADMIN_JWT=<Admin Bearer JWT>
 *   GMAIL_USER=yourclub@gmail.com
 *   GMAIL_APP_PASSWORD=xxxx-xxxx-xxxx-xxxx
 *   EVENT_NAME="Nexus Club Annual Summit"
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { generateCustomQRBuffer } from "./qr-generator.js";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function run() {
  const nodemailer = require("nodemailer");
  const { API_BASE_URL, ADMIN_JWT, GMAIL_USER, GMAIL_APP_PASSWORD, EVENT_NAME = "Nexus Club Event" } = process.env;
  if (!API_BASE_URL || !ADMIN_JWT || !GMAIL_USER || !GMAIL_APP_PASSWORD) {
    throw new Error("Missing API_BASE_URL, ADMIN_JWT, GMAIL_USER, or GMAIL_APP_PASSWORD");
  }

  const transporter = nodemailer.createTransport({
    service: "gmail",
    auth: { user: GMAIL_USER, pass: GMAIL_APP_PASSWORD },
  });

  const res = await fetch(`${API_BASE_URL}/api/admin/participants?status=PENDING`, {
    headers: { Authorization: `Bearer ${ADMIN_JWT}` },
  });
  const data = await res.json();
  const list = data.participants || [];
  const logoPath = path.join(__dirname, "..", "public", "nexus-logo.svg");

  console.log(`Found ${list.length} PENDING participants. Dispatching at 1 email / 2.5s...`);

  for (const p of list) {
    try {
      const qrBuffer = await generateCustomQRBuffer(p.qr_token, logoPath);
      await transporter.sendMail({
        from: `"${EVENT_NAME}" <${GMAIL_USER}>`,
        to: p.email,
        subject: `[${EVENT_NAME}] Your Official QR Pass (${p.reg_number})`,
        html: `<h2>Hello ${p.name}</h2><p>Reg No: <b>${p.reg_number}</b></p><img src="cid:nexusQrPass" width="260" />`,
        attachments: [{ filename: "nexus-qr-pass.png", content: qrBuffer, cid: "nexusQrPass" }],
      });

      await fetch(`${API_BASE_URL}/api/admin/participants/${p.id}/email-status`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${ADMIN_JWT}`,
        },
        body: JSON.stringify({ status: "SENT" }),
      });
      console.log(`SENT -> ${p.email}`);
    } catch (err) {
      await fetch(`${API_BASE_URL}/api/admin/participants/${p.id}/email-status`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${ADMIN_JWT}`,
        },
        body: JSON.stringify({ status: "FAILED", error: err.message }),
      });
      console.error(`FAILED -> ${p.email}: ${err.message}`);
    }
    await sleep(2500);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
