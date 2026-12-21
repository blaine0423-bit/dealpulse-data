/**
 * DealPulse Cloud AI Curator v2.1 (Zero dependencies, Node 20+)
 * 1. Scrapes live signals from PTT Lifeismoney, Coolpc (原價屋), and Taiwan Deal News RSS
 * 2. Calls Gemini 2.5 Flash (with Google Search Grounding + thinkingBudget: 0) with automatic fallback
 * 3. Deduplicates, drops expired/trivial noise, validates schema, and writes docs/deals.json.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_FILE = path.join(__dirname, "..", "docs", "deals.json");

function getTaiwanDateInfo() {
  const now = new Date();
  const tw = new Date(now.getTime() + 8 * 3600 * 1000);
  const y = tw.getUTCFullYear();
  const m = String(tw.getUTCMonth() + 1).padStart(2, "0");
  const d = String(tw.getUTCDate()).padStart(2, "0");
  const weekdays = ["日", "一", "二", "三", "四", "五", "六"];
  return {
    isoDate: `${y}-${m}-${d}`,
    weekday: weekdays[tw.getUTCDay()],
    isoTimestamp: `${y}-${m}-${d}T${String(tw.getUTCHours()).padStart(2, "0")}:${String(tw.getUTCMinutes()).padStart(2, "0")}:00+08:00`
  };
}

function decodeHtml(s) {
  return String(s || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

async function fetchText(url, timeoutMs = 10000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" }, signal: ac.signal });
    if (!r.ok) return "";
    return await r.text();
  } catch {
    return "";
  } finally {
    clearTimeout(t);
  }
}

async function gatherRawSignals() {
  const signals = [];

  // 1. PTT Lifeismoney (latest 2 pages)
  let pttUrl = "https://www.ptt.cc/bbs/Lifeismoney/index.html";
  for (let p = 0; p < 2 && pttUrl; p++) {
    const html = await fetchText(pttUrl);
    if (!html) break;
    for (const blk of html.split('<div class="r-ent">').slice(1)) {
      const m = blk.match(/<div class="title">[\s\S]*?<a href="([^"]+)">([^<]+)<\/a>/);
      if (!m) continue;
      const title = decodeHtml(m[2]);
      if (!/^\[情報\]/.test(title) || /重複待刪|已結束|開寶箱|簽到|集章|動物園|捐血|油價/.test(title)) continue;
      const nrec = blk.match(/<div class="nrec">(?:<span[^>]*>([^<]+)<\/span>)?<\/div>/)?.[1] || "";
      signals.push({
        source: "PTT省錢版",
        heat: nrec,
        title: title.replace(/^\[情報\]\s*/, ""),
        url: `https://www.ptt.cc${m[1]}`
      });
    }
    const prev = html.match(/<a class="btn wide" href="(\/bbs\/Lifeismoney\/index\d+\.html)">&lsaquo; 上頁<\/a>/);
    pttUrl = prev ? `https://www.ptt.cc${prev[1]}` : null;
  }

  // 2. Coolpc (原價屋官網促銷)
  const coolHtml = await fetchText("https://www.coolpc.com.tw/tw/");
  if (coolHtml) {
    const re = /<h[23][^>]*>[\s\S]*?<a[^>]*href="([^"]+)"[^>]*>([^<]{5,120})<\/a>/gi;
    const seen = new Set();
    let m;
    while ((m = re.exec(coolHtml)) !== null && seen.size < 8) {
      const href = m[1];
      const title = decodeHtml(m[2]);
      if (seen.has(href)) continue;
      if (!/促銷|特價|限量|送|0\s*元|折|優惠|活動|下殺|搶購|組合/.test(title)) continue;
      seen.add(href);
      signals.push({
        source: "原價屋官網",
        heat: "官方",
        title,
        url: href.startsWith("http") ? href : `https://www.coolpc.com.tw${href}`
      });
    }
  }

  // 3. Google News Taiwan RSS (5-category coverage so AI has fresh verified headlines)
  const newsQueries = [
    "7-11 全家 買一送一 優惠",
    "全聯 家樂福 好市多 LOPIA 優惠 特價",
    "蝦皮 momo 酷澎 折價券 優惠碼",
    "星巴克 麥當勞 肯德基 必勝客 買一送一 優惠代碼"
  ];
  await Promise.all(
    newsQueries.map(async (q) => {
      const xml = await fetchText(
        `https://news.google.com/rss/search?q=${encodeURIComponent(q + " when:7d")}&hl=zh-TW&gl=TW&ceid=TW:zh-Hant`
      );
      if (!xml) return;
      const re = /<item>([\s\S]*?)<\/item>/g;
      let m;
      let n = 0;
      while ((m = re.exec(xml)) !== null && n < 5) {
        const t = m[1].match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/)?.[1];
        const l = m[1].match(/<link>([\s\S]*?)<\/link>/)?.[1];
        if (!t || !l) continue;
        signals.push({ source: "新聞快訊", heat: "", title: decodeHtml(t), url: l.trim() });
        n++;
      }
    })
  );

  return signals.slice(0, 55);
}

