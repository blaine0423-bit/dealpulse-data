/**
 * DealPulse Cloud AI Curator (Zero dependencies, Node 20+)
 * 1. Scrapes live signals from PTT Lifeismoney, PTT PC_Shopping, and Coolpc (原價屋)
 * 2. Calls Gemini 2.5 Flash WITH Google Search Grounding to verify today's real big deals
 *    across Taiwan e-commerce, convenience stores, supermarkets (incl. LOPIA), 3C, and dining.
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
    while ((m = re.exec(coolHtml)) !== null && seen.size < 10) {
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

  return signals.slice(0, 40);
}

async function curateWithGemini(apiKey, todayInfo, rawSignals) {
  const prompt = `你是台灣最專業的「省錢優惠總編輯」。今天是台灣時間 ${todayInfo.isoDate}（星期${todayInfo.weekday}）。

請結合「Google 即時搜尋」與下方我抓到的即時原始情報，整理出一份「今天（${todayInfo.isoDate}）確定有效，或未來 7 天內即將開始」的台灣大型精選優惠清單。

【必須涵蓋這 5 大分類，每類精選 3～6 筆真正有感的大優惠，總計 18～26 筆】
1. 電商網購（蝦皮購物、momo、PChome、酷澎 Coupang、博客來）
2. 超商（7-ELEVEN、全家、萊爾富、OK）
3. 超市量販（全聯、家樂福、好市多 Costco、LOPIA 樂比亞）
4. 3C硬體（原價屋、欣亞數位、蝦皮/Momo 3C 大促）
5. 餐飲咖啡（星巴克買一送一、麥當勞、肯德基優惠代碼、必勝客優惠代碼、漢堡王）

【嚴格品質紅線 — 務必遵守】
- 絕對禁止收錄「已經過期（endDate 早於 ${todayInfo.isoDate}）」的舊活動！
- 絕對禁止收錄小額廢文（例如：簽到送 5 蝦幣、開寶箱、49 元小東西、捐血、動物園、油價、產業分析新聞、八卦）。
- 同品牌重複的咖啡買一送一活動請「合併成 1 筆最清楚的總整理卡片」，不要出現 5 筆重複的 7-11 咖啡！
- 每筆都要寫清楚「summary」（35 字以內白話重點＋使用門檻防雷，例如：需於 App 領券、限週一、滿 $999 折 $100）。
- 若有確定的優惠碼／肯德基或必勝客 5 碼代碼，務必放進 "codes" 陣列（不確定就留空陣列 []，絕不瞎編！）。
- "domains" 填入適用網站主網域陣列，例如 ["shopee.tw"]、["momoshop.com.tw"]、["coolpc.com.tw"]、["kfcclub.com.tw"]，方便外掛在用戶逛該網站時自動置頂提醒。
- "tone" 只能是 "hot"（買一送一/5折/0元送/大促）、"gold"（折扣碼/回饋/會員日）、"blue"（免運/3C官方促銷）。
- "badge" 限 2～6 個中文字的吸睛大標籤（例如："買一送一"、"買12送6"、"85折券"、"0元送"、"滿額現折"、"29號肉之日"）。

【下方為今日即時抓取的 PTT 省錢版與原價屋原始情報，請篩選有價值的納入】
${JSON.stringify(rawSignals, null, 0)}

請只輸出「純 JSON 陣列」（不要加任何解釋文字或 markdown 標記），每個元素格式如下：
[
  {
    "brand": "7-ELEVEN",
    "domains": ["7-11.com.tw"],
    "category": "超商",
    "badge": "買一送一",
    "tone": "hot",
    "title": "精簡有力標題（28字內）",
    "summary": "一句話重點與門檻說明（40字內）",
    "codes": [],
    "startDate": "YYYY-MM-DD",
    "endDate": "YYYY-MM-DD",
    "url": "https://...",
    "source": "官方活動 / PTT省錢版 / 原價屋官網",
    "score": 90
  }
]`;

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
  const resp = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      tools: [{ google_search: {} }],
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: 8192
      }
    })
  });

  if (!resp.ok) {
    const errTxt = await resp.text();
    throw new Error(`Gemini API HTTP ${resp.status}: ${errTxt.slice(0, 300)}`);
  }

  const data = await resp.json();
  const rawText = (data?.candidates?.[0]?.content?.parts || [])
    .map((p) => p.text || "")
    .join("\n")
    .trim();

  // Extract JSON array safely even if wrapped in ```json ... ```
  const start = rawText.indexOf("[");
  const end = rawText.lastIndexOf("]");
  if (start === -1 || end <= start) {
    throw new Error("Gemini did not return a JSON array: " + rawText.slice(0, 200));
  }
  return JSON.parse(rawText.slice(start, end + 1));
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
    // Hard-drop expired deals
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
      source: String(d.source || "AI查證整理").slice(0, 24),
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
  console.log(`[DealPulse Cloud] Gathered ${rawSignals.length} raw signals from PTT + Coolpc.`);

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.error("ERROR: GEMINI_API_KEY is not set!");
    process.exit(1);
  }

  const aiList = await curateWithGemini(apiKey, todayInfo, rawSignals);
  const cleanDeals = sanitizeDeals(aiList, todayInfo.isoDate);
  console.log(`[DealPulse Cloud] Validated ${cleanDeals.length} clean active/upcoming deals.`);

  if (cleanDeals.length < 5) {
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
