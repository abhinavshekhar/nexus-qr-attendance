import QRCodeStyling from "qr-code-styling";

/**
 * Generates a Nexus-branded 600x600 QR code PNG Data URL adhering strictly to PRD Section 4:
 * - Error Correction Level: H (30% recovery)
 * - Body Dots: rounded, 45° linear gradient (#001220 -> #0077b6)
 * - Outer Corners: extra-rounded (#001220)
 * - Inner Eyes: square (#001220)
 * - Center Logo: Nexus SVG covering 25% of area with hideBackgroundDots: true
 */
export function createNexusQrInstance(qrToken, size = 600) {
  return new QRCodeStyling({
    width: size,
    height: size,
    type: "canvas",
    data: qrToken,
    image: "/nexus-logo.svg",
    margin: 10,
    qrOptions: {
      errorCorrectionLevel: "H",
    },
    imageOptions: {
      hideBackgroundDots: true,
      imageSize: 0.25,
      margin: 5,
      crossOrigin: "anonymous",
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
    backgroundOptions: {
      color: "#ffffff",
    },
  });
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

export async function generateNexusQrDataUrl(qrToken, size = 600) {
  const qr = createNexusQrInstance(qrToken, size);
  const blob = await qr.getRawData("png");
  if (!blob) throw new Error("Unable to render QR PNG blob");
  return await blobToDataUrl(blob);
}

export async function getOrCacheStudentQr(regNumber, qrToken) {
  const cacheKey = `qr_${regNumber}`;
  const cached = localStorage.getItem(cacheKey);
  if (cached && cached.startsWith("data:image/png;base64,")) {
    return { dataUrl: cached, fromCache: true };
  }

  const dataUrl = await generateNexusQrDataUrl(qrToken, 600);
  try {
    localStorage.setItem(cacheKey, dataUrl);
  } catch {
    // Ignore storage quota errors
  }
  return { dataUrl, fromCache: false };
}