function parseJsonArraySafely(rawText) {
  let cleaned = String(rawText || "").trim();
  cleaned = cleaned.replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/\s*```$/i, "").trim();
  const start = cleaned.indexOf("[");
  const end = cleaned.lastIndexOf("]");
  if (start === -1 || end <= start) {
    throw new Error("No JSON array found in response: " + cleaned.slice(0, 240));
  }
  let slice = cleaned.slice(start, end + 1);
  // Remove trailing commas before ] or }
  slice = slice.replace(/,\s*([\]}])/g, "$1");
  return JSON.parse(slice);
}

async function callGeminiOnce(apiKey, model, prompt, useSearch) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const body = {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.2,
      maxOutputTokens: 12000
    }
  };
  if (model.includes("2.5")) {
    body.generationConfig.thinkingConfig = { thinkingBudget: 0 };
  }
  if (useSearch) {
    body.tools = [{ google_search: {} }];
  } else {
    body.generationConfig.responseMimeType = "application/json";
  }

  const resp = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });

  if (!resp.ok) {
    const errTxt = await resp.text();
    throw new Error(`${model} (search=${useSearch}) HTTP ${resp.status}: ${errTxt.slice(0, 300)}`);
  }

  const data = await resp.json();
  const rawText = (data?.candidates?.[0]?.content?.parts || [])
    .map((p) => p.text || "")
    .join("\n")
    .trim();
  if (!rawText) {
    throw new Error(`${model} returned empty text (finishReason=${data?.candidates?.[0]?.finishReason})`);
  }
  return parseJsonArraySafely(rawText);
}

async function curateWithGemini(apiKey, todayInfo, rawSignals) {
  const prompt = `你是台灣最專業的「省錢優惠總編輯」。今天是台灣時間 ${todayInfo.isoDate}（星期${todayInfo.weekday}）。

請結合「即時資訊」與下方我抓到的原始情報，整理出一份「今天（${todayInfo.isoDate}）確定有效，或未來 7 天內即將開始」的台灣大型精選優惠清單。

【必須涵蓋這 5 大分類，每類精選 3～5 筆真正有感的大優惠，總計 16～24 筆】
1. 電商網購（蝦皮購物、momo、PChome、酷澎 Coupang）
2. 超商（7-ELEVEN、全家、萊爾富）
3. 超市量販（全聯、家樂福、好市多 Costco、LOPIA 樂比亞）
4. 3C硬體（原價屋、欣亞數位、3C 大促）
5. 餐飲咖啡（星巴克買一送一、麥當勞、肯德基、必勝客）

【嚴格品質紅線】
- 絕不收錄已經過期（endDate 早於 ${todayInfo.isoDate}）的舊活動。
- 絕不收錄小額廢文（簽到、5 蝦幣、開寶箱、捐血、動物園、油價、產業分析新聞、八卦）。
- 同品牌重複的咖啡買一送一請合併成 1 筆總整理卡片。
- "summary" 寫 35 字以內白話重點與使用門檻（例如：需於 App 領券、滿 $999 折 $100）。
- "codes" 放確定的優惠碼／5 碼代碼（不確定就放 []，絕不瞎編）。
- "domains" 放主網域陣列（如 ["shopee.tw"]、["coolpc.com.tw"]、["momoshop.com.tw"]）。
- "tone" 只能是 "hot"、"gold"、"blue"。
- "badge" 限 2～6 個中文字（如 "買一送一"、"買12送6"、"85折券"、"0元送"、"滿額現折"）。

【今日即時原始情報】
${JSON.stringify(rawSignals)}

請「只輸出純 JSON 陣列」，不要加任何說明文字：
[{"brand":"7-ELEVEN","domains":["7-11.com.tw"],"category":"超商","badge":"買一送一","tone":"hot","title":"標題28字內","summary":"一句話重點與門檻","codes":[],"startDate":"${todayInfo.isoDate}","endDate":"YYYY-MM-DD","url":"https://...","source":"官方活動 / PTT省錢版 / 原價屋官網","score":90}]`;

  const attempts = [
    { model: "gemini-2.5-flash", useSearch: true },
    { model: "gemini-2.5-flash", useSearch: false },
    { model: "gemini-2.0-flash", useSearch: false }
  ];

  let lastErr;
  for (const att of attempts) {
    try {
      console.log(`[DealPulse Cloud] Trying ${att.model} (google_search=${att.useSearch})...`);
      const list = await callGeminiOnce(apiKey, att.model, prompt, att.useSearch);
      console.log(`[DealPulse Cloud] Success with ${att.model} (google_search=${att.useSearch}) -> ${list.length} raw items`);
      return list;
    } catch (e) {
      console.warn(`[DealPulse Cloud] Attempt failed: ${e.message}`);
      lastErr = e;
    }
  }
  throw lastErr || new Error("All Gemini attempts failed");
}

function sanitizeDeals(rawList, todayIso) {
  const validCats = new Set(["電商網購", "超商", "超市量販", "3C硬體", "餐飲咖啡"]);
  const validTones = new Set(["hot", "gold", "blue", "neutral"]);
  const seen = new Set();
  const out = [];

  for (let i = 0; i < rawList.length; i++) {
    const d = rawList[i];
    if (!d || !d.title || !d.brand) continue;
    const endDate = typeof d.endDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d.endDate) ? d.endDate : "";
    const startDate = typeof d.startDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d.startDate) ? d.startDate : todayIso;
    if (endDate && endDate < todayIso) continue;

    const key = `${d.brand}|${String(d.title).slice(0, 14)}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const url = typeof d.url === "string" && /^https?:\/\//i.test(d.url) ? d.url : "https://www.ptt.cc/bbs/Lifeismoney/index.html";
    out.push({
      id: `ai_${todayIso.replace(/-/g, "")}_${i}`,
      brand: String(d.brand).slice(0, 20),
      domains: Array.isArray(d.domains) ? d.domains.map((x) => String(x).toLowerCase()).slice(0, 4) : [],
      category: validCats.has(d.category) ? d.category : "電商網購",
      badge: String(d.badge || "限時優惠").slice(0, 10),
      tone: validTones.has(d.tone) ? d.tone : "hot",
      title: String(d.title).trim().slice(0, 80),
      summary: String(d.summary || "").trim().slice(0, 120),
      codes: Array.isArray(d.codes) ? d.codes.map((c) => String(c).trim()).filter(Boolean).slice(0, 5) : [],
      startDate,
      endDate,
      url,
      source: String(d.source || "AI精選整理").slice(0, 24),
      score: Number.isFinite(Number(d.score)) ? Number(d.score) : 70
    });
  }

  out.sort((a, b) => b.score - a.score);
  return out;
}

