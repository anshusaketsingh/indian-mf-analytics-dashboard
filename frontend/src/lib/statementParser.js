/**
 * Detects and parses investor statements downloaded after logging in on
 * CDSL or MF Central / CAMS / KFintech. Parsing stays in the browser.
 */

import { parseCdslCasPdf } from "./cdslParser";
import { parseCamsCasPdf } from "./camsCasParser";

const UNREADABLE_STATEMENT =
  "Could not read this PDF. Upload a CDSL CAS, or a Summary or Detailed CAS downloaded from MF Central, CAMS, or KFintech.";

function clonePdfBytes(arrayBuffer) {
  const src = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
  return src.slice();
}

export async function parseStatementPdf(arrayBuffer, password = undefined) {
  try {
    const cdsl = await parseCdslCasPdf(clonePdfBytes(arrayBuffer), password);
    if (cdsl.holdings?.length || cdsl.monthlyValuation?.length) {
      return { ...cdsl, source: "cdsl", meta: { ...cdsl.meta, source: "cdsl" } };
    }
  } catch (err) {
    if (err?.name === "PasswordException") throw err;
  }

  try {
    const cams = await parseCamsCasPdf(clonePdfBytes(arrayBuffer), password);
    if (cams.holdings?.length) return cams;
  } catch (err) {
    if (err?.name === "PasswordException") throw err;
  }

  throw new Error(UNREADABLE_STATEMENT);
}
