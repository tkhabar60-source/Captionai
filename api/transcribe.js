export const config = { api: { bodyParser: { sizeLimit: "4mb" } } };
export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed." });
  const key = process.env.GEMINI_API_KEY;
  if (!key) return res.status(500).json({ error: "GEMINI_API_KEY is missing from Vercel Environment Variables." });
  try {
    const { audioBase64, language = "auto", mode = "verbatim" } = req.body || {};
    if (!audioBase64 || typeof audioBase64 !== "string") return res.status(400).json({ error: "Audio data is missing." });
    if (audioBase64.length > 3800000) return res.status(413).json({ error: "Audio is too large for this short-video test." });
    const lang = {
      auto: "Detect the spoken language automatically and preserve natural code-switching.",
      hi: "Write speech in Hindi using Devanagari. Keep English proper nouns where appropriate.",
      en: "Write speech in English.",
      hinglish: "Write Hindi speech in Roman letters (Hinglish), naturally retaining English words. Do not use Devanagari for Hindi words."
    }[language] || "Detect the spoken language automatically.";
    const style = mode === "clean" ? "Use readable punctuation and remove only obvious non-meaningful filler sounds. Do not summarize or rewrite." : "Transcribe verbatim, preserving repetitions and audible filler words.";
    const prompt = `You are a careful subtitle transcription engine. Transcribe the supplied audio. ${lang} ${style}
Return ONLY valid JSON, no markdown, with this schema:
{"transcript":"full transcript","segments":[{"start":0.0,"end":2.4,"text":"spoken words"}]}
Split into short subtitle-sized segments, usually 2-7 seconds. start and end are approximate seconds from the beginning, increasing and non-overlapping. Do not invent speech. Mark unclear speech as [unclear].`;
    const upstream = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent:generateContent?key=${encodeURIComponent(key)}`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: "audio/wav", data: audioBase64 } }] }], generationConfig: { temperature: 0.1, responseMimeType: "application/json" } })
    });
    const payload = await upstream.json();
    if (!upstream.ok) return res.status(502).json({ error: payload?.error?.message || "Gemini API request failed. Check model access and API key." });
    const raw = payload?.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("").trim();
    if (!raw) return res.status(502).json({ error: "The AI returned an empty transcription." });
    let parsed; try { parsed = JSON.parse(raw); } catch { return res.status(502).json({ error: "The AI response was not valid JSON. Try again." }); }
    const segments = Array.isArray(parsed.segments) ? parsed.segments.filter(s => typeof s.text === "string" && Number.isFinite(Number(s.start)) && Number.isFinite(Number(s.end))).map(s => ({ start: Math.max(0, Number(s.start)), end: Math.max(Number(s.start) + .1, Number(s.end)), text: s.text.trim() })) : [];
    return res.status(200).json({ transcript: String(parsed.transcript || segments.map(s => s.text).join(" ")), segments });
  } catch (e) { return res.status(500).json({ error: e.message || "Unexpected server error." }); }
}
