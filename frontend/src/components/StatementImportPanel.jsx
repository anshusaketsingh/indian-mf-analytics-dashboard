import React, { useState } from "react";
import { ExternalLink, Upload } from "lucide-react";

const SOURCES = {
  cdsl: {
    id: "cdsl",
    title: "CDSL",
    subtitle: "Best match for this dashboard",
    loginUrl: "https://www.cdslindia.com/cas/logincas.aspx",
    loginLabel: "Open CDSL CAS login",
    steps: [
      "Open the official CDSL CAS page and log in with PAN, 16-digit demat ID, date of birth, and OTP.",
      "Download the latest monthly Consolidated Account Statement.",
      "Come back here and upload that PDF. It is read only in this browser.",
    ],
    note: "CDSL CAS includes mutual fund folios and the 12-month portfolio valuation used on this page. PDF password is usually your PAN in UPPERCASE.",
  },
  digilocker: {
    id: "digilocker",
    title: "DigiLocker",
    subtitle: "Fetch the latest CDSL CAS",
    loginUrl: "https://www.digilocker.gov.in/",
    loginLabel: "Open DigiLocker",
    steps: [
      "Open DigiLocker and sign in. Fetching issued documents needs a verified DigiLocker account.",
      "Search documents for CDSL, then choose Consolidated Account Statement.",
      "Enter your 16-digit demat ID and PAN, fetch the latest CAS, download the PDF, then upload it here.",
    ],
    note: "DigiLocker returns the latest CDSL CAS generated in the previous 12 months. PDF password is usually your PAN in UPPERCASE.",
  },
  mfcentral: {
    id: "mfcentral",
    title: "MF Central",
    subtitle: "Mutual fund folios across AMCs",
    loginUrl: "https://app.mfcentral.com/",
    loginLabel: "Open MF Central login",
    steps: [
      "Open the official MF Central site and sign in with your PAN and OTP.",
      "Open CAS / account statement and download Summary CAS for current holdings, invested amount, and profit/loss.",
      "Download Detailed CAS as well if you want SIPs and recent transactions.",
      "Upload the PDF here. Nothing is sent to this dashboard's servers.",
    ],
    note: "Summary CAS is the better file for holdings, invested amount, and profit/loss. Detailed CAS is needed for SIPs and past-month transactions. If the PDF asks for a password, use the one shown when you requested the statement.",
  },
};

export default function StatementImportPanel({
  parsing,
  dragging,
  compact = false,
  onChooseFile,
  onDragState,
  onDropFile,
}) {
  const [sourceId, setSourceId] = useState("cdsl");
  const [open, setOpen] = useState(!compact);
  const source = SOURCES[sourceId];

  if (compact && !open) {
    return (
      <section className="ci-connect is-compact">
        <div className="ci-row" style={{ justifyContent: "space-between", width: "100%" }}>
          <div>
            <strong style={{ fontSize: 13.5 }}>Refresh from CDSL, DigiLocker, or MF Central</strong>
            <div className="ci-muted ci-small">
              Log in on the official site, download a new statement, then upload it here.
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
          <div className="ci-eyebrow">Connect investments</div>
          <h2>{compact ? "Refresh from the official site" : "Log in on the official site, then upload the statement"}</h2>
          <p>
            Login stays on CDSL, DigiLocker, or MF Central. This dashboard never asks for PAN, OTP, or
            portal passwords. After you download the statement, upload it here and it is parsed locally.
          </p>
        </div>
        {compact && (
          <button type="button" className="ci-btn" onClick={() => setOpen(false)}>
            Hide steps
          </button>
        )}
      </div>

      <div className="ci-source-tabs" role="tablist" aria-label="Statement source">
        {Object.values(SOURCES).map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={sourceId === item.id}
            className={`ci-source-tab ${sourceId === item.id ? "is-active" : ""}`}
            onClick={() => setSourceId(item.id)}
          >
            <strong>{item.title}</strong>
            <span>{item.subtitle}</span>
          </button>
        ))}
      </div>

      <ol className="ci-steps">
        {source.steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>

      <div className="ci-row">
        <a
          className="ci-btn ci-btn-primary"
          href={source.loginUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          <ExternalLink size={13} /> {source.loginLabel}
        </a>
        <button type="button" className="ci-btn" disabled={parsing} onClick={onChooseFile}>
          <Upload size={13} /> {parsing ? "Reading…" : "Upload downloaded PDF"}
        </button>
      </div>
      <p className="ci-muted ci-small ci-connect-note">{source.note}</p>

      <div
        className={`ci-drop ci-drop-compact ${dragging ? "is-drag" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          onDragState?.(true);
        }}
        onDragLeave={() => onDragState?.(false)}
        onDrop={(e) => {
          e.preventDefault();
          onDragState?.(false);
          onDropFile?.(e.dataTransfer?.files?.[0]);
        }}
        onClick={() => !parsing && onChooseFile?.()}
      >
        <strong>{parsing ? "Reading your statement…" : "Drop the downloaded PDF here"}</strong>
        <span className="ci-drop-note">Parsed locally in your browser. Nothing is uploaded to a server.</span>
      </div>
    </section>
  );
}
