import express from "express";
import path from "path";
import http from "http";
import { WebSocketServer } from "ws";
import { GoogleGenAI, Modality } from "@google/genai";
import { createServer as createViteServer } from "vite";

async function startServer() {
  const app = express();
  const PORT = 3000;
  const server = http.createServer(app);

  // Lazy-initialize Gemini client to avoid crashes at load time if key is not filled
  let aiClient: GoogleGenAI | null = null;
  function getAi() {
    if (!aiClient) {
      const key = process.env.GEMINI_API_KEY;
      if (!key) {
        throw new Error("GEMINI_API_KEY environment variable is required but missing. Add it to Secrets.");
      }
      aiClient = new GoogleGenAI({
        apiKey: key,
        httpOptions: {
          headers: {
            "User-Agent": "aistudio-build",
          },
        },
      });
    }
    return aiClient;
  }

  // Set up safe routing for WebSockets
  const wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", (request, socket, head) => {
    const url = new URL(request.url || "", `http://${request.headers.host}`);
    if (url.pathname === "/api/live") {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit("connection", ws, request);
      });
    } else {
      socket.destroy();
    }
  });

  wss.on("connection", async (ws, request) => {
    console.log("[PROXY] Client WebSocket connected.");
    let session: any = null;

    try {
      const url = new URL(request.url || "", `http://${request.headers.host}`);
      const voice = url.searchParams.get("voice") || "Zephyr";
      const requestedModality = url.searchParams.get("modality") || "AUDIO";
      const systemInstruction = url.searchParams.get("systemInstruction") || 
        "You are an empathetic, lightning-fast audio voice assistant. Direct, natural, and friendly. Limit answers to extremely short conversational phrases.";

      // Select dynamic response modalities (AUDIO vs TEXT) based on client request
      const selectedModalities = requestedModality === "TEXT" ? [Modality.TEXT] : [Modality.AUDIO];

      // Fetch or instantiate AI
      const ai = getAi();

      console.log(`[PROXY] Initiating connection to Gemini Live with model: gemini-3.1-flash-live-preview representing voice: ${voice} (modality: ${requestedModality})`);
      
      session = await ai.live.connect({
        model: "gemini-3.1-flash-live-preview",
        config: {
          responseModalities: selectedModalities,
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } },
          },
          systemInstruction: systemInstruction,
          // Support live back-and-forth speech and visual parameters
          generationConfig: {
            responseModalities: selectedModalities,
            speechConfig: {
              voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } },
            },
          }
        },
        callbacks: {
          onmessage: (message: any) => {
            // Forward audio parts back to browser
            const parts = message.serverContent?.modelTurn?.parts;
            if (parts) {
              for (const part of parts) {
                if (part.inlineData?.data) {
                  ws.send(JSON.stringify({ audio: part.inlineData.data }));
                }
                if (part.text) {
                  ws.send(JSON.stringify({ modelTranscript: part.text }));
                }
              }
            }

            // Interrupt (user spoke over model)
            if (message.serverContent?.interrupted) {
              ws.send(JSON.stringify({ interrupted: true }));
            }

            if (message.serverContent?.turnComplete) {
              ws.send(JSON.stringify({ turnComplete: true }));
            }
          }
        }
      });

      ws.on("message", async (data) => {
        try {
          const parsed = JSON.parse(data.toString());
          if (parsed.audio && session) {
            await session.sendRealtimeInput({
              audio: { data: parsed.audio, mimeType: "audio/pcm;rate=16000" }
            });
          }
          if (parsed.text && session) {
            session.sendClientContent({
              turns: [{
                role: "user",
                parts: [{ text: parsed.text }]
              }],
              turnComplete: true
            });
          }
        } catch (sendErr) {
          console.error("[PROXY] Error processing client packet:", sendErr);
        }
      });

    } catch (err: any) {
      console.error("[PROXY] Connection to Gemini Live failed:", err);
      ws.send(JSON.stringify({ error: err.message || "Could not spin up upstream Gemini Live context." }));
      ws.close();
      return;
    }

    ws.on("close", () => {
      console.log("[PROXY] Client WebSocket disconnected.");
      if (session) {
        session.close().catch((err: any) => console.error("[PROXY] Error in session.close():", err));
      }
    });
  });

  // API Check Status
  app.get("/api/health", (req, res) => {
    res.json({ live: true, hasKey: !!process.env.GEMINI_API_KEY });
  });

  // Client Assets mounting
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`[SERVER] Ready at http://0.0.0.0:${PORT}`);
  });
}

startServer().catch(console.error);
