/**
 * DealPulse Cloud AI & Official Visual Catalog Engine v3.0 (Zero dependencies, Node 20+)
 *
 * Combines:
 * 1. 全聯 PX Mart Official Scraper:
 *    - 當期集點/積分換購 (/campaign/point + /api/point-products) -> Full poster + EVERY gift photo & stamp/point price!
 *    - 當期生活誌 DM (/campaign/life-will) -> 買一送一大集合 / 本檔必買 / 抗漲專區 with product photos & prices!
 *    - 當期最新活動 (/campaign/latest) -> Official 1005x696 campaign sheets!
 * 2. 全家 FamilyMart Official Scraper (/Marketing/) -> Official event poster JPGs & links!
 * 3. 原價屋 Coolpc Official Scraper (/tw/) -> Official hardware promo poster JPGs & details!
 * 4. PTT Lifeismoney + PC_Shopping Deep Scraper -> High-push deals + embedded Imgur/official flyer images & codes!
 * 5. 4-Category Parallel Gemini AI Deep Curation -> 蝦皮/momo/酷澎, 7-11/萊爾富, 好市多/家樂福/LOPIA, 星巴克/麥當勞/肯德基/必勝客!
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_FILE = path.join(__dirname, "..", "docs", "deals.json");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36";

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
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      try { return String.fromCodePoint(parseInt(hex, 16)); } catch { return ""; }
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      try { return String.fromCodePoint(parseInt(dec, 10)); } catch { return ""; }
    })
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#215;/g, "×")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stripHtmlTags(html) {
  return decodeHtml(
    String(html || "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(?:p|li|div|h[1-6])>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

async function fetchText(url, timeoutMs = 12000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const r = await fetch(url, {
      headers: {
        "User-Agent": UA,
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,application/json,*/*;q=0.8",
        "Accept-Language": "zh-TW,zh;q=0.9,en-US;q=0.8,en;q=0.7"
      },
      signal: ac.signal
    });
    if (!r.ok) return "";
    return await r.text();
  } catch {
    return "";
  } finally {
    clearTimeout(t);
  }
}

async function fetchJson(url, timeoutMs = 12000) {
  const txt = await fetchText(url, timeoutMs);
  if (!txt) return null;
  try {
    return JSON.parse(txt);
  } catch {
    return null;
  }
}

function extractNextPageProps(html) {
  const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) return null;
  try {
    return JSON.parse(m[1])?.props?.pageProps || null;
  } catch {
    return null;
  }
}

