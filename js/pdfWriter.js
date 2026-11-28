/**
 * Pure-JavaScript Offline Multi-Page A4 PDF 1.4 Writer
 * Embeds high-DPI JPEG data URLs as /DCTDecode XObjects on A4 pages (595 x 842 pt).
 * Zero external libraries or network calls required.
 */
(function (window) {
  'use strict';

  function base64ToUint8Array(base64) {
    const binStr = atob(base64);
    const bytes = new Uint8Array(binStr.length);
    for (let i = 0; i < binStr.length; i++) {
      bytes[i] = binStr.charCodeAt(i);
    }
    return bytes;
  }

  function dataUrlToJpegInfo(dataUrl, widthPx, heightPx) {
    const commaIdx = String(dataUrl || '').indexOf(',');
    const b64 = commaIdx !== -1 ? dataUrl.slice(commaIdx + 1) : '';
    return {
      bytes: base64ToUint8Array(b64),
      width: Math.max(1, Math.round(widthPx)),
      height: Math.max(1, Math.round(heightPx))
    };
  }

  function encodeAscii(str) {
    const out = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) {
      out[i] = str.charCodeAt(i) & 0xff;
    }
    return out;
  }

  /**
   * Build a multi-page A4 PDF Blob from [{ dataUrl, width, height }, ...].
   */
  function buildPdfBlobFromJpegs(pages) {
    if (!Array.isArray(pages) || pages.length === 0) {
      throw new Error('At least one page is required to build PDF');
    }

    const pageW = 595.28;
    const pageH = 841.89;
    const jpegs = pages.map(p => dataUrlToJpegInfo(p.dataUrl, p.width, p.height));

    // Object numbering:
    // 1: Catalog
    // 2: Pages
    // For page i (0..N-1):
    //   pageObj = 3 + i * 3
    //   contentObj = 4 + i * 3
    //   imageObj = 5 + i * 3
    const chunks = [];
    let byteOffset = 0;
    const offsets = [0]; // object 0 unused (free entry)

    function pushBytes(u8) {
      chunks.push(u8);
      byteOffset += u8.length;
    }

    function pushStr(s) {
      pushBytes(encodeAscii(s));
    }

    pushStr('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');

    const pageRefs = [];
    for (let i = 0; i < jpegs.length; i++) {
      pageRefs.push(`${3 + i * 3} 0 R`);
    }

    // Object 1: Catalog
    offsets[1] = byteOffset;
    pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

    // Object 2: Pages
    offsets[2] = byteOffset;
    pushStr(`2 0 obj\n<< /Type /Pages /Kids [ ${pageRefs.join(' ')} ] /Count ${jpegs.length} >>\nendobj\n`);

    for (let i = 0; i < jpegs.length; i++) {
      const jpg = jpegs[i];
      const pObj = 3 + i * 3;
      const cObj = 4 + i * 3;
      const imObj = 5 + i * 3;

      // Page object
      offsets[pObj] = byteOffset;
      pushStr(
        `${pObj} 0 obj\n` +
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW.toFixed(2)} ${pageH.toFixed(2)}] ` +
        `/Resources << /XObject << /Im0 ${imObj} 0 R >> >> /Contents ${cObj} 0 R >>\n` +
        `endobj\n`
      );

      // Content stream drawing the JPEG across full A4 page
      const streamCmd = `q\n${pageW.toFixed(2)} 0 0 ${pageH.toFixed(2)} 0 0 cm\n/Im0 Do\nQ\n`;
      offsets[cObj] = byteOffset;
      pushStr(`${cObj} 0 obj\n<< /Length ${streamCmd.length} >>\nstream\n${streamCmd}endstream\nendobj\n`);

      // JPEG Image XObject
      offsets[imObj] = byteOffset;
      pushStr(
        `${imObj} 0 obj\n` +
        `<< /Type /XObject /Subtype /Image /Width ${jpg.width} /Height ${jpg.height} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.bytes.length} >>\nstream\n`
      );
      pushBytes(jpg.bytes);
      pushStr('\nendstream\nendobj\n');
    }

    const xrefStart = byteOffset;
    const totalObjs = 2 + jpegs.length * 3 + 1;
    pushStr(`xref\n0 ${totalObjs}\n`);
    pushStr('0000000000 65535 f \n');
    for (let objNum = 1; objNum < totalObjs; objNum++) {
      const offStr = String(offsets[objNum]).padStart(10, '0');
      pushStr(`${offStr} 00000 n \n`);
    }
    pushStr(
      `trailer\n<< /Size ${totalObjs} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`
    );

    return new Blob(chunks, { type: 'application/pdf' });
  }

  window.CashmemoPdfWriter = {
    buildPdfBlobFromJpegs
  };
})(window);