async function main() {
  const todayInfo = getTaiwanDateInfo();
  console.log(`[DealPulse Cloud] Running for ${todayInfo.isoDate} (週${todayInfo.weekday})...`);
  const rawSignals = await gatherRawSignals();
  console.log(`[DealPulse Cloud] Gathered ${rawSignals.length} raw signals (PTT + Coolpc + News RSS).`);

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.error("ERROR: GEMINI_API_KEY is not set!");
    process.exit(1);
  }

  const aiList = await curateWithGemini(apiKey, todayInfo, rawSignals);
  const cleanDeals = sanitizeDeals(aiList, todayInfo.isoDate);
  console.log(`[DealPulse Cloud] Validated ${cleanDeals.length} clean active/upcoming deals.`);

  if (cleanDeals.length < 3) {
    throw new Error(`Too few valid deals (${cleanDeals.length}); refusing to overwrite docs/deals.json`);
  }

  const payload = {
    schemaVersion: 2,
    updatedAt: todayInfo.isoTimestamp,
    dateStr: todayInfo.isoDate,
    count: cleanDeals.length,
    deals: cleanDeals
  };

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(payload, null, 2), "utf8");
  console.log(`[DealPulse Cloud] Wrote ${OUT_FILE} successfully!`);
}

main().catch((err) => {
  console.error("[DealPulse Cloud] FATAL:", err.message);
  process.exit(1);
});
