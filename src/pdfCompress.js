const zlib = require('zlib');
const { PDFDocument, PDFName, PDFRawStream } = require('pdf-lib');

const MAX_NID_UPLOAD_BYTES = 2 * 1024 * 1024; // 2 MB max raw intake
const MAX_NID_STORED_BYTES = 1 * 1024 * 1024; // 1 MB max stored after lossless compression

/**
 * Losslessly compresses a PDF without any visual or readability degradation:
 * 1. Verifies real %PDF- magic header.
 * 2. Strips unnecessary document metadata & XMP bloat.
 * 3. Flate-compresses uncompressed streams and re-deflates FlateDecode streams at max zlib level 9.
 *    (Never alters JPEG/JPX pixels, vector curves, fonts, barcodes, or text glyphs.)
 * 4. Re-serializes with PDF 1.5+ compressed Object Streams (useObjectStreams: true)
 *    which also garbage-collects unreferenced objects and incremental revision history.
 * 5. Keeps whichever valid version is smaller and enforces the 1 MB stored ceiling.
 */
async function compressNidPdf(inputBuffer) {
  const original = Buffer.isBuffer(inputBuffer) ? inputBuffer : Buffer.from(inputBuffer);

  if (original.length > MAX_NID_UPLOAD_BYTES) {
    throw new Error('NID PDF is too large. Please upload a PDF smaller than 2 MB.');
  }

  // Verify genuine PDF header
  const header = original.subarray(0, 1024).toString('latin1');
  if (!header.includes('%PDF-')) {
    throw new Error('Uploaded file is not a valid PDF document.');
  }

  let bestBuffer = original;

  try {
    const pdfDoc = await PDFDocument.load(original, {
      ignoreEncryption: false,
      updateMetadata: false,
    });

    // Remove non-essential metadata bloat (does not affect page rendering or readability)
    pdfDoc.setTitle('');
    pdfDoc.setAuthor('');
    pdfDoc.setSubject('');
    pdfDoc.setKeywords([]);
    pdfDoc.setProducer('');
    pdfDoc.setCreator('');
    pdfDoc.catalog.delete(PDFName.of('Metadata'));

    // Losslessly compress raw PDF streams at max Flate level 9
    for (const [ref, obj] of pdfDoc.context.enumerateIndirectObjects()) {
      if (!(obj instanceof PDFRawStream)) continue;
      const filter = obj.dict.get(PDFName.of('Filter'));
      const decodeParms = obj.dict.get(PDFName.of('DecodeParms'));

      // Skip streams with DecodeParms or non-Flate image codecs (DCTDecode/JPXDecode/etc.)
      if (decodeParms) continue;

      try {
        if (!filter) {
          // Uncompressed stream -> lossless FlateDecode level 9
          const rawBytes = Buffer.from(obj.contents);
          if (rawBytes.length < 64) continue;
          const deflated = zlib.deflateSync(rawBytes, { level: 9 });
          if (deflated.length < rawBytes.length) {
            obj.dict.set(PDFName.of('Filter'), PDFName.of('FlateDecode'));
            obj.dict.set(PDFName.of('Length'), pdfDoc.context.obj(deflated.length));
            pdfDoc.context.assign(ref, PDFRawStream.of(obj.dict, new Uint8Array(deflated)));
          }
        } else if (filter instanceof PDFName && filter.asString() === '/FlateDecode') {
          // Already FlateDecode -> re-deflate at max level 9 if smaller (100% bit-for-bit lossless)
          const compressedBytes = Buffer.from(obj.contents);
          const inflated = zlib.inflateSync(compressedBytes);
          const redeflated = zlib.deflateSync(inflated, { level: 9 });
          if (redeflated.length < compressedBytes.length) {
            obj.dict.set(PDFName.of('Length'), pdfDoc.context.obj(redeflated.length));
            pdfDoc.context.assign(ref, PDFRawStream.of(obj.dict, new Uint8Array(redeflated)));
          }
        }
      } catch {
        // Leave individual stream untouched if non-standard zlib header
      }
    }

    const saved = await pdfDoc.save({
      useObjectStreams: true,
      addDefaultPage: false,
    });
    const candidate = Buffer.from(saved);
    if (candidate.length > 0 && candidate.length < bestBuffer.length) {
      bestBuffer = candidate;
    }
  } catch (err) {
    // If PDF is encrypted (password-protected), tell the user cleanly
    if (/encrypt/i.test(err.message || '')) {
      throw new Error('Password-protected NID PDFs cannot be processed. Please upload an unlocked NID PDF.');
    }
    // Otherwise keep original if it already fits under 1 MB
    if (original.length > MAX_NID_STORED_BYTES) {
      throw new Error('Unable to compress this NID PDF under 1 MB. Please save a cleaner PDF under 1 MB and re-upload.');
    }
  }

  if (bestBuffer.length > MAX_NID_STORED_BYTES) {
    const sizeMb = (bestBuffer.length / (1024 * 1024)).toFixed(2);
    throw new Error(
      `NID PDF is still ${sizeMb} MB after lossless compression (max 1 MB). Please export your NID PDF at standard 150–200 DPI and try again.`
    );
  }

  return {
    buffer: bestBuffer,
    originalBytes: original.length,
    compressedBytes: bestBuffer.length,
  };
}

module.exports = {
  MAX_NID_UPLOAD_BYTES,
  MAX_NID_STORED_BYTES,
  compressNidPdf,
};
