import axios, { type AxiosInstance } from "axios";
import { config } from "../config";

let _veniceClient: AxiosInstance | null = null;
let _cachedKey: string | null = null;

function getVeniceClient(): AxiosInstance {
  const apiKey = config.veniceApiKey; // lazy — only checked when inference is actually called
  if (!_veniceClient || _cachedKey !== apiKey) {
    _veniceClient = axios.create({
      baseURL: config.veniceBaseUrl,
      headers: {
        Authorization:  `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      timeout: 240_000,
    });
    _cachedKey = apiKey;
  }
  return _veniceClient;
}

export async function veniceChat(
  systemPrompt: string,
  userMessage: string,
  model = "llama-3.3-70b",
): Promise<string> {
  const client = getVeniceClient();
  const res = await client.post<{
    choices: Array<{ message: { content: string } }>;
  }>("/chat/completions", {
    model,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user",   content: userMessage  },
    ],
  });
  return res.data.choices[0].message.content.trim();
}
