import { Resvg } from "@resvg/resvg-js";
import { existsSync, readFileSync } from "fs";
import { execFile } from "child_process";
import { join, dirname } from "path";
import type { StartupReport } from "./schema";

// --- Config ---

const BLEPRINT_BIN = join(process.cwd(), "bin", "bleprint");
const BLEPRINT_TIMEOUT_MS = 30_000;
const LINE_WIDTH = 32; // 58mm printer character width

// --- ESC/POS constants ---

const ESC = 0x1b;
const GS = 0x1d;

const CMD_INIT = Buffer.from([ESC, 0x40]);
const CMD_BOLD_ON = Buffer.from([ESC, 0x45, 0x01]);
const CMD_BOLD_OFF = Buffer.from([ESC, 0x45, 0x00]);
const CMD_ALIGN_CENTER = Buffer.from([ESC, 0x61, 0x01]);
const CMD_ALIGN_LEFT = Buffer.from([ESC, 0x61, 0x00]);
const CMD_SIZE_DOUBLE = Buffer.from([GS, 0x21, 0x11]);
const CMD_SIZE_NORMAL = Buffer.from([GS, 0x21, 0x00]);
const CMD_FEED = Buffer.from([ESC, 0x64, 0x04]);
const CMD_CUT = Buffer.from([GS, 0x56, 0x00]);

// --- Text helpers ---

function line(char = "-"): string {
  return char.repeat(LINE_WIDTH) + "\n";
}

function center(text: string): string {
  const pad = Math.max(0, Math.floor((LINE_WIDTH - text.length) / 2));
  return " ".repeat(pad) + text + "\n";
}

function kvLine(label: string, value: string): string {
  const gap = Math.max(1, LINE_WIDTH - label.length - value.length);
  return label + " ".repeat(gap) + value + "\n";
}

function barChart(score: number): string {
  const filled = Math.round(score);
  const empty = 10 - filled;
  return "#".repeat(filled) + ".".repeat(empty);
}

function wrapText(text: string, width: number): string[] {
  const words = text.split(" ");
  const lines: string[] = [];
  let cur = "";
  for (const word of words) {
    if (cur && (cur + " " + word).length > width) {
      lines.push(cur);
      cur = word;
    } else {
      cur = cur ? cur + " " + word : word;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

// --- QR code raster ---

const QR_WIDTH_DOTS = 200; // print QR at 200px wide (centered on 384-dot paper)
const QR_SVG_PATH = join(dirname(import.meta.dirname ?? __dirname), "src", "template", "qr-code.svg");

function qrCodeToRasterCommands(): Buffer {
  const svg = readFileSync(QR_SVG_PATH, "utf-8");
  const resvg = new Resvg(svg, {
    fitTo: { mode: "width", value: QR_WIDTH_DOTS },
    background: "#ffffff",
  });
  const rendered = resvg.render();
  const rgba = rendered.pixels;
  const w = rendered.width;
  const h = rendered.height;

  const widthBytes = Math.ceil(w / 8);
  const mono = Buffer.alloc(widthBytes * h);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];
      const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
      if (luminance < 128) {
        const byteIdx = y * widthBytes + Math.floor(x / 8);
        const bitIdx = 7 - (x % 8);
        mono[byteIdx] |= 1 << bitIdx;
      }
    }
  }

  // GS v 0 — raster bit image
  const header = Buffer.from([
    GS, 0x76, 0x30, 0x00,
    widthBytes & 0xff, (widthBytes >> 8) & 0xff,
    h & 0xff, (h >> 8) & 0xff,
  ]);

  return Buffer.concat([header, mono]);
}

// Cache since the QR never changes
let cachedQrRaster: Buffer | null = null;
function getQrRaster(): Buffer {
  if (!cachedQrRaster) {
    cachedQrRaster = qrCodeToRasterCommands();
  }
  return cachedQrRaster;
}

// --- Report to ESC/POS text ---

