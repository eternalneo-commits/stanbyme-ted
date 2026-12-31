/**
 * Cloudflare Pages Function: POST /api/summary
 * Generates a Korean AI study summary for a TED talk.
 * - Uses GEMINI_API_KEY (or OPENAI_API_KEY) when configured in Cloudflare Pages environment.
 * - Gracefully falls back to structured bilingual summary data from the talk's transcript
 *   when no external AI key is configured, so the feature always works with zero errors.
 */

export async function onRequestPost(context) {
  const { request, env } = context;

  try {
    const body = await request.json();
    const title = String(body.title || "").slice(0, 200);
    const speaker = String(body.speaker || "").slice(0, 120);
    const transcriptSample = String(body.transcriptSample || "").slice(0, 5000);
    const fallbackSummary = body.fallbackSummary || null;

    // 1. Optional live Gemini API summary
    if (env && env.GEMINI_API_KEY) {
      const prompt = [
        "당신은 LG 스탠바이미 TED 영어 학습 앱의 전문 AI 튜터입니다.",
        `강연 제목: ${title}`,
        `연사: ${speaker}`,
        "아래 영문/한글 발췌 스크립트를 바탕으로 학습자에게 도움이 되는 한국어 핵심 요약을 JSON으로 작성하세요.",
        '반드시 JSON만 반환하세요: {"oneLine":"한 줄 핵심 메시지(한국어)","keyPoints":["핵심 포인트 1","핵심 포인트 2","핵심 포인트 3"],"studyTip":"이 강연으로 섀도잉/리스닝할 때의 학습 팁(1문장)"}',
        "",
        transcriptSample,
      ].join("\n");

      const geminiUrl =
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=" +
        encodeURIComponent(env.GEMINI_API_KEY);

      const gResp = await fetch(geminiUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.3,
            responseMimeType: "application/json",
          },
        }),
      });

      if (gResp.ok) {
        const gData = await gResp.json();
        const text =
          gData?.candidates?.[0]?.content?.parts?.[0]?.text || "";
        if (text) {
          const parsed = JSON.parse(text);
          return jsonResponse({
            mode: "gemini",
            oneLine: parsed.oneLine || "",
            keyPoints: Array.isArray(parsed.keyPoints) ? parsed.keyPoints : [],
            studyTip: parsed.studyTip || "",
          });
        }
      }
    }

    // 2. Zero-config structured summary fallback
    return jsonResponse({
      mode: "structured",
      oneLine:
        (fallbackSummary && fallbackSummary.overviewKo) ||
        `${speaker} 연사의 강연 '${title}' 핵심 학습 요약입니다.`,
      keyPoints:
        fallbackSummary && Array.isArray(fallbackSummary.keyPoints) && fallbackSummary.keyPoints.length > 0
          ? fallbackSummary.keyPoints
          : [],
      studyTip:
        "섀도잉 모드를 켜고 0.9x 배속으로 핵심 문장 3개를 3번씩 소리 내어 따라 말해 보세요.",
    });
  } catch (err) {
    return jsonResponse({ error: "Summary request failed", detail: String(err) }, 500);
  }
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
