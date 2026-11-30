/**
 * Corrected PRD Section 6 Node.js Reference Implementation
 * Generates a 600x600 branded Nexus QR PNG Buffer using qr-code-styling + node-canvas.
 *
 * Optional standalone CLI dependencies (only if using local Nodemailer worker):
 *   npm install --no-save canvas nodemailer
 */
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export async function generateCustomQRBuffer(qrToken, logoPath) {
  const { QRCodeStyling } = require("qr-code-styling/lib/qr-code-styling.common.js");
  const { Canvas } = require("canvas");

  const qrCode = new QRCodeStyling({
    width: 600,
    height: 600,
    data: qrToken,
    image: logoPath,
    margin: 10,
    qrOptions: {
      errorCorrectionLevel: "H",
    },
    imageOptions: {
      hideBackgroundDots: true,
      imageSize: 0.25,
      margin: 5,
    },
    dotsOptions: {
      type: "rounded",
      gradient: {
        type: "linear",
        rotation: 0.785,
        colorStops: [
          { offset: 0, color: "#001220" },
          { offset: 1, color: "#0077b6" },
        ],
      },
    },
    cornersSquareOptions: {
      type: "extra-rounded",
      color: "#001220",
    },
    cornersDotOptions: {
      type: "square",
      color: "#001220",
    },
  });

  return await qrCode.getRawData("png", Canvas);
}

if (process.argv[1] === __filename) {
  const logo = path.join(__dirname, "..", "public", "nexus-logo.svg");
  const token = process.argv[2] || "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d";
  generateCustomQRBuffer(token, logo)
    .then((buf) => {
      fs.writeFileSync("nexus_custom_qr.png", buf);
      console.log(`Nexus Custom QR Code created! Token: ${token}`);
    })
    .catch((err) => {
      console.error("Failed to generate QR (ensure 'canvas' is installed):", err.message);
      process.exit(1);
    });
}