// ============================================================================
// 1. 全聯福利中心 (PX Mart) — 集點換購贈品 + 當期買一送一 DM + 最新活動海報
// ============================================================================
async function scrapePxMart(todayIso) {
  const out = [];

  // A) 全聯當期集點 / 印花 / 福利點換購贈品 (Full poster + all gift items & images!)
  try {
    const ptHtml = await fetchText("https://www.pxmart.com.tw/campaign/point");
    const ptProps = extractNextPageProps(ptHtml);
    const campaigns = ptProps?.campaigns || [];

    for (const c of campaigns.slice(0, 8)) {
      const attr = c?.attributes || {};
      const title = attr.title;
      if (!title) continue;
      const closeDate = (attr.closeDate || "").slice(0, 10);
      if (closeDate && closeDate < todayIso) continue;
      const openDate = (attr.openDate || todayIso).slice(0, 10);
      const coverUrl = attr.listCover?.data?.attributes?.url || "";
      const pageUrl = `https://www.pxmart.com.tw/campaign/point/${encodeURIComponent(title)}`;

      let fullDesc = "";
      const images = coverUrl ? [coverUrl] : [];
      const items = [];

      const detHtml = await fetchText(pageUrl);
      const detProps = extractNextPageProps(detHtml);
      const modelAttr = detProps?.model?.attributes;
      if (modelAttr) {
        const descParts = [];
        if (modelAttr.description) descParts.push(stripHtmlTags(modelAttr.description));
        for (const comp of modelAttr.contents || []) {
          if (comp.__component === "content.paragraph" && (comp.title || comp.content)) {
            const pHead = comp.title ? `【${comp.title.trim()}】\n` : "";
            const pBody = stripHtmlTags(comp.content || "");
            if (pBody) descParts.push(`${pHead}${pBody}`);
          }
          // Extract any additional full-sheet images (excluding small_ / thumbnail_ variants)
          const rawJson = JSON.stringify(comp);
          for (const im of rawJson.matchAll(/https?:\/\/www\.pxmart\.com\.tw\/Api\/Images\/uploads\/([^\s"'\\]+\.(?:webp|jpg|jpeg|png))/gi)) {
            if (/^(?:small_|thumbnail_)/i.test(im[1])) continue;
            if (!images.includes(im[0])) images.push(im[0]);
          }
          // Fetch every single redemption gift item & photo via /api/point-products!
          if (comp.__component === "content.point-relation" && comp.relation?.data?.id) {
            const relId = comp.relation.data.id;
            const prodJson = await fetchJson(`https://www.pxmart.com.tw/api/point-products?id=${relId}`);
            for (const p of (prodJson?.data || []).slice(0, 24)) {
              const promos = (p.promotionTag || []).map((x) => x.title).filter(Boolean).join(" ／ ");
              items.push({
                name: String(p.name || "").replace(/\s+/g, " ").trim(),
                sub: p.tag || "",
                price: promos || p.priceRemarks || "集點換購",
                image: p.hasPicture && p.code ? `https://www.pxmart.com.tw/Api/Images/Goods/${p.code}.png` : ""
              });
            }
          }
        }
        fullDesc = descParts.join("\n\n").slice(0, 900);
      }

      out.push({
        brand: "全聯福利中心",
        domains: ["pxmart.com.tw"],
        category: "超市量販",
        badge: "集點換購",
        tone: "gold",
        title: `全聯集點換購｜${title}（共 ${items.length || "多"} 款贈品）`,
        summary: (fullDesc.split("\n")[1] || fullDesc.split("\n")[0] || `全聯當期印花／福利點加價換購活動，點擊查看整張活動圖與全部換購贈品明細。`).slice(0, 110),
        detailText: fullDesc,
        coverImage: images[0] || "",
        images: images.slice(0, 8),
        items,
        codes: [],
        startDate: openDate,
        endDate: closeDate,
        url: pageUrl,
        source: "全聯官網集點",
        score: 93
      });
    }
  } catch (e) {
    console.warn("[PXMart Point] err:", e.message);
  }

  // B) 全聯生活誌當期 DM（買一送一大集合 / 憑卡買一送一 / 本檔必買 / 抗漲專區 / 卡友特惠價 / 天天省更多）
  try {
    const lwHtml = await fetchText("https://www.pxmart.com.tw/campaign/life-will");
    const lwProps = extractNextPageProps(lwHtml);
    const lwType = lwProps?.type || "best-buy";
    const pCats = (lwProps?.parentCategories || []).filter((c) => c.id > 0 && c.attributes?.name);

    for (const pc of pCats.slice(0, 6)) {
      const catName = pc.attributes.name;
      const pageUrl = `https://www.pxmart.com.tw/campaign/life-will/${encodeURIComponent(lwType)}/${encodeURIComponent(catName)}`;
      const subHtml = await fetchText(pageUrl);
      const subProps = extractNextPageProps(subHtml);
      const firstProd = subProps?.categories?.[0]?.group?.[0];
      const sDate = (pc.attributes.startDate || firstProd?.startDate || todayIso).slice(0, 10);
      const eDate = (pc.attributes.endDate || firstProd?.endDate || "").slice(0, 10);
      if (eDate && eDate < todayIso) continue;

      const kvUrl = pc.attributes?.keyVisual?.desktop?.data?.attributes?.url || "";
      const images = kvUrl ? [kvUrl] : [];
      if (pc.attributes?.paragraph) {
        for (const im of pc.attributes.paragraph.matchAll(/src=["'](https?:\/\/[^"']+)["']/gi)) {
          if (!images.includes(im[1])) images.push(im[1]);
        }
      }

      const items = [];
      for (const grpCat of subProps?.categories || []) {
        for (const prod of (grpCat.group || []).slice(0, 4)) {
          if (items.length >= 24) break;
          const unitPrice = prod.priceRemarks && prod.price ? `${prod.priceRemarks}$${prod.price}` : prod.price ? `$${prod.price}` : "";
          const pTxt = [prod.promotionTag, unitPrice].filter(Boolean).join(" · ");
          items.push({
            name: prod.name || "",
            sub: grpCat.category || "",
            price: pTxt.replace(/\s+/g, " ").trim(),
            image: prod.hasPicture && prod.code ? `https://www.pxmart.com.tw/Api/Images/Goods/${prod.code}.png` : ""
          });
        }
      }
      if (items.length === 0 && images.length === 0) continue;
      if (!images[0] && items[0]?.image) images.push(items[0].image);

      const isBogo = /買一送一/.test(catName);
      out.push({
        brand: "全聯福利中心",
        domains: ["pxmart.com.tw"],
        category: "超市量販",
        badge: isBogo ? "買一送一" : catName.slice(0, 6),
        tone: isBogo ? "hot" : "gold",
        title: items.length > 0 ? `全聯當期DM｜${catName}（精選 ${items.length} 款特價品圖鑑）` : `全聯當期DM｜${catName}`,
        summary: `檔期 ${sDate || "即日起"}～${eDate || "當期"}，內含全聯官方 DM 商品圖與特價明細，點開即可直接瀏覽比價。`,
        detailText: `全聯福利中心《${catName}》官方線上 DM 精選商品一覽（檔期 ${sDate} ～ ${eDate}，實際價格與庫存以門市現場為準）：`,
        coverImage: images[0] || "",
        images: images.slice(0, 6),
        items,
        codes: [],
        startDate: sDate,
        endDate: eDate,
        url: pageUrl,
        source: "全聯官方DM",
        score: catName.includes("買一送一大集合") ? 96 : isBogo ? 94 : 88
      });
    }
  } catch (e) {
    console.warn("[PXMart DM] err:", e.message);
  }

  // C) 全聯最新重點活動海報 (/campaign/latest Active Top 8 with full detail rules)
  try {
    const latHtml = await fetchText("https://www.pxmart.com.tw/campaign/latest");
    const latProps = extractNextPageProps(latHtml);
    const activeLat = (latProps?.campaigns || [])
      .filter((c) => {
        const a = c?.attributes || {};
        const cd = (a.closeDate || "").slice(0, 10);
        if (!a.title || /發票開獎|中獎號碼|停業|門市調整|防詐|反詐騙|公益|徵才|聲明|道歉/.test(a.title)) return false;
        return (!cd || cd >= todayIso) && a.listCover?.data?.attributes?.url;
      })
      .slice(0, 8);

    await Promise.all(
      activeLat.map(async (c) => {
        const a = c.attributes;
        const closeDate = (a.closeDate || "").slice(0, 10);
        const openDate = (a.openDate || todayIso).slice(0, 10);
        const cover = a.listCover.data.attributes.url;
        const pageUrl = `https://www.pxmart.com.tw/campaign/latest/${encodeURIComponent(a.title)}`;
        const images = [cover];
        let detailText = "";

        const detHtml = await fetchText(pageUrl);
        const detModel = extractNextPageProps(detHtml)?.model?.attributes;
        if (detModel) {
          const parts = [];
          if (detModel.description) parts.push(stripHtmlTags(detModel.description));
          for (const comp of detModel.contents || []) {
            if (comp.__component === "content.paragraph" && (comp.title || comp.content)) {
              const pHead = comp.title ? `【${comp.title.trim()}】\n` : "";
              const pBody = stripHtmlTags(comp.content || "");
              if (pBody) parts.push(`${pHead}${pBody}`);
            }
            for (const im of JSON.stringify(comp).matchAll(/https?:\/\/www\.pxmart\.com\.tw\/Api\/Images\/uploads\/([^\s"'\\]+\.(?:webp|jpg|jpeg|png))/gi)) {
              if (/^(?:small_|thumbnail_)/i.test(im[1])) continue;
              if (!images.includes(im[0])) images.push(im[0]);
            }
          }
          detailText = parts.join("\n\n").slice(0, 900);
        }

        out.push({
          brand: "全聯福利中心",
          domains: ["pxmart.com.tw"],
          category: "超市量販",
          badge: "全聯活動",
          tone: "gold",
          title: `全聯活動｜${a.title}`,
          summary: (detailText.split("\n").find((l) => l.length > 10 && !l.startsWith("【")) || `活動期間 ${openDate} ～ ${closeDate}，點擊查看官方完整活動海報與辦法。`).slice(0, 110),
          detailText,
          coverImage: cover,
          images: images.slice(0, 6),
          items: [],
          codes: [],
          startDate: openDate,
          endDate: closeDate,
          url: pageUrl,
          source: "全聯官網",
          score: 84
        });
      })
    );
  } catch (e) {
    console.warn("[PXMart Latest] err:", e.message);
  }

  return out;
}

// ============================================================================
// 2. 全家 FamilyMart 官網行銷活動（含官方活動海報圖）
// ============================================================================
async function scrapeFamilyMart(todayIso) {
  const out = [];
  try {
    const html = await fetchText("https://www.family.com.tw/Marketing/");
    const re = /<a[^>]*href=["']([^"']+)["'][^>]*>[\s\S]{0,400}?<img[^>]*src=["']([^"']*Content\/Pic\/[^"']+)["'][^>]*alt=["']([^"']*)["']/gi;
    const seen = new Set();
    let m;
    while ((m = re.exec(html)) !== null && out.length < 10) {
      let href = decodeHtml(m[1]).trim();
      let img = decodeHtml(m[2]).trim();
      if (/line\.me\/|RedirectApp|itunes\.apple|play\.google/i.test(href)) continue;
      const rawAlt = decodeHtml(m[3]).replace(/^\d+_\d+_/, "").replace(/_/g, " · ").trim();
      if (!rawAlt || seen.has(rawAlt)) continue;
      seen.add(rawAlt);
      if (href.startsWith("/")) href = `https://www.family.com.tw${href}`;
      if (img.startsWith("/")) img = `https://www.family.com.tw${img}`;
      href = encodeURI(href);
      img = encodeURI(img);
      if (!/^https?:\/\//i.test(href)) continue;

      const isPoints = /兌點|集點|積分|點數/.test(rawAlt);
      const isBogo = /買一送一|買1送1|康康|好咖|囤貨/.test(rawAlt);
      out.push({
        brand: "全家 FamilyMart",
        domains: ["family.com.tw"],
        category: "超商",
        badge: isPoints ? "集點兌換" : isBogo ? "限時特惠" : "全家活動",
        tone: isBogo ? "hot" : isPoints ? "gold" : "blue",
        title: `全家｜${rawAlt}`,
        summary: "全家便利商店官方當期重點行銷／兌點活動，點開可直接檢視官方海報圖與前往活動頁。",
        detailText: "",
        coverImage: img,
        images: [img],
        items: [],
        codes: [],
        startDate: todayIso,
        endDate: "",
        url: href,
        source: "全家官網",
        score: isBogo || isPoints ? 87 : 78
      });
    }
  } catch (e) {
    console.warn("[FamilyMart] err:", e.message);
  }
  return out;
}

// ============================================================================
// 3. 原價屋 Coolpc 官網促銷（含高清活動大海報圖）
// ============================================================================
async function scrapeCoolpc(todayIso) {
  const out = [];
  try {
    const html = await fetchText("https://www.coolpc.com.tw/tw/");
    const articles = html.split(/<article/i).slice(1, 25);
    const seen = new Set();
    for (const art of articles) {
      if (out.length >= 10) break;
      const linkM = art.match(/<a[^>]*href=["']([^"']+)["'][^>]*title=["']([^"']{5,140})["']/i);
      if (!linkM) continue;
      let href = linkM[1];
      const title = decodeHtml(linkM[2]);
      if (seen.has(href)) continue;
      if (/^【開箱】/.test(title) && !/送|促銷|特價|限量|折|0\s*元/.test(title)) continue;
      if (!/促銷|特價|限量|送|0\s*元|折|優惠|活動|下殺|搶購|組合|商城/.test(title)) continue;
      seen.add(href);

      const imgM = art.match(/src=["']([^"']*wp-content\/uploads\/[^"']+)["']/i);
      let img = imgM ? imgM[1] : "";
      if (img.startsWith("/")) img = `https://www.coolpc.com.tw${img}`;
      if (href.startsWith("/")) href = `https://www.coolpc.com.tw${href}`;

      const badge = /0\s*元送|直接送/.test(title) ? "0元加碼送" : /送/.test(title) ? "買就送好禮" : "原價屋促銷";
      out.push({
        brand: "原價屋 Coolpc",
        domains: ["coolpc.com.tw"],
        category: "3C硬體",
        badge,
        tone: /0\s*元/.test(title) ? "hot" : "blue",
        title,
        summary: "原價屋官方限量硬體促銷／贈品活動，點開可放大查看完整促銷海報與型號規格。",
        detailText: "",
        coverImage: img,
        images: img ? [img] : [],
        items: [],
        codes: [],
        startDate: todayIso,
        endDate: "",
        url: href,
        source: "原價屋官網",
        score: 86
      });
    }
  } catch (e) {
    console.warn("[Coolpc] err:", e.message);
  }
  return out;
}

// ============================================================================
// 3B. 星巴克 Starbucks 官網活動（含官方活動海報 JPG 與日期）
// ============================================================================
async function scrapeStarbucks(todayIso) {
  const out = [];
  try {
    const html = await fetchText("https://www.starbucks.com.tw/stores/allevent.jspx");
    const re = /<a[^>]*href=["']([^"']*show\.jspx\?n=\d+[^"']*)["'][^>]*>([\s\S]{0,600}?)<\/a>/gi;
    const rawItems = [];
    const seen = new Set();
    let m;
    while ((m = re.exec(html)) !== null && rawItems.length < 8) {
      const href = m[1].startsWith("http") ? m[1] : `https://www.starbucks.com.tw/stores/${m[1].replace(/^\/+/, "")}`;
      if (seen.has(href)) continue;
      seen.add(href);
      const title = decodeHtml(m[2].replace(/<[^>]+>/g, " ")).trim();
      if (title.length < 4) continue;
      rawItems.push({ href, title });
    }

    await Promise.all(
      rawItems.map(async (item) => {
        const detHtml = await fetchText(item.href);
        const imgs = [...detHtml.matchAll(/(?:https?:\/\/www\.starbucks\.com\.tw)?\/objects\/images\/storeevent\/[^\s"'<>]+\.(?:jpg|jpeg|png|webp)/gi)]
          .map((x) => (x[0].startsWith("/") ? `https://www.starbucks.com.tw${x[0]}` : x[0]));
        const uniqImgs = Array.from(new Set(imgs)).slice(0, 4);
        const dateMatches = [...item.title.matchAll(/(\d{4})\/(\d{1,2})\/(\d{1,2})/g)];
        let startDate = todayIso;
        let endDate = "";
        if (dateMatches.length >= 1) {
          const d1 = dateMatches[0];
          startDate = `${d1[1]}-${d1[2].padStart(2, "0")}-${d1[3].padStart(2, "0")}`;
          const last = dateMatches[dateMatches.length - 1];
          endDate = `${last[1]}-${last[2].padStart(2, "0")}-${last[3].padStart(2, "0")}`;
        }
        if (endDate && endDate < todayIso) return;
        const cleanTitle = item.title.replace(/\s*\d{4}\/\d{1,2}\/\d{1,2}.*$/, "").trim() || item.title;
        const isBogo = /買一送一|分享日|好友分享/.test(cleanTitle);
        out.push({
          brand: "星巴克",
          domains: ["starbucks.com.tw"],
          category: "餐飲咖啡",
          badge: isBogo ? "買一送一" : "星巴克活動",
          tone: isBogo ? "hot" : "gold",
          title: `星巴克｜${cleanTitle}`,
          summary: `${item.title.slice(0, 100)}`,
          detailText: stripHtmlTags(detHtml.match(/<div[^>]*class=["'][^"']*content[^"']*["'][^>]*>([\s\S]{20,2000}?)<\/div>/i)?.[1] || item.title).slice(0, 700),
          coverImage: uniqImgs[0] || "",
          images: uniqImgs,
          items: [],
          codes: [],
          startDate,
          endDate,
          url: item.href,
          source: "星巴克官網",
          score: isBogo ? 95 : 83
        });
      })
    );
  } catch (e) {
    console.warn("[Starbucks] err:", e.message);
  }
  return out;
}

// ============================================================================
// 3C. 麥當勞 McDonald's 台灣官網當期全系列活動（逐頁直抓 9 大活動高清海報＋精準深層連結）
// ============================================================================
async function scrapeMcDonalds(todayIso) {
  const out = [];
  const base = "https://www.mcdonalds.com";
  try {
    const html = await fetchText(`${base}/tw/zh-tw/whats-hot.html`, 12000);
    const skipRe = /Birthdayparty|WinterCamp|EcoBag|B2B-Voucher|cx-survey|fun-mcdonalds|happy-meal/i;
    const paths = Array.from(
      new Set([...html.matchAll(/href=["'](\/tw\/zh-tw\/whats-hot\/[^"'#?]+\.html)["']/gi)].map((m) => m[1]))
    )
      .filter((p) => !skipRe.test(p))
      .slice(0, 9);

    const pages = await Promise.all(
      paths.map(async (p) => {
        const u = `${base}${p}`;
        const h = await fetchText(u, 10000);
        if (!h) return null;
        const rawTitle =
          h.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
          h.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] ||
          "";
        const title = decodeHtml(rawTitle)
          .replace(/\s*[|｜]\s*麥當\s*勞.*$/i, "")
          .replace(/\s*[|｜]\s*McDonald.*$/i, "")
          .trim();
        const rawDesc =
          h.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
          h.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
          "";
        const desc = decodeHtml(rawDesc).replace(/^Description[:：]\s*/i, "").trim();
        const ogImg = h.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)?.[1] || "";
        const heroImg =
          h.match(/(\/content\/dam\/sites\/tw\/(?:carousel|whats-hot|featured-callout|publication|promotions)\/[^"'\s]+\.(?:jpg|jpeg|png|webp))/i)?.[1] ||
          "";
        const img =
          ogImg && !/FullMenuLogo|logo/i.test(ogImg)
            ? ogImg.startsWith("http")
              ? ogImg
              : `${base}${ogImg}`
            : heroImg
              ? `${base}${heroImg}`
              : "";
        if (!title || !img) return null;
        return { title, desc, img, u };
      })
    );

    for (const pg of pages) {
      if (!pg) continue;
      const isDeal = /1\+1|買A送B|甜心卡|得來速|\+\$10|\$50|\$69|買一送一|優惠/.test(pg.title + pg.desc);
      const badge = /1\+1/.test(pg.title)
        ? "1+1 $50起"
        : /甜心卡|買A送B/.test(pg.title)
          ? "買A送B"
          : /得來速/.test(pg.title)
            ? "+$10送點心"
            : /回歸/.test(pg.title)
              ? "人氣回歸"
              : "期間限定";
      out.push({
        brand: "麥當勞",
        domains: ["mcdonalds.com", "mcdonalds.com.tw"],
        category: "餐飲咖啡",
        badge,
        tone: isDeal ? "hot" : "gold",
        title: pg.title.startsWith("麥當勞") ? pg.title : `麥當勞｜${pg.title}`,
        summary: (pg.desc || "麥當勞台灣官方期間限定活動與優惠，點擊直達該活動官方說明頁。").slice(0, 120),
        detailText: `${pg.title}\n\n${pg.desc || "請點擊下方按鈕前往麥當勞台灣官方活動頁面查看完整品項與販售期間。"}`,
        coverImage: pg.img,
        images: [pg.img],
        items: [],
        codes: [],
        startDate: todayIso,
        endDate: "",
        url: pg.u,
        source: "麥當勞官網",
        score: isDeal ? 95 : 90
      });
    }
  } catch (e) {
    console.warn("[McDonalds] err:", e.message);
  }
  return out;
}

// ============================================================================
// 3D. 必勝客 PizzaHut 台灣官網促銷海報（官方 460px 活動圖）
// ============================================================================
async function scrapePizzaHut(todayIso) {
  const out = [];
  try {
    const html = await fetchText("https://www.pizzahut.com.tw/promotions/");
    const re = /<a[^>]*href=["']([^"']+)["'][^>]*>[\s\S]{0,600}?(https:\/\/img\.pizzahut\.com\.tw\/w460\/[^\s"']+\.jpg)[\s\S]{0,400}?class="pro-li-name">([^<]+)</gi;
    const seen = new Set();
    let m;
    while ((m = re.exec(html)) !== null && out.length < 8) {
      const title = decodeHtml(m[3]).trim();
      const img = m[2].trim();
      if (!title || seen.has(title)) continue;
      seen.add(title);
      const href = m[1].startsWith("http") ? m[1] : `https://www.pizzahut.com.tw/promotions/${m[1].replace(/^\/+/, "")}`;
      const isHot = /送大比薩|半價|買大送大|折|\$\d+/.test(title);
      out.push({
        brand: "必勝客",
        domains: ["pizzahut.com.tw"],
        category: "餐飲咖啡",
        badge: /送大比薩|買大送大/.test(title) ? "買大送大" : /半價/.test(title) ? "限時半價" : "必勝客特惠",
        tone: isHot ? "hot" : "gold",
        title: `必勝客｜${title}`,
        summary: "必勝客台灣官方當期主打比薩／套餐促銷海報，點開可放大看海報或直達官網訂購。",
        detailText: `必勝客官方主打優惠：${title}\n\n請點右上角「官方頁面」查看完整適用門市與訂購辦法。`,
        coverImage: img,
        images: [img],
        items: [],
        codes: [],
        startDate: todayIso,
        endDate: "",
        url: href,
        source: "必勝客官網",
        score: isHot ? 90 : 82
      });
    }
  } catch (e) {
    console.warn("[PizzaHut] err:", e.message);
  }
  return out;
}

// ============================================================================
// 3E. 漢堡王 BurgerKing 台灣官網「激省優惠券」整張官方大海報
// ============================================================================
async function scrapeBurgerKing(todayIso) {
  const out = [];
  try {
    const html = await fetchText("https://www.burgerking.com.tw/coupon");
    const m = html.match(/id=["']imgcoupon["'][^>]*src=["'](https?:\/\/[^"']+)["']/i) || html.match(/src=["'](https:\/\/burgerkingimage\.azureedge\.net\/picsave\/[^"']+)["']/i);
    if (m && m[1]) {
      out.push({
        brand: "漢堡王",
        domains: ["burgerking.com.tw"],
        category: "餐飲咖啡",
        badge: "整張優惠券",
        tone: "hot",
        title: "漢堡王｜當期官方「激省優惠券」整張完整大海報（買一送一／超值餐）",
        summary: "漢堡王官網同步更新之完整激省優惠券大海報，點開支援 250% 放大直接看全部品項與代碼！",
        detailText: "漢堡王台灣官方當期「激省優惠券」完整海報，內含買一送一、點心組、個人超省餐與雙人激省餐，點擊上方圖片可全螢幕放大查看所有優惠項目。",
        coverImage: m[1],
        images: [m[1]],
        items: [],
        codes: [],
        startDate: todayIso,
        endDate: "",
        url: "https://www.burgerking.com.tw/coupon",
        source: "漢堡王官網",
        score: 93
      });
    }
  } catch (e) {
    console.warn("[BurgerKing] err:", e.message);
  }
  return out;
}

// ============================================================================
// 3F. 好市多 Costco 台灣官網當期全量特惠（掃描全部分頁 300+ 商品 -> 去重爆款圖鑑 + 單品海報）
// ============================================================================
async function scrapeCostco(todayIso) {
  const out = [];
  try {
    // Fetch first 4 pages (up to 400 live Hot Buys) in parallel
    const pages = [0, 1, 2, 3];
    const results = await Promise.all(
      pages.map((pg) =>
        fetchJson(
          `https://www.costco.com.tw/rest/v2/taiwan/products/search?fields=FULL&pageSize=100&currentPage=${pg}&query=%3Arelevance%3AallCategories%3Ahot-buys&lang=zh_TW&curr=TWD`,
          12000
        )
      )
    );

    const rawProducts = results.flatMap((j) => (Array.isArray(j?.products) ? j.products : []));
    const seenVariant = new Set();
    const parsed = [];

    for (const p of rawProducts) {
      if (!p || !p.name) continue;
      const disc = Math.round(Number(p.discountPrice?.value) || 0);
      const price = Math.round(Number(p.price?.value) || 0);
      if (disc <= 0 || price <= 0) continue;

      // Deduplicate size/color/style variants (e.g. L號/XL號, 藤蔓款/葉子款, 150公分/180公分)
      const normKey = p.name
        .replace(/\b(?:XXL|XL|XS|S|M|L)號?\b/gi, "")
        .replace(/\d+(?:公分|片|入|抽|組|毫升|公克|公斤|公升)/g, "")
        .replace(/[\s()（）X×·\-]+/g, "")
        .slice(0, 14);
      if (seenVariant.has(normKey)) continue;
      seenVariant.add(normKey);

      const orig = price + disc;
      const pct = Math.round((disc / orig) * 100);
      const rawImg =
        p.images?.find((im) => im.format === "zoom")?.url ||
        p.images?.find((im) => im.format === "product")?.url ||
        p.images?.find((im) => im.format === "product-webp")?.url ||
        p.images?.find((im) => im.format === "results")?.url ||
        p.images?.[0]?.url ||
        "";
      const img = rawImg ? (rawImg.startsWith("http") ? rawImg : `https://www.costco.com.tw${rawImg}`) : "";
      const pageUrl = p.url
        ? p.url.startsWith("http")
          ? p.url
          : `https://www.costco.com.tw${p.url}`
        : "https://www.costco.com.tw/c/hot-buys";
      const priceStr = p.price?.formattedValue || `$${price.toLocaleString()}`;
      const zhe = ((100 - pct) / 10).toFixed(1).replace(/\.0$/, "");
      const isLuxury = /克拉|鑽石|白K金|黃金|金條|名錶/.test(p.name) || price > 45000;
      const isClearanceDecor = /聖誕擺飾|耶誕擺飾|聖誕節擺飾|聖誕玩偶|包裝紙|聖誕樹|聖誕花圈|掛飾|節慶擺飾/.test(p.name);

      // Popularity / blockbuster value score (penalizes $50k jewelry & seasonal wrapping paper, boosts everyday & tech hits)
      const popBonus =
        /衛生紙|咖啡|除濕機|電視|冰箱|喇叭|熱水瓶|洗衣|尿布|可可|胡麻|牛奶|橄欖油|保健|維他命|葉黃素|益生菌|炒鍋|保溫|精華|眼霜|氣炸|吹風機|吸塵器|耳機/.test(
          p.name
        )
          ? 24
          : 0;
      const valueScore = (isLuxury ? -60 : 0) + (isClearanceDecor ? -45 : 0) + Math.min(35, pct * 1.8) + Math.min(28, Math.sqrt(disc) * 0.5) + popBonus;

      parsed.push({
        name: p.name,
        price,
        priceStr,
        disc,
        pct,
        zhe,
        img,
        url: pageUrl,
        isLuxury,
        isClearanceDecor,
        valueScore
      });
    }

    if (parsed.length === 0) return out;

    const toCatalogItem = (x) => ({
      name: x.name,
      sub: `約 ${x.zhe} 折 · 現省 $${x.disc.toLocaleString()}`,
      price: `特價 ${x.priceStr}`,
      image: x.img,
      url: x.url
    });

    // 1. Overall Blockbuster Top 24 Catalog (real everyday & tech hits, excluding ultra-luxury jewelry & clearance ornaments)
    const topHits = parsed.filter((x) => !x.isLuxury && !x.isClearanceDecor).sort((a, b) => b.valueScore - a.valueScore);
    const top24 = topHits.slice(0, 24);
    if (top24.length > 0) {
      const maxPct = Math.max(...top24.map((x) => x.pct));
      const minZhe = ((100 - maxPct) / 10).toFixed(1).replace(/\.0$/, "");
      const maxDisc = Math.max(...top24.map((x) => x.disc));
      out.push({
        brand: "好市多",
        domains: ["costco.com.tw"],
        category: "超市量販",
        badge: `爆款 ${minZhe}折起`,
        tone: "hot",
        title: `好市多｜當期必買爆款 Top ${top24.length}（最高現省 $${maxDisc.toLocaleString()}）`,
        summary: `從好市多全站 ${parsed.length} 款線上特惠中去重精選最划算爆款，點開直接看 ${top24.length} 款商品圖與直達連結！`,
        detailText: `好市多當期精選 Top ${top24.length} 爆款特惠（已自動過濾重複尺寸，依折扣力道與熱門度排序，點擊任一商品直接前往好市多購買頁）：`,
        coverImage: top24[0].img,
        images: top24.slice(0, 4).map((x) => x.img).filter(Boolean),
        items: top24.map(toCatalogItem),
        codes: [],
        startDate: todayIso,
        endDate: "",
        url: "https://www.costco.com.tw/c/hot-buys",
        source: "好市多官網",
        score: 97
      });
    }

    // 2. Categorized Costco Catalogs (家電3C / 日用食品 / 美妝居家)
    const groups = [
      {
        name: "家電 3C 狂省特輯",
        re: /電視|顯示器|冰箱|除濕|咖啡機|喇叭|音響|熱水瓶|氣炸|吹風機|吸塵器|空氣清淨|微波|烤箱|洗衣機|冷氣|筆電|螢幕|耳機|行車|CarPlay|電動牙刷/i,
        badge: "家電省超大",
        score: 95
      },
      {
        name: "日用民生＆食品必搬",
        re: /衛生紙|紙巾|尿布|洗衣|洗碗|清潔|胡麻|可可|咖啡|茶|油|麵|米|零食|堅果|巧克力|餅乾|飲|奶|維他命|魚油|益生菌|葉黃素|鈣|膠原|保健/i,
        badge: "民生必搬",
        score: 94
      },
      {
        name: "美妝保養＆居家好物",
        re: /精華|眼霜|乳液|面膜|洗髮|沐浴|防曬|保濕|保溫|鍋|床包|被套|枕|睡袋|毛巾|衣|鞋|外套|行李箱|收納/i,
        badge: "居家美妝",
        score: 90
      }
    ];

    for (const g of groups) {
      const matched = topHits.filter((x) => g.re.test(x.name)).slice(0, 24);
      if (matched.length < 3) continue;
      const maxDisc = Math.max(...matched.map((x) => x.disc));
      out.push({
        brand: "好市多",
        domains: ["costco.com.tw"],
        category: "超市量販",
        badge: g.badge,
        tone: "gold",
        title: `好市多｜${g.name}（精選 ${matched.length} 款，最高省 $${maxDisc.toLocaleString()}）`,
        summary: `好市多當期 ${g.name} 完整清單，含特價金額、折數與商品圖，點任一商品直達官網。`,
        detailText: `好市多《${g.name}》當期特惠清單（共 ${matched.length} 款，點擊下方任一商品卡片直接前往好市多購買頁）：`,
        coverImage: matched[0].img,
        images: matched.slice(0, 4).map((x) => x.img).filter(Boolean),
        items: matched.map(toCatalogItem),
        codes: [],
        startDate: todayIso,
        endDate: "",
        url: "https://www.costco.com.tw/c/hot-buys",
        source: "好市多官網",
        score: g.score
      });
    }

    // 3. Top 6 Individual Hero Blockbusters (diverse, non-duplicate, direct 1-to-1 product URL!)
    for (const p of topHits.slice(0, 6)) {
      out.push({
        brand: "好市多",
        domains: ["costco.com.tw"],
        category: "超市量販",
        badge: `${p.zhe}折 省$${p.disc.toLocaleString()}`,
        tone: p.pct >= 22 || p.disc >= 1000 ? "hot" : "gold",
        title: `好市多｜${p.name}（特價 ${p.priceStr}）`,
        summary: `當期爆款現省 $${p.disc.toLocaleString()}（約 ${p.zhe} 折），線上特價 ${p.priceStr}，點擊直達該商品頁。`,
        detailText: `好市多線上爆款特惠：${p.name}\n線上特價：${p.priceStr}\n折價金額：現省 $${p.disc.toLocaleString()}（約 ${p.zhe} 折）`,
        coverImage: p.img,
        images: p.img ? [p.img] : [],
        items: [],
        codes: [],
        startDate: todayIso,
        endDate: "",
        url: p.url,
        source: "好市多官網",
        score: 91
      });
    }
  } catch (e) {
    console.warn("[Costco] err:", e.message);
  }
  return out;
}

// ============================================================================
// 3G. LOPIA 台灣樂比亞（官方 IG 連結 ＋ 台灣真實優惠情報過濾）
// ============================================================================
async function scrapeLopiaTaiwan(todayIso) {
  const out = [];
  const igUrl = "https://www.instagram.com/lopia_taiwan_official/";
  const day = Number(todayIso.slice(8, 10)) || 1;
  const nearMeatDay = day >= 24 && day <= 29;

  out.push({
    brand: "LOPIA",
    domains: ["instagram.com"],
    category: "超市量販",
    badge: nearMeatDay ? "29號肉之日" : "官方 IG 快訊",
    tone: "hot",
    title: nearMeatDay
      ? "LOPIA 台灣樂比亞｜每月 29 號「肉之日」和牛精肉限定特價（點開看官方 IG）"
      : "LOPIA 台灣樂比亞｜各分店當日黑毛和牛、現烤披薩與壽司即時特價（官方 IG）",
    summary: "LOPIA 台灣最新限時特賣與各分店（南港／宏匯／中和／桃園／台中／高雄巨蛋）當日海報皆同步發布於台灣官方 IG。",
    detailText:
      "LOPIA 台灣樂比亞各分店最新特價（黑毛和牛、每週熟食、現烤披薩、每月 29 號肉之日）皆於官方 Instagram (@lopia_taiwan_official) 即時公告。\n\n台灣主要分店：LaLaport南港店、新莊宏匯店、Global Mall新北中和店、桃園春日店、LaLaport台中店、高雄漢神巨蛋店。\n\n點擊下方按鈕直達 LOPIA 台灣官方 IG 查看最新貼文與限時動態！",
    coverImage: "",
    images: [],
    items: [],
    codes: [],
    startDate: todayIso,
    endDate: "",
    url: igUrl,
    source: "LOPIA 台灣官方 IG",
    score: nearMeatDay ? 92 : 85
  });

  // Also check Google News Taiwan RSS for genuine positive LOPIA Taiwan promos (e.g. JCB x LOPIA, new store opening deals)
  try {
    const q = encodeURIComponent("LOPIA 台灣 優惠 OR 開幕 OR 刷卡回饋 OR JCB when:30d");
    const xml = await fetchText(`https://news.google.com/rss/search?q=${q}&hl=zh-TW&gl=TW&ceid=TW:zh-Hant`, 8000);
    const noiseRe = /盛況不再|沒人搶|沒人排隊|沒人捧場|冷清|致命|勸退|買到撞到|傻眼|炎上|道歉|漲價|出事/;
    for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
      if (out.length >= 3) break;
      const blk = m[1];
      const tM = blk.match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/);
      const lM = blk.match(/<link>([\s\S]*?)<\/link>/);
      if (!tM || !lM) continue;
      const rawTitle = decodeHtml(tM[1]).replace(/\s*-\s*[^-]{2,24}$/, "").trim();
      if (!rawTitle || noiseRe.test(rawTitle) || !/優惠|好康|回饋|特價|開幕|折|買一送一|送/i.test(rawTitle)) continue;
      out.push({
        brand: "LOPIA",
        domains: ["instagram.com"],
        category: "超市量販",
        badge: "LOPIA 優惠",
        tone: "gold",
        title: rawTitle,
        summary: "台灣媒體報導之 LOPIA 樂比亞近期合作回饋／門市優惠資訊，點開查看報導或前往官方 IG。",
        detailText: `${rawTitle}\n\n可點擊下方按鈕查看相關資訊，或前往 LOPIA 台灣官方 IG (@lopia_taiwan_official) 確認各分店最新公告。`,
        coverImage: "",
        images: [],
        items: [],
        codes: [],
        startDate: todayIso,
        endDate: "",
        url: lM[1].trim(),
        source: "LOPIA 台灣快訊",
        score: 82
      });
    }
  } catch (_) {}

  return out;
}

// ============================================================================
// 3i. 7-ELEVEN (統一超商) — 官方 SalesPromo.xml 真實海報與直達活動頁
// ============================================================================
async function scrapeSevenEleven(todayIso) {
  const out = [];
  try {
    const xml = await fetchText("https://www.7-11.com.tw/include/SalesPromo.xml", 12000);
    if (!xml || !xml.includes("<Item")) return out;
    const todayNum = todayIso.replace(/-/g, "");
    const seen = new Set();
    const blocks = xml.split(/<Item\b[^>]*>/i).slice(1);

    const fmtIso = (yyyymmdd) =>
      /^\d{8}$/.test(yyyymmdd) ? `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}` : "";

    for (const blk of blocks) {
      if (out.length >= 8) break;
      const tag = (t) =>
        decodeHtml(
          ((blk.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`, "i")) || [])[1] || "")
            .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
            .trim()
        );
      const title = tag("APP_BannerTitle") || tag("LinkText");
      const sdate = tag("SDate");
      const edate = tag("EDate");
      const link = tag("Link");
      const img = tag("Image");
      const remark = stripHtmlTags(tag("Remark"));
      if (!title || !link || !img) continue;
      if (edate && /^\d{8}$/.test(edate) && edate < todayNum) continue;
      if (seen.has(title)) continue;
      seen.add(title);

      const fullUrl = /^https?:\/\//i.test(link)
        ? link
        : `https://www.7-11.com.tw${link.startsWith("/") ? "" : "/"}${link}`;
      const fullImg = /^https?:\/\//i.test(img)
        ? img
        : `https://www.7-11.com.tw${img.startsWith("/") ? "" : "/"}${img}`;

      out.push({
        brand: "7-ELEVEN",
        domains: ["7-11.com.tw"],
        category: "超商",
        badge: /買一送一|加碼|折|優惠|省|購物金|特價|贈/.test(title) ? "限時優惠" : "7-11 活動",
        tone: /買一送一|加碼|折|購物金/.test(title) ? "hot" : "gold",
        title: title.slice(0, 75),
        summary: (remark || `7-ELEVEN 官方活動海報，點擊直達該活動官方詳細頁面。`).slice(0, 120),
        detailText: remark || `7-ELEVEN 官方當期主題活動（${fmtIso(sdate) || "即日起"} ～ ${fmtIso(edate) || "依官網公告"}），點擊下方按鈕直達官方活動說明頁。`,
        coverImage: fullImg,
        images: [fullImg],
        items: [],
        codes: [],
        startDate: fmtIso(sdate) || todayIso,
        endDate: fmtIso(edate),
        url: fullUrl,
        source: "7-ELEVEN 官方DM",
        score: 91
      });
    }
  } catch (e) {
    console.warn("[7-ELEVEN scrape err]:", e.message);
  }
  return out;
}

// ============================================================================
// 3J. 21Plus / 21世紀烤雞（官方檔期活動＋熟客券買一送一）
// ============================================================================
async function scrape21Plus(todayIso) {
  const out = [];
  const base = "https://www.pec21c.com.tw";
  try {
    const html = await fetchText(`${base}/`, 12000);
    const paths = Array.from(
      new Set([...html.matchAll(/href=["'](\/ContentDetail\/[^"'#?]+)["']/gi)].map((m) => m[1]))
    ).filter((p) => {
      let dec = p;
      try { dec = decodeURIComponent(p); } catch (_) {}
      return /活動|熟客券|買1送1|優惠|烤雞|新品|icash|省/i.test(dec) && !/門市資訊|門市公告|人才|隱私|暫停/.test(dec);
    });

    const pages = await Promise.all(
      paths.slice(0, 6).map(async (p) => {
        const u = `${base}${p}`;
        const h = await fetchText(u, 10000);
        if (!h) return null;
        let fallbackTitle = p.replace(/^\/ContentDetail\//, "").replace(/-\d+(?:-\d+)?$/, "");
        try { fallbackTitle = decodeURIComponent(fallbackTitle); } catch (_) {}
        const title = decodeHtml(
          h.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
            h.match(/<h[12][^>]*>([\s\S]{4,90}?)<\/h[12]>/i)?.[1]?.replace(/<[^>]+>/g, "") ||
            fallbackTitle
        ).replace(/\s*[|｜-]\s*21(?:風味館|Plus).*$/i, "").trim();
        const contentImgs = Array.from(
          new Set(
            [...h.matchAll(/(?:https?:\/\/www\.pec21c\.com\.tw)?(\/Files\/[^"'\s<>]+\.(?:jpg|jpeg|png|webp))/gi)]
              .map((m) => `${base}${m[1]}`)
              .filter((u) => !/Home_144118537\.png/i.test(u))
          )
        );
        const img = contentImgs[0] || "";
        if (!title || !img) return null;
        return { title, img, imgs: contentImgs.slice(0, 6), u };
      })
    );

    for (const pg of pages) {
      if (!pg) continue;
      const isBogo = /買1送1|買一送一|熟客券/.test(pg.title);
      out.push({
        brand: "21世紀",
        domains: ["pec21c.com.tw"],
        category: "餐飲咖啡",
        badge: isBogo ? "買1送1" : "21烤雞優惠",
        tone: isBogo ? "hot" : "gold",
        title: `21世紀｜${pg.title}`,
        summary: "21Plus 21風味館台灣官方當期烤雞／熟客券優惠活動，點開直達官方活動海報頁。",
        detailText: `${pg.title}\n\n請點擊下方按鈕前往 21Plus 官方活動頁面查看完整適用門市與優惠說明。`,
        coverImage: pg.img,
        images: pg.imgs || [pg.img],
        items: [],
        codes: [],
        startDate: todayIso,
        endDate: "",
        url: pg.u,
        source: "21世紀官網",
        score: isBogo ? 94 : 88
      });
    }
  } catch (e) {
    console.warn("[21Plus] err:", e.message);
  }
  return out;
}

// ============================================================================
// 3K. 台灣壽司郎 Sushiro（官網最新檔期海報）
// ============================================================================
async function scrapeSushiro(todayIso) {
  const out = [];
  const base = "https://www.sushiro.com.tw";
  try {
    const html = await fetchText(`${base}/`, 12000);
    // Map image -> title from news cards & link from carousel
    const imgToLink = new Map();
    const imgToTitle = new Map();
    for (const m of html.matchAll(/<a[^>]*href=["']([^"']+)["'][^>]*>[\s\S]{0,650}?(\/Upload\/News\/[^"']+\.(?:jpg|jpeg|png|webp))[\s\S]{0,450}?<\/a>/gi)) {
      const href = decodeHtml(m[1]).trim();
      const img = `${base}${m[2]}`;
      const txt = decodeHtml(m[0].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
      if (href && /^https?:\/\//i.test(href) && !imgToLink.has(img)) imgToLink.set(img, href);
      if (txt && txt.length >= 6 && !imgToTitle.has(img)) {
        imgToTitle.set(img, txt.replace(/^\d{4}\/\d{2}\/\d{2}\s*/, "").replace(/^活動\s*/, "").replace(/\s*›$/, "").trim());
      }
    }
    const imgs = Array.from(new Set([...imgToTitle.keys(), ...imgToLink.keys()])).slice(0, 6);
    for (let i = 0; i < imgs.length; i++) {
      const img = imgs[i];
      const title = imgToTitle.get(img) || `壽司郎當期期間限定活動 #${i + 1}`;
      const link = imgToLink.get(img) || `${base}/Menu?name=%E6%9C%9F%E9%96%93%E9%99%90%E5%AE%9A`;
      out.push({
        brand: "壽司郎",
        domains: ["sushiro.com.tw"],
        category: "餐飲咖啡",
        badge: "期間限定",
        tone: "hot",
        title: title.startsWith("壽司郎") ? title : `壽司郎｜${title}`,
        summary: "台灣壽司郎官網最新期間限定壽司／聯名活動海報，點擊查看官方完整介紹。",
        detailText: `${title}\n\n台灣壽司郎官方最新檔期活動，請點擊下方按鈕前往官方活動頁。`,
        coverImage: img,
        images: [img],
        items: [],
        codes: [],
        startDate: todayIso,
        endDate: "",
        url: link,
        source: "壽司郎官網",
        score: 89
      });
    }
  } catch (e) {
    console.warn("[Sushiro] err:", e.message);
  }
  return out;
}

// ============================================================================
// 3L. 藏壽司 Kura Sushi 台灣官網（Next.js __NEXT_DATA__ info.slides 扭蛋聯名＆期間限定）
// ============================================================================
async function scrapeKuraSushi(todayIso) {
  const out = [];
  const base = "https://www.kurasushi.tw";
  try {
    const html = await fetchText(`${base}/`, 12000);
    const pp = extractNextPageProps(html);
    const seen = new Set();

    const slides = Array.isArray(pp?.info?.slides) ? pp.info.slides : [];
    for (const item of slides) {
      if (out.length >= 6) break;
      const rawTitle = decodeHtml(item?.title || "").trim();
      if (/中獎名單|問卷|公告|暫停|徵才/.test(rawTitle)) continue;
      const rawImg = item?.cover || item?.image || item?.src || "";
      const img = rawImg ? (rawImg.startsWith("http") ? rawImg : `${base}${rawImg.startsWith("/") ? "" : "/"}${rawImg}`) : "";
      const link = item?.link && /^https?:\/\//i.test(item.link) ? item.link : `${base}/`;
      if (!img || seen.has(img)) continue;
      seen.add(img);
      const title = rawTitle || `藏壽司當期限定＆聯名活動 #${out.length + 1}`;
      out.push({
        brand: "藏壽司",
        domains: ["kurasushi.tw"],
        category: "餐飲咖啡",
        badge: /扭蛋|聯名|贈|抽/.test(title) ? "聯名扭蛋" : "期間限定",
        tone: /扭蛋|聯名/.test(title) ? "hot" : "gold",
        title: title.startsWith("藏壽司") ? title : `藏壽司｜${title}`,
        summary: "台灣藏壽司官方最新扭蛋聯名與期間限定壽司活動，點擊直達官方活動頁。",
        detailText: `${title}\n\n請點擊下方按鈕前往台灣藏壽司官方活動頁面查看完整介紹與門市資訊。`,
        coverImage: img,
        images: [img],
        items: [],
        codes: [],
        startDate: todayIso,
        endDate: "",
        url: link,
        source: "藏壽司官網",
        score: 90
      });
    }
  } catch (e) {
    console.warn("[KuraSushi] err:", e.message);
  }
  return out;
}

// ============================================================================
// 3N. 萬家福（原家樂福 uni-prosperity.com.tw）WordPress REST API 當期優惠海報
// ============================================================================
async function scrapeCarrefour(todayIso) {
  const out = [];
  try {
    const posts = await fetchJson(
      "https://www.uni-prosperity.com.tw/wp-json/wp/v2/posts?per_page=30&_embed",
      12000
    );
    if (!Array.isArray(posts)) return out;
    const seen = new Set();
    for (const p of posts) {
      if (out.length >= 8) break;
      const title = decodeHtml(p?.title?.rendered || "").trim();
      const link = String(p?.link || "").trim();
      if (!title || !link || seen.has(title)) continue;
      // Skip winner lists, test drafts, DIY craft guides, and expired posts
      if (/winnerlist|中獎|抽獎公告|材料包|手作說明|\btest\b|測試|更正公告|反詐騙/i.test(`${title} ${link}`)) continue;
      const plainBody = stripHtmlTags(p?.content?.rendered || "");
      if (isExpiredByText({ title, summary: plainBody.slice(0, 200), detailText: plainBody.slice(0, 400) }, todayIso)) continue;

      const img =
        p?._embedded?.["wp:featuredmedia"]?.[0]?.source_url ||
        p?.content?.rendered?.match(/https?:\/\/[^"'\s<>]+\.(?:jpg|jpeg|png|webp)/i)?.[0] ||
        "";
      if (!img) continue;
      seen.add(title);

      const isHot = /9折|買一送一|回饋|生鮮|元旦|滿額|折/.test(title);
      out.push({
        brand: "萬家福",
        domains: ["uni-prosperity.com.tw", "carrefour.com.tw"],
        category: "超市量販",
        badge: /9折/.test(title) ? "全館9折" : /買一送一/.test(title) ? "買一送一" : "萬家福優惠",
        tone: isHot ? "hot" : "gold",
        title: title.startsWith("萬家福") || title.startsWith("家樂福") ? title : `萬家福｜${title}`,
        summary: (plainBody.slice(0, 115) || "萬家福（原家樂福）官方當期優惠活動，點擊直達官方說明頁。"),
        detailText: plainBody.slice(0, 800) || `${title}\n\n請點擊下方按鈕前往萬家福官方活動頁。`,
        coverImage: img,
        images: [img],
        items: [],
        codes: [],
        startDate: todayIso,
        endDate: "",
        url: link,
        source: "萬家福官網",
        score: isHot ? 92 : 86
      });
    }
  } catch (e) {
    console.warn("[Carrefour/UniProsperity] err:", e.message);
  }
  return out;
}

// ============================================================================
// 3M. 石二鍋（王品集團）官網當期活動與聯名優惠
// ============================================================================
async function scrape12Hotpot(todayIso) {
  const out = [];
  const base = "https://www.12hotpot.com.tw";
  try {
    const html = await fetchText(`${base}/news-list.php`, 12000);
    const paths = Array.from(
      new Set([...html.matchAll(/href=["'](news\.php\?url_name=[^"'#]+)["']/gi)].map((m) => m[1]))
    ).slice(0, 6);

    const pages = await Promise.all(
      paths.map(async (p) => {
        const u = `${base}/${p}`;
        const h = await fetchText(u, 10000);
        if (!h) return null;
        const hTitle =
          h.match(/<h[123][^>]*>([\s\S]{4,90}?)<\/h[123]>/i)?.[1]?.replace(/<[^>]+>/g, "") ||
          h.match(/class=["'][^"']*title[^"']*["'][^>]*>([\s\S]{4,90}?)<\//i)?.[1]?.replace(/<[^>]+>/g, "") ||
          "";
        const rawTitle = decodeHtml(hTitle).replace(/\s*[|｜-]\s*石二鍋.*$/i, "").trim();
        const title = rawTitle && rawTitle !== "石二鍋" ? rawTitle : `當期限定活動 (${p.replace(/^news\.php\?url_name=/, "")})`;
        const desc = decodeHtml(
          h.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i)?.[1] || ""
        ).trim();
        const photoImgs = Array.from(
          new Set(
            [...h.matchAll(/(?:src|data-src)=["']([^"']*(?:photo_room|upload|news)[^"']*\.(?:jpg|jpeg|png|webp))["']/gi)]
              .map((m) => (m[1].startsWith("http") ? m[1] : `${base}/${m[1].replace(/^\/+/, "")}`))
          )
        );
        const img = photoImgs[0] || "";
        if (!title || !img) return null;
        return { title, desc, img, imgs: photoImgs.slice(0, 6), u };
      })
    );

    for (const pg of pages) {
      if (!pg) continue;
      out.push({
        brand: "石二鍋",
        domains: ["12hotpot.com.tw"],
        category: "餐飲咖啡",
        badge: "石二鍋活動",
        tone: /折|送|免費|優惠|加碼/.test(pg.title + pg.desc) ? "hot" : "gold",
        title: pg.title.startsWith("石二鍋") ? pg.title : `石二鍋｜${pg.title}`,
        summary: (pg.desc || "石二鍋官方最新檔期聯名與支付優惠，點擊直達官方活動頁。").slice(0, 120),
        detailText: `${pg.title}\n\n${pg.desc || "請點擊下方按鈕前往石二鍋官方活動頁面查看完整辦法。"}`,
        coverImage: pg.img,
        images: pg.imgs || [pg.img],
        items: [],
        codes: [],
        startDate: todayIso,
        endDate: "",
        url: pg.u,
        source: "石二鍋官網",
        score: 88
      });
    }
  } catch (e) {
    console.warn("[12Hotpot] err:", e.message);
  }
  return out;
}

// ============================================================================
// 4. PTT 省錢版 / 電蝦版 高熱度情報（自動進內文抓 Imgur/meee DM 海報圖！）
// ============================================================================
async function scrapePttRichDeals(todayIso) {
  const candidates = [];
  for (const [board, label, defCat] of [
    ["Lifeismoney", "PTT省錢版", "電商網購"],
    ["PC_Shopping", "PTT電蝦版", "3C硬體"]
  ]) {
    let url = `https://www.ptt.cc/bbs/${board}/index.html`;
    for (let p = 0; p < 3 && url; p++) {
      const html = await fetchText(url);
      if (!html) break;
      for (const blk of html.split('<div class="r-ent">').slice(1)) {
        const m = blk.match(/<div class="title">[\s\S]*?<a href="([^"]+)">([^<]+)<\/a>/);
        if (!m) continue;
        const raw = decodeHtml(m[2]);
        if (!/^\[情報\]/.test(raw)) continue;
        if (/重複待刪|已結束|已領完|額滿|已滿|已售完|已搶完|失效|開寶箱|簽到|集章|[1-9]\s*蝦幣|動物園|捐血|油價|彩券行|藝術園區|捷運點/.test(raw)) continue;
        const cleanTitle = raw.replace(/^\[情報\]\s*/, "").trim();
        if (board === "PC_Shopping" && !/特價|促銷|折|送|原價屋|欣亞|史低|下殺|降價|優惠/.test(cleanTitle)) continue;
        const heat = blk.match(/<div class="nrec">(?:<span[^>]*>([^<]+)<\/span>)?<\/div>/)?.[1] || "";
        const heatNum = heat === "爆" ? 100 : Number(heat) || 0;
        if (heatNum < 8) continue; // Only keep genuinely popular deals!
        candidates.push({
          board,
          source: label,
          defCat,
          heat,
          heatNum,
          title: cleanTitle,
          url: `https://www.ptt.cc${m[1]}`
        });
      }
      const prev = html.match(/<a class="btn wide" href="(\/bbs\/[^"]+\/index\d+\.html)">&lsaquo; 上頁<\/a>/);
      url = prev ? `https://www.ptt.cc${prev[1]}` : null;
    }
  }

  candidates.sort((a, b) => b.heatNum - a.heatNum);
  const top = candidates.slice(0, 16);
  const out = [];

  await Promise.all(
    top.map(async (c) => {
      const html = await fetchText(c.url);
      if (!html) return;
      const mainIdx = html.indexOf('id="main-content"');
      const endIdx = html.indexOf('<span class="f2">※ 發信站', mainIdx);
      let chunk = mainIdx >= 0 ? html.slice(mainIdx, endIdx > mainIdx ? endIdx : mainIdx + 6500) : "";
      chunk = chunk.replace(/<div class="article-meta[^"]*">[\s\S]*?<\/div>/g, "");

      // Extract real embedded flyer/coupon images (imgur, meee, duk.tw, official .jpg/.png/.webp)
      const imgSet = new Set();
      for (const im of chunk.matchAll(/https?:\/\/[^\s"'<>]+\.(?:jpg|jpeg|png|webp)(?:\?[^\s"'<>]*)?/gi)) {
        imgSet.add(im[0].replace(/^http:\/\//i, "https://"));
      }
      for (const im of chunk.matchAll(/https?:\/\/(?:i\.)?imgur\.com\/([A-Za-z0-9]{5,10})(?![A-Za-z0-9.])/g)) {
        imgSet.add(`https://i.imgur.com/${im[1]}.jpg`);
      }

      const bodyText = stripHtmlTags(chunk).slice(0, 750);
      const codes = [];
      const codeRe = /(?:優惠碼|折扣碼|輸入代碼|優惠代碼|代碼|序號)\s*[:：為是「『【(\[]?\s*([A-Za-z0-9_-]{4,18})/gi;
      let cm;
      while ((cm = codeRe.exec(bodyText)) !== null) {
        if (!/^(https?|html|index|202\d)$/i.test(cm[1])) codes.push(cm[1]);
      }

      const imgs = Array.from(imgSet).slice(0, 6);
      out.push({
        brand: detectBrandName(c.title) || c.source,
        domains: [],
        category: detectCat(c.title, c.defCat),
        badge: c.heat === "爆" ? "🔥 爆推神單" : `推文 ${c.heat}`,
        tone: c.heat === "爆" ? "hot" : "gold",
        title: c.title,
        summary: bodyText.split("\n").filter((l) => l.length > 6 && !l.startsWith("http")).slice(0, 2).join(" · ").slice(0, 100) || "PTT 網友高推數實測優惠情報，點開查看完整內文與附圖。",
        detailText: bodyText,
        coverImage: imgs[0] || "",
        images: imgs,
        items: [],
        codes: Array.from(new Set(codes)).slice(0, 4),
        startDate: todayIso,
        endDate: "",
        url: c.url,
        source: c.source,
        score: c.heat === "爆" ? 94 : 74 + Math.min(18, Math.floor(c.heatNum / 4))
      });
    })
  );

  return out;
}

function detectBrandName(t) {
  const map = [
    [/7-?11|小七/i, "7-ELEVEN"], [/全家/i, "全家"], [/萊爾富/i, "萊爾富"],
    [/lopia|樂比亞/i, "LOPIA"], [/全聯/i, "全聯"], [/家樂福/i, "家樂福"], [/好市多|costco/i, "好市多"],
    [/原價屋/i, "原價屋"], [/欣亞/i, "欣亞數位"], [/蝦皮/i, "蝦皮購物"], [/momo/i, "momo"],
    [/pchome|電腦家/i, "PChome"], [/酷澎|coupang/i, "酷澎"], [/麥當勞/i, "麥當勞"],
    [/肯德基|kfc/i, "肯德基"], [/必勝客/i, "必勝客"], [/星巴克/i, "星巴克"], [/漢堡王/i, "漢堡王"]
  ];
  for (const [re, name] of map) if (re.test(t)) return name;
  return "";
}

function detectCat(t, def = "電商網購") {
  if (/7-?11|小七|全家|萊爾富|ok超商|咖啡.*寄杯/i.test(t)) return "超商";
  if (/lopia|全聯|家樂福|好市多|costco|大潤發|愛買/i.test(t)) return "超市量販";
  if (/原價屋|欣亞|顯卡|rtx|ssd|記憶體|螢幕|鍵盤|筆電|主機板|電競/i.test(t)) return "3C硬體";
  if (/麥當勞|肯德基|必勝客|星巴克|漢堡王|摩斯|拿坡里|薯條|炸雞|披薩/i.test(t)) return "餐飲咖啡";
  return def;
}

// ============================================================================
// 5. Multi-Pass Gemini AI Deep Curation (4 Focused Category Passes -> ~36+ Deals)
// ============================================================================
function parseJsonArraySafely(rawText) {
  let cleaned = String(rawText || "").trim();
  cleaned = cleaned.replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/\s*```$/i, "").trim();
  const start = cleaned.indexOf("[");
  const end = cleaned.lastIndexOf("]");
  if (start === -1 || end <= start) throw new Error("No JSON array");
  return JSON.parse(cleaned.slice(start, end + 1).replace(/,\s*([\]}])/g, "$1"));
}

async function resolveGroundingUrl(rawUrl) {
  if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) return "";
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 6000);
  try {
    const r = await fetch(rawUrl, { method: "GET", headers: { "User-Agent": UA }, redirect: "follow", signal: ac.signal });
    if (r.status >= 200 && r.status < 400 && r.url && !/vertexaisearch\.cloud\.google\.com/i.test(r.url)) {
      return r.url;
    }
  } catch (_) {}
  finally { clearTimeout(t); }
  return "";
}

async function callGeminiPass(apiKey, prompt) {
  const attempts = [
    { model: "gemini-2.5-flash", useSearch: true },
    { model: "gemini-2.5-flash", useSearch: false },
    { model: "gemini-2.0-flash", useSearch: false }
  ];
  let lastErr;
  for (const att of attempts) {
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${att.model}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const body = {
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 8192 }
      };
      if (att.model.includes("2.5")) body.generationConfig.thinkingConfig = { thinkingBudget: 0 };
      if (att.useSearch) body.tools = [{ google_search: {} }];
      else body.generationConfig.responseMimeType = "application/json";

      const resp = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (resp.status === 429) {
        await new Promise((r) => setTimeout(r, 12000));
        throw new Error("HTTP 429 rate-limited");
      }
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      const cand = data?.candidates?.[0];
      const txt = (cand?.content?.parts || []).map((p) => p.text || "").join("\n").trim();
      if (!txt) throw new Error("Empty text");
      const deals = parseJsonArraySafely(txt);

      // Extract real verified deep-link URLs from Google Search Grounding chunks!
      const chunks = cand?.groundingMetadata?.groundingChunks || [];
      const grounded = [];
      for (const ch of chunks.slice(0, 12)) {
        if (ch?.web?.uri && ch?.web?.title) {
          grounded.push({ uri: ch.web.uri, title: ch.web.title });
        }
      }
      if (grounded.length > 0 && Array.isArray(deals)) {
        const resolvedList = await Promise.all(
          grounded.map(async (g) => ({ title: g.title, url: await resolveGroundingUrl(g.uri) }))
        );
        const validGrounded = resolvedList.filter((x) => x.url);
        for (const d of deals) {
          if (!d || !d.brand) continue;
          const bKey = String(d.brand).replace(/購物|福利中心|便利商店|台灣|網/g, "").toLowerCase();
          const tKey = String(d.title || "").slice(0, 8).toLowerCase();
          const match =
            validGrounded.find((g) => g.title.toLowerCase().includes(bKey) && (!tKey || g.title.toLowerCase().includes(tKey.slice(0, 4)))) ||
            validGrounded.find((g) => g.title.toLowerCase().includes(bKey));
          if (match) {
            d.url = match.url;
            d._verifiedDeepLink = true;
          }
        }
      }
      return deals;
    } catch (e) {
      lastErr = e;
    }
  }
  console.warn("[Gemini Pass Failed]:", lastErr?.message);
  return [];
}

async function runMultiCategoryAi(apiKey, todayInfo) {
  const passes = [
    {
      category: "電商網購",
      focus: "蝦皮購物（免運日/18號/25號商城券/信用卡回饋）、momo購物網（折價券/登記送mo幣）、PChome 24h、酷澎 Coupang（火箭速配折扣）、博客來會員日",
      count: "8～10 筆"
    },
    {
      category: "超商",
      focus: "7-ELEVEN（CITY CAFE買一送一/行動隨時取寄杯買多送多/當期精品集點送贈品明細/超值五六日）、全家（康康五買一送一/隨買跨店取/霜淇淋特價）、萊爾富咖啡買一送一",
      count: "8～10 筆（若為7-11當期集點送，請在 items 列出主要換購贈品與點數加價金額！）"
    },
    {
      category: "超市量販",
      focus: "好市多 Costco（當期會員皮夾/線上特惠重點商品清單）、家樂福（當期量販DM買一送一/滿額9折/集點換購）、全聯（週末買一送一/PX Pay回饋）",
      count: "6～8 筆（只收錄有明確官方活動頁的大型優惠，勿憑空編造無官方網頁之促銷）"
    },
    {
      category: "餐飲咖啡",
      focus: "麥當勞（APP每週優惠券/買一送一/歡樂送代碼）、肯德基（最新真實5碼優惠券代碼與套餐價）、必勝客（最新真實5碼代碼與買大送大）、漢堡王（激省優惠券買一送一）、達美樂、摩斯漢堡、星巴克（好友分享買一送一日期）、路易莎咖啡",
      count: "10～12 筆（每個速食與咖啡品牌至少 1 筆！重點寫出優惠內容與真實優惠代碼）"
    }
  ];

  const results = [];
  for (let i = 0; i < passes.length; i++) {
    const p = passes[i];
    if (i > 0) await new Promise((r) => setTimeout(r, 15000));
    const prompt = `你是台灣省錢優惠總編輯。今天是台灣時間 ${todayInfo.isoDate}（星期${todayInfo.weekday}）。
請透過 Google 即時搜尋，專門針對【${p.category}】整理出 ${p.count} 今天（${todayInfo.isoDate}）確定有效或未來 7 天內即將開跑的台灣大型優惠活動。
重點通路：${p.focus}

【嚴格規則】
1. 絕不收錄 endDate 早於 ${todayInfo.isoDate} 的過期活動。
2. "codes" 只能放 100% 真實官方公佈的代碼（如肯德基真實5碼數字、麥當勞歡樂送真實代碼）；若無確定代碼請務必放空陣列 []，嚴禁自行編造英文代碼！
3. 每筆請盡量在 "items" 陣列附上 3～6 個具體重點品項/換購贈品明細：[{"name":"品項或贈品名","sub":"規格或條件","price":"特價或點數加價"}]，讓用戶打開就能看到完整優惠內容！
4. "tone" 為 "hot"、"gold" 或 "blue"；"badge" 限 2～6 字（如 "買一送一"、"集點換購"、"會員特惠"、"滿額現折"）。

只輸出純 JSON 陣列：
[{"brand":"品牌","domains":["主網域"],"category":"${p.category}","badge":"買一送一","tone":"hot","title":"標題28字內","summary":"45字內活動重點與門檻","items":[{"name":"品項","sub":"說明","price":"特價"}],"codes":[],"startDate":"${todayInfo.isoDate}","endDate":"YYYY-MM-DD","url":"https://官方或活動網址","source":"官方活動查證","score":88}]`;
    const arr = await callGeminiPass(apiKey, prompt);
    console.log(`[AI Pass ${i + 1}/4: ${p.category}] got ${arr.length} deals`);
    results.push(...arr);
  }

  return results;
}

const VERIFIED_BRAND_URLS = [
  [/全聯|大潤發|大全聯/i, "https://www.pxmart.com.tw/campaign/life-will"],
  [/家樂福/i, "https://www.uni-prosperity.com.tw/catalogues/"],
  [/好市多|costco/i, "https://www.costco.com.tw/c/hot-buys"],
  [/lopia|樂比亞/i, "https://www.instagram.com/lopia_taiwan_official/"],
  [/7-?11|7-?eleven|小七/i, "https://www.7-11.com.tw/special/newsList.aspx"],
  [/全家|familymart/i, "https://www.family.com.tw/Marketing/zh"],
  [/萊爾富/i, "https://www.hilife.com.tw/page/activity"],
  [/ok超商|okmart/i, "https://www.okmart.com.tw/promotion_gift"],
  [/蝦皮|shopee/i, "https://shopee.tw/m/free-shipping"],
  [/momo/i, "https://www.momoshop.com.tw/mypage/MemberCenter.jsp?func=25"],
  [/pchome/i, "https://24h.pchome.com.tw/activity/coupon"],
  [/酷澎|coupang/i, "https://www.tw.coupang.com/"],
  [/博客來/i, "https://www.books.com.tw/"],
  [/原價屋|coolpc/i, "https://www.coolpc.com.tw/tw/"],
  [/欣亞/i, "https://www.sinya.com.tw/events"],
  [/麥當勞|mcdonald/i, "https://www.mcdonalds.com/tw/zh-tw/whats-hot.html"],
  [/肯德基|kfc/i, "https://www.kfcclub.com.tw/coupon"],
  [/必勝客|pizzahut/i, "https://www.pizzahut.com.tw/promotions/"],
  [/漢堡王|burgerking/i, "https://www.burgerking.com.tw/coupon"],
  [/達美樂|domino/i, "https://www.dominos.com.tw/promotions/"],
  [/摩斯|mos/i, "https://www.mos.com.tw/news/events.aspx"],
  [/星巴克|starbucks/i, "https://www.starbucks.com.tw/stores/allevent.jspx"],
  [/路易莎|louisa/i, "https://www.louisacoffee.co/news"],
  [/21世紀|21plus|21風味館/i, "https://www.pec21c.com.tw/"],
  [/壽司郎|sushiro/i, "https://www.sushiro.com.tw/"],
  [/藏壽司|kurasushi/i, "https://www.kurasushi.tw/"],
  [/石二鍋|十二鍋|12hotpot/i, "https://www.12hotpot.com.tw/news-list.php"]
];

function getVerifiedBrandUrl(brand, title) {
  const hay = `${brand || ""} ${title || ""}`;
  for (const [re, u] of VERIFIED_BRAND_URLS) {
    if (re.test(hay)) return u;
  }
  return "https://www.ptt.cc/bbs/Lifeismoney/index.html";
}

function resolveDealUrl(d) {
  const src = String(d.source || "");
  const isDirectOfficial = /官網|官方DM|PTT|快訊/.test(src) || d._verifiedDeepLink === true;
  const raw = typeof d.url === "string" && /^https?:\/\//i.test(d.url) ? d.url.trim() : "";
  const isRetiredOrBareHome =
    /rt-mart\.com\.tw|7-eleven\.com\.tw|7-11\.com\.tw\/event\/index\.aspx|carrefour\.com\.tw\/catalog|hilife\.com\.tw\/events_info|www\.lopia\.jp|facebook\.com\/lopia/i.test(raw) ||
    /^https?:\/\/(?:www\.)?(?:hilife\.com\.tw|okmart\.com\.tw|dominos\.com\.tw|momoshop\.com\.tw|24h\.pchome\.com\.tw|sinya\.com\.tw)\/?$/i.test(raw);
  // Keep verified deep links from direct scrapers & live-resolved Google Search grounding!
  if (isDirectOfficial && raw && !isRetiredOrBareHome) {
    return raw;
  }
  return getVerifiedBrandUrl(d.brand, d.title);
}

function isExpiredByText(d, todayIso) {
  const txt = `${d.title || ""} ${d.summary || ""} ${d.detailText || ""}`;
  if (/已結束|已額滿|已領完|已售完|已搶完|已失效|活動結束|已過期/.test(txt)) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(todayIso)) return false;
  const [ty, tm] = todayIso.split("-").map(Number);
  // Check explicit end date in title/summary/detailText like "12/15-12/17", "至12/20", "~12/22", "12/21止"
  const endRe = /(?:至|到|~|～|-|—)\s*(?:(\d{4})[\/.-])?(\d{1,2})[\/.月-](\d{1,2})日?|(\d{1,2})[\/.月-](\d{1,2})日?\s*(?:止|截止|結束|限定|一日)/g;
  let m;
  while ((m = endRe.exec(txt)) !== null) {
    const yy = m[1] ? Number(m[1]) : ty;
    const mm = Number(m[2] || m[4]);
    const dd = Number(m[3] || m[5]);
    if (mm < 1 || mm > 12 || dd < 1 || dd > 31) continue;
    // Ignore obvious next-year dates like 1/15 when today is December
    if (!m[1] && tm >= 11 && mm <= 3) continue;
    const iso = `${yy}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
    if (iso < todayIso) return true;
  }
  return false;
}

const GENERIC_BRAND_URLS_SET = new Set(VERIFIED_BRAND_URLS.map(([, u]) => u.replace(/\/+$/, "").toLowerCase()));

function isGenericBrandUrl(u) {
  const norm = String(u || "").trim().replace(/\/+$/, "").toLowerCase();
  if (!norm) return true;
  if (GENERIC_BRAND_URLS_SET.has(norm)) return true;
  return /^https?:\/\/[^/]+$/i.test(norm);
}

function normalizeAllDeals(allRaw, todayIso) {
  const validCats = new Set(["電商網購", "超商", "超市量販", "3C硬體", "餐飲咖啡"]);
  const validTones = new Set(["hot", "gold", "blue", "neutral"]);
  const seen = new Set();
  const out = [];

  for (let i = 0; i < allRaw.length; i++) {
    const d = allRaw[i];
    if (!d || !d.title || !d.brand) continue;
    const endDate = typeof d.endDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d.endDate) ? d.endDate : "";
    const startDate = typeof d.startDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d.startDate) ? d.startDate : todayIso;
    if (endDate && endDate < todayIso) continue;
    if (!endDate && isExpiredByText(d, todayIso)) continue;
    if (/發票開獎|中獎號碼/.test(d.title)) continue;

    const resolvedUrl = resolveDealUrl(d);
    const images = Array.isArray(d.images) ? d.images.filter((u) => /^https?:\/\//i.test(u)).slice(0, 8) : [];
    const coverImage = d.coverImage && /^https?:\/\//i.test(d.coverImage) ? d.coverImage : images[0] || "";
    const codes = Array.isArray(d.codes) ? d.codes.map((c) => String(c).trim()).filter(Boolean).slice(0, 5) : [];
    const isDirectScraper = /官網|官方DM|PTT|快訊|官方 IG/.test(String(d.source || ""));

    // STRICT QUALITY GATE: Never publish text-only AI filler that links to a generic homepage/directory!
    // Every card MUST either come from a real direct scraper (poster/deep link), have verified promo codes,
    // OR have a real Google-Search-grounded deep link (not a generic brand homepage).
    if (!isDirectScraper && !coverImage && codes.length === 0) {
      if (!d._verifiedDeepLink || isGenericBrandUrl(resolvedUrl)) continue;
    }

    const key = `${d.brand}|${String(d.title).replace(/\s+/g, "").slice(0, 32)}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const items = Array.isArray(d.items)
      ? d.items
          .filter((it) => it && it.name)
          .map((it) => ({
            name: decodeHtml(String(it.name)).slice(0, 68),
            sub: decodeHtml(String(it.sub || "")).slice(0, 50),
            price: decodeHtml(String(it.price || "")).slice(0, 45),
            image: it.image && /^https?:\/\//i.test(it.image) ? it.image : "",
            url: it.url && /^https?:\/\//i.test(it.url) ? it.url : ""
          }))
          .slice(0, 24)
      : [];

    out.push({
      id: `dp_${todayIso.replace(/-/g, "")}_${i}`,
      brand: String(d.brand).slice(0, 20),
      domains: Array.isArray(d.domains) ? d.domains.map((x) => String(x).toLowerCase()).slice(0, 4) : [],
      category: validCats.has(d.category) ? d.category : detectCat(d.title),
      badge: String(d.badge || "限時優惠").slice(0, 10),
      tone: validTones.has(d.tone) ? d.tone : "hot",
      title: decodeHtml(String(d.title).trim()).slice(0, 85),
      summary: decodeHtml(String(d.summary || "").trim()).slice(0, 130),
      detailText: decodeHtml(String(d.detailText || "").trim()).slice(0, 900),
      coverImage,
      images,
      items,
      codes,
      startDate,
      endDate,
      url: resolvedUrl,
      source: String(d.source || "官方活動").slice(0, 24),
      score: Number.isFinite(Number(d.score)) ? Number(d.score) : 78
    });
  }

  out.sort((a, b) => (b.coverImage ? 1 : 0) - (a.coverImage ? 1 : 0) || b.score - a.score);
  return out;
}

async function main() {
  const todayInfo = getTaiwanDateInfo();
  console.log(`[DealPulse v3] Running for ${todayInfo.isoDate} (週${todayInfo.weekday})...`);

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.error("ERROR: GEMINI_API_KEY is not set!");
    process.exit(1);
  }

  const [pxDeals, fmDeals, sevenDeals, coolDeals, sbDeals, mcdDeals, phDeals, bkDeals, coDeals, cfDeals, lopiaDeals, p21Deals, sushiroDeals, kuraDeals, hotpotDeals, pttDeals, aiDeals] = await Promise.all([
    scrapePxMart(todayInfo.isoDate),
    scrapeFamilyMart(todayInfo.isoDate),
    scrapeSevenEleven(todayInfo.isoDate),
    scrapeCoolpc(todayInfo.isoDate),
    scrapeStarbucks(todayInfo.isoDate),
    scrapeMcDonalds(todayInfo.isoDate),
    scrapePizzaHut(todayInfo.isoDate),
    scrapeBurgerKing(todayInfo.isoDate),
    scrapeCostco(todayInfo.isoDate),
    scrapeCarrefour(todayInfo.isoDate),
    scrapeLopiaTaiwan(todayInfo.isoDate),
    scrape21Plus(todayInfo.isoDate),
    scrapeSushiro(todayInfo.isoDate),
    scrapeKuraSushi(todayInfo.isoDate),
    scrape12Hotpot(todayInfo.isoDate),
    scrapePttRichDeals(todayInfo.isoDate),
    runMultiCategoryAi(apiKey, todayInfo)
  ]);

  console.log(
    `[DealPulse v6.9] Counts -> PX:${pxDeals.length}, FM:${fmDeals.length}, 711:${sevenDeals.length}, Coolpc:${coolDeals.length}, SB:${sbDeals.length}, MCD:${mcdDeals.length}, PH:${phDeals.length}, BK:${bkDeals.length}, Costco:${coDeals.length}, Carrefour:${cfDeals.length}, LOPIA:${lopiaDeals.length}, 21Plus:${p21Deals.length}, Sushiro:${sushiroDeals.length}, Kura:${kuraDeals.length}, 12Hotpot:${hotpotDeals.length}, PTT:${pttDeals.length}, AI:${aiDeals.length}`
  );

  // Count how many real official poster deals each brand already has
  const directVisuals = [...pxDeals, ...sevenDeals, ...mcdDeals, ...coDeals, ...cfDeals, ...bkDeals, ...phDeals, ...p21Deals, ...sushiroDeals, ...kuraDeals, ...hotpotDeals, ...sbDeals, ...coolDeals, ...fmDeals, ...lopiaDeals, ...pttDeals];
  const visualCountByBrand = new Map();
  for (const d of directVisuals) {
    if (d.coverImage && d.brand) {
      visualCountByBrand.set(d.brand, (visualCountByBrand.get(d.brand) || 0) + 1);
    }
  }
  // Drop generic text-only AI filler for brands that already have rich official posters (keep AI cards with real promo codes!)
  const filteredAi = aiDeals.filter((d) => {
    const hasCodes = Array.isArray(d.codes) && d.codes.length > 0;
    if (hasCodes) return true;
    const visCount = visualCountByBrand.get(d.brand) || 0;
    return visCount < 2;
  });

  // Anti-wipeout protection: preserve ONLY high-quality, non-expired deals with real posters or codes
  let prevDeals = [];
  try {
    if (fs.existsSync(OUT_FILE)) {
      const oldJson = JSON.parse(fs.readFileSync(OUT_FILE, "utf8"));
      if (Array.isArray(oldJson?.deals)) {
        prevDeals = oldJson.deals.filter(
          (d) =>
            (!d.endDate || d.endDate >= todayInfo.isoDate) &&
            !isExpiredByText(d, todayInfo.isoDate) &&
            (d.coverImage || (Array.isArray(d.codes) && d.codes.length > 0))
        );
      }
    }
  } catch (_) {}

  const freshAll = [...directVisuals, ...filteredAi];
  const normBrand = (b) => String(b || "").replace(/福利中心|便利商店|購物網|購物|台灣|樂比亞|FamilyMart|Coolpc|Coupang|Costco|\s+/gi, "").toLowerCase();
  const freshBrands = new Set(freshAll.map((d) => normBrand(d.brand)));
  const preservedPrev = prevDeals.filter((d) => d.brand && !freshBrands.has(normBrand(d.brand)));
  if (preservedPrev.length > 0) {
    console.log(`[DealPulse v5] Preserved ${preservedPrev.length} still-valid deals from previous run for brands without fresh hits.`);
  }

  const combined = normalizeAllDeals([...freshAll, ...preservedPrev], todayInfo.isoDate);
  const withVisuals = combined.filter((d) => d.coverImage || d.items.length > 0).length;
  console.log(`[DealPulse v3] Final total: ${combined.length} deals (${withVisuals} with images/item catalogs).`);

  if (combined.length < 15) {
    throw new Error(`Too few deals (${combined.length}); aborting overwrite`);
  }

  const payload = {
    schemaVersion: 3,
    updatedAt: todayInfo.isoTimestamp,
    dateStr: todayInfo.isoDate,
    count: combined.length,
    deals: combined
  };

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(payload, null, 2), "utf8");
  console.log(`[DealPulse v3] Wrote ${OUT_FILE} successfully!`);
}

main().catch((err) => {
  console.error("[DealPulse v3] FATAL:", err.message);
  process.exit(1);
});
