import React, { useState } from "react";
import { ExternalLink, Upload } from "lucide-react";

const LOGIN_URL = "https://app.mfcentral.com/";
const STEPS = [
  "Open MF Central and sign in with your PAN and OTP.",
  "Open Statements, then Consolidated Capital Gains Statement.",
  "Choose the current financial year, download the Excel file (.xlsx), then upload it here.",
];

export default function CapitalGainsImportPanel({
  compact = false,
  onChooseFile,
}) {
  const [open, setOpen] = useState(!compact);

  if (compact && !open) {
    return (
      <section className="ci-connect is-compact">
        <div className="ci-row" style={{ justifyContent: "space-between", width: "100%" }}>
          <div>
            <strong style={{ fontSize: 13.5 }}>Track realised profit &amp; tax-free LTCG headroom</strong>
            <div className="ci-muted ci-small">
              Download the Capital Gains Excel from MF Central, then upload it here.
            </div>
          </div>
          <button type="button" className="ci-btn" onClick={() => setOpen(true)}>
            Show steps
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className={`ci-connect ${compact ? "is-compact" : ""}`}>
      <div className="ci-connect-head">
        <div>
          <div className="ci-eyebrow">Capital gains</div>
          <h2>Track realised profit &amp; tax-free LTCG headroom</h2>
          <p>
            Login stays on MF Central. This dashboard never asks for PAN, OTP, or portal passwords.
            After you download the Capital Gains Excel, upload it here to see FY LTCG, STCG, and
            remaining tax-free limit. The file is parsed locally.
          </p>
        </div>
        {compact && (
          <button type="button" className="ci-btn" onClick={() => setOpen(false)}>
            Hide steps
          </button>
        )}
      </div>

      <ol className="ci-steps">
        {STEPS.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>

      <div className="ci-row">
        <a
          className="ci-btn ci-btn-primary"
          href={LOGIN_URL}
          target="_blank"
          rel="noopener noreferrer"
        >
          <ExternalLink size={13} /> Open MF Central login
        </a>
        <button type="button" className="ci-btn" onClick={onChooseFile}>
          <Upload size={13} /> Upload Capital Gains (.xlsx)
        </button>
      </div>
      <p className="ci-muted ci-small ci-connect-note">
        A CAS PDF does not include realised tax figures. Use the Capital Gains Excel from MF Central.
        If you already have a CAMS or KFintech Capital Gains Excel, you can upload that file too.
      </p>
    </section>
  );
}
