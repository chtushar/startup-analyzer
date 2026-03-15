import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { llmops } from "@llmops/sdk";
import { createLLMOpsMiddleware } from "@llmops/sdk/hono";
import { streamSSE } from "hono/streaming";
import {
  BatchTraceProcessor,
  run,
  setDefaultOpenAIClient,
  setTraceProcessors,
} from "@openai/agents";
import { analyzerAgent } from "./agent";
import { isPrinterAvailable, printReport } from "./printer";
import type { StartupReport } from "./schema";
import OpenAI from "openai";
import { Pool } from "pg";

const app = new Hono();

const llmopsClient = llmops({
  database: new Pool({
    connectionString: process.env.POSTGRES_URL,
  }),
  providers: [
    {
      slug: "openrouter",
      provider: "openrouter",
      apiKey: process.env.OPENROUTER_API_KEY!,
    },
  ],
});

setDefaultOpenAIClient(new OpenAI(llmopsClient.provider()));
setTraceProcessors([new BatchTraceProcessor(llmopsClient.agentsExporter())]);

app.get("/health", (c) => {
  return c.json({ status: "ok", timestamp: new Date().toISOString() });
});

app.use("/llmops/*", createLLMOpsMiddleware(llmopsClient));

app.post("/analyze", async (c) => {
  const { url } = await c.req.json<{ url: string }>();

  if (!url) {
    return c.json({ error: "url is required" }, 400);
  }

  return streamSSE(c, async (stream) => {
    let eventId = 0;

    const sendEvent = async (event: string, data: Record<string, unknown>) => {
      await stream.writeSSE({
        id: String(eventId++),
        event,
        data: JSON.stringify(data),
      });
    };

    await sendEvent("status", { message: "Starting analysis", url });

    try {
      const result = await run(
        analyzerAgent,
        `Analyze this startup website: ${url}`,
        {
          stream: true,
        },
      );

      for await (const event of result) {
        if (event.type === "run_item_stream_event") {
          switch (event.name) {
            case "tool_called":
              await sendEvent("status", {
                message: "Taking website snapshot...",
                tool: "snapshot",
              });
              break;
            case "tool_output":
              await sendEvent("status", {
                message: "Snapshot captured, analyzing...",
              });
              break;
            case "message_output_created":
              await sendEvent("status", {
                message: "Generating report...",
              });
              break;
          }
        }

        if (event.type === "raw_model_stream_event") {
          const data = event.data as Record<string, unknown>;
          // Handle both Responses API and Chat Completions API delta formats
          if (data.type === "response.output_text.delta") {
            await sendEvent("delta", {
              text: (data as { delta?: string }).delta ?? "",
            });
          } else if (data.type === "response.content_part.delta") {
            await sendEvent("delta", {
              text: (data as { delta?: string }).delta ?? "",
            });
          }
        }
      }

      // Send the structured report (save + print handled by agent's print_report tool)
      await result.completed;
      const finalOutput = result.finalOutput as StartupReport | undefined;
      if (finalOutput) {
        await sendEvent(
          "report",
          finalOutput as unknown as Record<string, unknown>,
        );
      }

      await sendEvent("complete", {
        message: "Analysis complete",
      });
    } catch (error) {
      await sendEvent("error", {
        message: error instanceof Error ? error.message : "Unknown error",
      });
    }
  });
});

app.get("/printer/status", (c) => {
  const available = isPrinterAvailable();
  return c.json({ available, transport: "ble" }, available ? 200 : 503);
});

app.post("/print", async (c) => {
  if (!isPrinterAvailable()) {
    return c.json({ error: "Printer not connected" }, 503);
  }

  const body = await c.req.json<{ report: StartupReport }>();

  try {
    if (!body.report) {
      return c.json({ error: "Provide 'report' in request body" }, 400);
    }
    await printReport(body.report);
    return c.json({ status: "printed" });
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : "Print failed" },
      500,
    );
  }
});

serve({ fetch: app.fetch, port: 3002 }, (info) => {
  console.log(`Server running on http://localhost:${info.port}`);
});

export default app;
