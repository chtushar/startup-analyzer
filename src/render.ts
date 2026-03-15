import { Eta } from "eta";
import { readFileSync, writeFileSync, mkdirSync } from "fs";
import { join, dirname } from "path";
import type { StartupReport } from "./schema";

const templatePath = join(dirname(import.meta.dirname ?? __dirname), "src", "template");
const eta = new Eta({
  views: templatePath,
  autoEscape: false,
  autoFilter: true,
  filterFunction: (val: unknown) => xmlEscape(String(val ?? "")),
});

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

// --- Layout helpers ---

const WIDTH = 380;
const CX = WIDTH / 2;
const CHAR_W = 5.4; // approx monospace char width at font-size 9
const TAG_PAD = 12;
const MAX_TAG_ROW_W = 320;

function wrapText(text: string, maxChars: number): string[] {
  const words = text.split(" ");
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    if (current && (current + " " + word).length > maxChars) {
      lines.push(current);
      current = word;
    } else {
      current = current ? current + " " + word : word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function layoutTags(tags: string[], startY: number) {
  const rows: { x: number; y: number; w: number; label: string }[][] = [];
  let row: typeof rows[0] = [];
  let rowW = 0;

  for (const tag of tags) {
    const w = tag.length * CHAR_W + TAG_PAD;
    if (row.length > 0 && rowW + w + 5 > MAX_TAG_ROW_W) {
      rows.push(row);
      row = [];
      rowW = 0;
    }
    row.push({ x: 0, y: 0, w, label: tag });
    rowW += w + 5;
  }
  if (row.length > 0) rows.push(row);

  // Center each row
  for (let r = 0; r < rows.length; r++) {
    const totalW = rows[r].reduce((s, t) => s + t.w, 0) + (rows[r].length - 1) * 5;
    let x = (WIDTH - totalW) / 2;
    for (const tag of rows[r]) {
      tag.x = x;
      tag.y = startY + r * 22;
      x += tag.w + 5;
    }
  }
  return rows;
}

// Radar chart geometry
const RADAR_R = 110;
const RADAR_AXES_COUNT = 8;
const RADAR_LABELS_TEXT = ["Product", "Market", "Diffn.", "Tech", "Traction", "GTM", "Team", "Funding"];

function radarPoint(cx: number, cy: number, angle: number, r: number) {
  return { x: cx + r * Math.sin(angle), y: cy - r * Math.cos(angle) };
}

function radarRingPath(cx: number, cy: number, r: number): string {
  const pts: { x: number; y: number }[] = [];
  for (let i = 0; i < RADAR_AXES_COUNT; i++) {
    const angle = (2 * Math.PI * i) / RADAR_AXES_COUNT;
    pts.push(radarPoint(cx, cy, angle, r));
  }
  return "M " + pts.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" L ") + " Z";
}

function truncate(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return text.slice(0, maxLen - 1) + "…";
}

// --- Main render ---

export function renderReport(report: StartupReport): string {
  const wa = report.website_analysis;
  const radar = report.radar;
  const verdict = report.verdict;

  // Domain from URL
  const domain = new URL(report.url).hostname.replace(/^www\./, "");

  // Description wrapping
  const descLines = wrapText(wa.tagline, 48);

  // Tags layout
  const tagStartY = 112 + descLines.length * 14 + 6;
  const tagRows = layoutTags(wa.tags, tagStartY);
  const tagEndY = tagStartY + tagRows.length * 22 + 4;

  // Key-value section
  const kvStartY = tagEndY + 6;
  const kvPairs = [
    { label: "Model", value: wa.business_model },
    { label: "Market", value: wa.target_market },
    { label: "Stage", value: wa.stage_signal },
    { label: "Pricing", value: wa.pricing },
  ];
  const kvEndY = kvStartY + 16 + kvPairs.length * 20;

  // Radar section
  const radarSectionY = kvEndY + 4;
  const radarCy = radarSectionY + 18 + 20 + RADAR_R + 10;
  const radarCx = CX;

  // Grid rings at 25%, 50%, 75%, 100%
  const radarGrid = [0.25, 0.5, 0.75, 1.0].map((f) => radarRingPath(radarCx, radarCy, RADAR_R * f));

  // Axis lines
  const radarAxes = Array.from({ length: RADAR_AXES_COUNT }, (_, i) => {
    const angle = (2 * Math.PI * i) / RADAR_AXES_COUNT;
    return radarPoint(radarCx, radarCy, angle, RADAR_R);
  });

  // Radar data path
  const radarScores = [
    radar.product_clarity,
    radar.market_size,
    radar.differentiation,
    radar.technical_depth,
    radar.traction_signals,
    radar.gtm_readiness,
    radar.team_signal,
    radar.funding_signal,
  ];
  const radarPoints = radarScores.map((score, i) => {
    const angle = (2 * Math.PI * i) / RADAR_AXES_COUNT;
    return radarPoint(radarCx, radarCy, angle, (score / 10) * RADAR_R);
  });
  const radarPath = "M " + radarPoints.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" L ") + " Z";

  // Radar labels
  const labelOffset = 18;
  const radarLabelsData = RADAR_LABELS_TEXT.map((text, i) => {
    const angle = (2 * Math.PI * i) / RADAR_AXES_COUNT;
    const p = radarPoint(radarCx, radarCy, angle, RADAR_R + labelOffset);
    let anchor = "middle";
    if (i > 0 && i < 4) anchor = "start";
    if (i > 4) anchor = "end";
    return { x: p.x, y: p.y + 3, text, anchor };
  });

  // Viability score (average)
  const viabilityScore = (radarScores.reduce((a, b) => a + b, 0) / radarScores.length).toFixed(1);

  const radarBottomY = radarCy + RADAR_R + labelOffset + 10;

  // Axis breakdown bars
  const breakdownY = radarBottomY + 10;
  const bars = RADAR_LABELS_TEXT.map((label, i) => ({
    label,
    score: radarScores[i].toFixed(1),
    width: (radarScores[i] / 10) * 200,
  }));
  const breakdownEndY = breakdownY + 37 + bars.length * 18;

  // Competitors
  const compY = breakdownEndY + 4;
  const threatLabels: Record<string, { text: string; w: number }> = {
    high: { text: "HIGH", w: 38 },
    medium: { text: "MED", w: 32 },
    low: { text: "LOW", w: 32 },
  };
  const competitors = report.competitors.map((c) => {
    const thr = threatLabels[c.threat_level] ?? { text: c.threat_level.toUpperCase(), w: 38 };
    return {
      name: c.name,
      desc: truncate(c.description, 55),
      threat: thr.text,
      badgeW: thr.w,
      badgeX: 360 - thr.w,
    };
  });
  const compEndY = compY + 32 + competitors.length * 30;

  // Verdict
  const verdictY = compEndY + 4;
  const verdictLines = wrapText(verdict.headline, 42);
  const verdictTextEndY = verdictY + 18 + verdictLines.length * 16;

  // Final scores
  const scoresY = verdictTextEndY + 16;
  const finalScores = [
    { label: "PRODUCT", value: verdict.scores.product.toFixed(1) },
    { label: "MARKET", value: verdict.scores.market.toFixed(1) },
    { label: "TEAM", value: verdict.scores.team.toFixed(1) },
    { label: "TIMING", value: verdict.scores.timing.toFixed(1) },
  ];

  // Footer
  const footerY = scoresY + 24;
  const height = footerY + 42;

  return eta.render("thermal-receipt-report.eta", {
    height,
    name: wa.name,
    domain,
    descLines,
    tagRows,
    kvStartY,
    kvPairs,
    radarSectionY,
    radarCx,
    radarCy,
    radarGrid,
    radarAxes,
    radarPath,
    radarPoints,
    radarLabels: radarLabelsData,
    viabilityScore,
    breakdownY,
    bars,
    compY,
    competitors,
    verdictY,
    verdictLines,
    scoresY,
    finalScores,
    footerY,
  });
}

export function saveReport(report: StartupReport): string {
  const svg = renderReport(report);
  const exportsDir = join(process.cwd(), "exports");
  mkdirSync(exportsDir, { recursive: true });

  const slug = new URL(report.url).hostname.replace(/[^a-z0-9]/gi, "-");
  const filename = `${slug}-${Date.now()}.svg`;
  const filepath = join(exportsDir, filename);
  writeFileSync(filepath, svg);
  return filepath;
}