function reportToEscPos(report: StartupReport): Buffer {
  const wa = report.website_analysis;
  const radar = report.radar;
  const verdict = report.verdict;
  const domain = new URL(report.url).hostname.replace(/^www\./, "");

  const parts: Buffer[] = [];

  const text = (s: string) => parts.push(Buffer.from(s, "utf-8"));
  const cmd = (b: Buffer) => parts.push(b);

  // Init
  cmd(CMD_INIT);

  // Header
  cmd(CMD_ALIGN_CENTER);
  cmd(CMD_BOLD_ON);
  text("llmops.build\n");
  cmd(CMD_BOLD_OFF);
  text("STARTUP INTEL\n");
  cmd(CMD_ALIGN_LEFT);
  text(line("="));

  // Company
  cmd(CMD_ALIGN_CENTER);
  cmd(CMD_SIZE_DOUBLE);
  text(wa.name + "\n");
  cmd(CMD_SIZE_NORMAL);
  text(domain + "\n");
  cmd(CMD_ALIGN_LEFT);
  text("\n");

  // Tagline
  text(wa.tagline + "\n");
  text(wa.tags.join(" | ") + "\n");
  text(line("-"));

  // Key-value pairs
  text(kvLine("Model", wa.business_model));
  text(kvLine("Market", wa.target_market));
  text(kvLine("Stage", wa.stage_signal));
  text(kvLine("Pricing", wa.pricing));
  text(line("-"));

  // Radar scores
  cmd(CMD_BOLD_ON);
  text("RADAR SCORES\n");
  cmd(CMD_BOLD_OFF);

  const radarEntries: [string, number][] = [
    ["Product", radar.product_clarity],
    ["Market", radar.market_size],
    ["Diffn.", radar.differentiation],
    ["Tech", radar.technical_depth],
    ["Traction", radar.traction_signals],
    ["GTM", radar.gtm_readiness],
    ["Team", radar.team_signal],
    ["Funding", radar.funding_signal],
  ];

  for (const [label, score] of radarEntries) {
    const padLabel = label.padEnd(9);
    const bar = barChart(score);
    const scoreStr = score.toFixed(1);
    text(`${padLabel}${bar} ${scoreStr}\n`);
  }

  const avg = radarEntries.reduce((s, [, v]) => s + v, 0) / radarEntries.length;
  text("\n");
  cmd(CMD_ALIGN_CENTER);
  cmd(CMD_BOLD_ON);
  text(`VIABILITY: ${avg.toFixed(1)}/10\n`);
  cmd(CMD_BOLD_OFF);
  cmd(CMD_ALIGN_LEFT);
  text(line("-"));

  // Competitors
  cmd(CMD_BOLD_ON);
  text("COMPETITORS\n");
  cmd(CMD_BOLD_OFF);

  for (const comp of report.competitors) {
    const threat = `[${comp.threat_level.toUpperCase()}]`;
    text(kvLine(comp.name, threat));
  }
  text(line("-"));

  // Verdict
  cmd(CMD_BOLD_ON);
  text("VERDICT\n");
  const headlineLines = wrapText(verdict.headline, LINE_WIDTH);
  for (const l of headlineLines) {
    text(l + "\n");
  }
  cmd(CMD_BOLD_OFF);
  text("\n");

  // Final scores
  const scores = [
    ["PRD", verdict.scores.product],
    ["MKT", verdict.scores.market],
    ["TEAM", verdict.scores.team],
    ["TIME", verdict.scores.timing],
  ] as const;
  cmd(CMD_ALIGN_CENTER);
  cmd(CMD_BOLD_ON);
  text(scores.map(([l, v]) => `${l}:${v.toFixed(1)}`).join("  ") + "\n");
  cmd(CMD_BOLD_OFF);
  cmd(CMD_ALIGN_LEFT);
  text(line("="));

  // Footer with QR code
  cmd(CMD_ALIGN_CENTER);
  text("\n");
  parts.push(getQrRaster());
  text("\n");
  cmd(CMD_BOLD_ON);
  text("Star us on GitHub\n");
  cmd(CMD_BOLD_OFF);
  text("llmops.build\n");
  cmd(CMD_ALIGN_LEFT);

  // Feed and cut
  cmd(CMD_FEED);
  cmd(CMD_CUT);

  return Buffer.concat(parts);
}

// --- BLE write via Go helper ---

async function writeToPrinter(payload: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      BLEPRINT_BIN,
      [],
      { timeout: BLEPRINT_TIMEOUT_MS, maxBuffer: 10 * 1024 * 1024 },
      (error, _stdout, stderr) => {
        if (stderr) console.log("[bleprint]", stderr.trim());
        if (error) reject(new Error(`bleprint failed: ${error.message}`));
        else resolve();
      },
    );
    child.stdin!.end(payload);
  });
}

// --- Public API ---

export function isPrinterAvailable(): boolean {
  return existsSync(BLEPRINT_BIN);
}

export async function printReport(report: StartupReport): Promise<void> {
  const payload = reportToEscPos(report);
  await writeToPrinter(payload);
}
