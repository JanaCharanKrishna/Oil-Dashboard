const TRANSMITTER_STREAM_URL = `${TRANSMITTER_URL}/api/stream`;
const TRANSMITTER_URL = process.env.TRANSMITTER_URL || "http://localhost:6000";

async function startTransmitterConsumer() {
  console.log("Connecting to RAW transmitter SSE:", TRANSMITTER_STREAM_URL);

  while (true) {
    try {
      const res = await fetch(TRANSMITTER_STREAM_URL, {
        headers: { Accept: "text/event-stream" },
      });

      if (!res.ok || !res.body) throw new Error(`Transmitter stream failed: ${res.status}`);

      const reader = res.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";

      let currentEvent = "message";
      let dataLines = [];

      const flush = () => {
        if (!dataLines.length) return;
        const dataStr = dataLines.join("\n");
        dataLines = [];

        let payload;
        try {
          payload = JSON.parse(dataStr);
        } catch {
          return;
        }

        if (currentEvent === "samples" && Array.isArray(payload)) {
          const enrichedBatch = payload.map(enrichPoint);
          bus.emit("samples", enrichedBatch);
        }
      };

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });

        let idx;
        while ((idx = buffer.indexOf("\n\n")) !== -1) {
          const chunk = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);

          currentEvent = "message";
          dataLines = [];

          const lines = chunk.split("\n");
          for (const line of lines) {
            const t = line.trim();
            if (t.startsWith("event:")) currentEvent = t.slice(6).trim() || "message";
            if (t.startsWith("data:")) dataLines.push(t.slice(5).trim());
          }

          flush();
        }
      }

      console.log("Transmitter disconnected. Reconnecting...");
    } catch (err) {
      console.log("Consumer error:", err.message);
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}