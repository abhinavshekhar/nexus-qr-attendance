/**
 * Nexus Event QR Attendance - Zero-Cost Gmail Inline CID QR Relay
 *
 * Deployment Steps:
 * 1. Open https://script.google.com and create a New Project.
 * 2. Paste this entire file into Code.gs.
 * 3. Go to Project Settings -> Script Properties and add:
 *      WEBHOOK_SECRET = <same value as GAS_WEBHOOK_SECRET in Cloudflare>
 * 4. Click Deploy -> New deployment -> Web app:
 *      Execute as: Me
 *      Who has access: Anyone
 * 5. Copy the Web App URL into Cloudflare Pages env var GAS_EMAIL_WEBHOOK_URL.
 */

function doPost(e) {
  try {
    var payload = JSON.parse(e.postData.contents);
    var props = PropertiesService.getScriptProperties();
    var expectedSecret = props.getProperty("WEBHOOK_SECRET") || "";

    if (expectedSecret && payload.secret !== expectedSecret) {
      return jsonResponse({ ok: false, error: "Unauthorized webhook secret" });
    }

    var toEmail = payload.to;
    var participantName = payload.name || "Participant";
    var regNumber = payload.regNumber || "";
    var eventName = payload.eventName || "Nexus Club Event";
    var qrBase64 = (payload.qrPngBase64 || "").replace(/^data:image\/png;base64,/, "");

    if (!toEmail || !qrBase64) {
      return jsonResponse({ ok: false, error: "Missing recipient email or QR PNG data" });
    }

    var decodedBytes = Utilities.base64Decode(qrBase64);
    var qrBlob = Utilities.newBlob(decodedBytes, "image/png", "nexus-qr-pass.png");

    var subject = "[" + eventName + "] Your Official Entry QR Pass (" + regNumber + ")";
    var htmlBody =
      '<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;background:#001220;color:#f8fafc;border-radius:16px;overflow:hidden;border:1px solid #0077b6;">' +
        '<div style="padding:24px;background:linear-gradient(135deg,#001220,#0077b6);text-align:center;">' +
          '<h1 style="margin:0;font-size:22px;letter-spacing:0.5px;color:#ffffff;">' + escapeHtml(eventName) + '</h1>' +
          '<p style="margin:6px 0 0;font-size:13px;color:#e0f2fe;">Official Digital Entry Pass</p>' +
        '</div>' +
        '<div style="padding:28px;text-align:center;">' +
          '<p style="margin:0 0 8px;font-size:16px;">Hello <strong>' + escapeHtml(participantName) + '</strong>,</p>' +
          '<p style="margin:0 0 20px;font-size:13px;color:#94a3b8;">Registration ID: <strong style="color:#38bdf8;">' + escapeHtml(regNumber) + '</strong></p>' +
          '<div style="display:inline-block;padding:14px;background:#ffffff;border-radius:16px;">' +
            '<img src="cid:nexusQrPass" alt="Nexus QR Pass" width="260" height="260" style="display:block;" />' +
          '</div>' +
          '<p style="margin:20px 0 0;font-size:13px;color:#cbd5e1;line-height:1.5;">' +
            'Present this QR pass at the event check-in counter for each attendance round. ' +
            'Keep your screen brightness high for instant scanning.' +
          '</p>' +
        '</div>' +
        '<div style="padding:14px 24px;background:#020617;text-align:center;font-size:11px;color:#64748b;">' +
          'Powered by Nexus Event QR Attendance System &bull; Do not share this pass.' +
        '</div>' +
      '</div>';

    GmailApp.sendEmail(
      toEmail,
      subject,
      "Hello " + participantName + ", please view this email in an HTML-capable client to display your Nexus QR Pass (" + regNumber + ").",
      {
        htmlBody: htmlBody,
        inlineImages: { nexusQrPass: qrBlob },
        name: eventName + " Desk",
      }
    );

    return jsonResponse({
      ok: true,
      remainingDailyQuota: MailApp.getRemainingDailyQuota(),
    });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err) });
  }
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}
