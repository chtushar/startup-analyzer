import { Agent, tool } from "@openai/agents";
import { z } from "zod";
import { StartupReportSchema } from "./schema";
import { saveReport } from "./render";
import { printReport } from "./printer";

const CF_ACCOUNT_ID = process.env.CF_ACCOUNT_ID!;
const CF_API_TOKEN = process.env.CF_API_TOKEN!;

const snapshotTool = tool({
  name: "snapshot",
  description:
    "Takes a screenshot of a website and returns a base64-encoded PNG image. Use this to visually analyze a startup's website.",
  parameters: z.object({
    url: z.string().url().describe("The website URL to capture"),
  }),
  async execute({ url }) {
    const response = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT_ID}/browser-rendering/snapshot`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${CF_API_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          url,
          viewport: { width: 1280, height: 900, deviceScaleFactor: 2 },
          screenshotOptions: { fullPage: true },
          gotoOptions: { waitUntil: "networkidle0", timeout: 30000 },
        }),
      }
    );

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`Cloudflare snapshot failed (${response.status}): ${text}`);
    }

    const data = (await response.json()) as {
      success: boolean;
      result: { screenshot: string; content: string };
    };

    if (!data.success) {
      throw new Error("Cloudflare snapshot returned success=false");
    }

    return {
      type: "image" as const,
      image: {
        data: data.result.screenshot,
        mediaType: "image/png",
      },
    };
  },
});

const printTool = tool({
  name: "print_report",
  description:
    "Saves the startup report as an SVG file and prints it on the thermal receipt printer. Call this with the complete structured report after analysis.",
  parameters: StartupReportSchema,
  async execute(report) {
    const filepath = saveReport(report);
    await printReport(report);
    return `Report saved to ${filepath} and sent to printer.`;
  },
});

export const analyzerAgent = new Agent({
  name: "Startup Website Analyzer",
  model: "@openrouter/google/gemini-2.5-flash",
  instructions: `You are a startup website analyzer. When given a website URL:

1. Use the snapshot tool to capture a screenshot of the website.
2. Analyze the screenshot and your knowledge of the market to produce a structured startup report.
3. Use the print_report tool to save and print the report.

Fill every field in the output schema precisely:

- **website_analysis**: Extract the startup name, tagline, description, tags, business model, target market, stage signal, pricing, and key features from what you see on the website.
- **competitors**: Identify 3-4 real competitors in the same space. Assess threat level and include known metrics (ARR, team size, funding, GitHub stars, etc.).
- **radar**: Score each axis 0-10 based on what the website reveals and your market knowledge.
- **verdict**: Write a bold strategic headline, a 2-3 sentence analysis covering moat/risks/next moves, and score product/market/team/timing 0-10.

Set "url" to the analyzed URL and "generated_at" to the current ISO timestamp.

Be specific, reference what you actually see in the screenshot, and use real competitor names. Be constructive but honest.

IMPORTANT: Always call print_report with the complete report before responding.`,
  tools: [snapshotTool, printTool],
  outputType: StartupReportSchema,
});
