import { z } from "zod";

// ============================================================
// Startup Analysis Report — Zod Schema
// Used to validate LLM agent output before rendering the
// four-quadrant booth display template.
// ============================================================

// ---- Q1: Website Analysis ----

export const WebsiteAnalysisSchema = z.object({
  name: z.string().describe("Startup name as it appears on the website"),
  tagline: z
    .string()
    .describe("One-line description of what the startup does"),
  description: z
    .string()
    .describe(
      "2-3 sentence summary of the product, target market, and value proposition"
    ),
  tags: z
    .array(z.string())
    .min(3)
    .describe(
      'Category tags e.g. ["B2B SaaS", "Document AI", "Enterprise", "Healthcare"]'
    ),
  business_model: z
    .string()
    .describe('Revenue model e.g. "Usage-based SaaS", "Freemium", "Per-seat"'),
  target_market: z
    .string()
    .describe(
      'Primary customer segment e.g. "Mid-market enterprise", "SMBs", "Developers"'
    ),
  stage_signal: z
    .string()
    .describe(
      'Estimated funding stage e.g. "Pre-seed", "Seed", "Series A", "Bootstrapped"'
    ),
  pricing: z
    .string()
    .describe(
      'Pricing range or model e.g. "$499–$2,999/mo", "Free tier + enterprise", "Contact sales"'
    ),
  key_features: z
    .array(z.string())
    .min(3)
    .describe("Top 3-4 product capabilities extracted from the website"),
});

// ---- Q2: Competitor Map ----

export const ThreatLevel = z.enum(["high", "medium", "low"]);

export const CompetitorSchema = z.object({
  name: z.string().describe("Competitor company name"),
  threat_level: ThreatLevel.describe("Competitive threat assessment"),
  description: z
    .string()
    .describe("One-line summary of competitor positioning and differentiator"),
  metrics: z
    .array(
      z.object({
        label: z
          .string()
          .describe('Metric name e.g. "ARR", "Team", "Stars", "Funding"'),
        value: z
          .string()
          .describe('Metric value e.g. "$45M", "320", "18.4k"'),
      })
    )
    .min(1)
    .describe("Key competitor metrics"),
});

// ---- Q3: Radar Chart ----

const radarAxis = z
  .number()
  .min(0)
  .max(10)
  .describe("Score from 0-10 based on website and market analysis");

export const RadarScoresSchema = z.object({
  product_clarity: radarAxis.describe(
    "How clearly the website communicates what the product does"
  ),
  market_size: radarAxis.describe(
    "TAM potential based on the space they operate in"
  ),
  differentiation: radarAxis.describe(
    "How unique their positioning is vs competitors"
  ),
  technical_depth: radarAxis.describe(
    "How sophisticated and technically robust the product appears"
  ),
  traction_signals: radarAxis.describe(
    "Visible social proof — logos, case studies, metrics, testimonials"
  ),
  gtm_readiness: radarAxis.describe(
    "Sales motion maturity — pricing page, CTAs, onboarding flow, docs"
  ),
  team_signal: radarAxis.describe(
    "Visible team strength — founders, advisors, hiring page, team size"
  ),
  funding_signal: radarAxis.describe(
    "Visible investor backing — press releases, investor logos, growth indicators"
  ),
});

// ---- Q4: Verdict ----

export const VerdictSchema = z.object({
  headline: z
    .string()
    .describe(
      "Bold one-sentence strategic takeaway that captures the startup's position"
    ),
  analysis: z
    .string()
    .describe(
      "2-3 sentence strategic recommendation covering moat, risks, and next moves"
    ),
  scores: z.object({
    product: z
      .number()
      .min(0)
      .max(10)
      .describe("Overall product quality and execution score"),
    market: z
      .number()
      .min(0)
      .max(10)
      .describe("Market opportunity and timing score"),
    team: z
      .number()
      .min(0)
      .max(10)
      .describe("Team capability and signal score"),
    timing: z
      .number()
      .min(0)
      .max(10)
      .describe("Market timing and competitive window score"),
  }),
});

// ---- Full Report ----

export const StartupReportSchema = z.object({
  url: z.string().url().describe("The startup website URL that was analyzed"),
  generated_at: z
    .string()
    .datetime()
    .describe("ISO timestamp of when the report was generated"),
  website_analysis: WebsiteAnalysisSchema,
  competitors: z
    .array(CompetitorSchema)
    .min(3)
    .describe("Top 3-4 competitors identified through market research"),
  radar: RadarScoresSchema,
  verdict: VerdictSchema,
});

// ---- Types ----

export type WebsiteAnalysis = z.infer<typeof WebsiteAnalysisSchema>;
export type Competitor = z.infer<typeof CompetitorSchema>;
export type RadarScores = z.infer<typeof RadarScoresSchema>;
export type Verdict = z.infer<typeof VerdictSchema>;
export type StartupReport = z.infer<typeof StartupReportSchema>;
