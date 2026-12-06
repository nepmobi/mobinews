import fs from "node:fs";
import path from "node:path";

const FEEDS = [
  {
    indexTag: "S&P 500",
    url: "https://feeds.finance.yahoo.com/rss/2.0/headline?s=^GSPC,SPY&region=US&lang=en-US"
  },
  {
    indexTag: "Nasdaq-100",
    url: "https://feeds.finance.yahoo.com/rss/2.0/headline?s=^NDX,QQQ&region=US&lang=en-US"
  }
];

const IMPORTANT_KEYWORDS = [
  "s&p", "s&p 500", "sp500", "spy",
  "nasdaq", "nasdaq-100", "nasdaq 100", "qqq",
  "fed", "federal reserve", "rate", "rates", "yield", "yields", "treasury",
  "inflation", "cpi", "pce", "jobs", "payrolls", "unemployment",
  "earnings", "guidance", "selloff", "rally", "futures", "volatility", "vix",
  "nvidia", "microsoft", "apple", "meta", "amazon", "alphabet", "tesla", "broadcom"
];

function decodeXml(str = "") {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function formatUtc(dateObj) {
  return dateObj.toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

function formatNpt(dateObj) {
  const npt = new Date(dateObj.getTime() + (5 * 60 + 45) * 60 * 1000);
  const y = npt.getUTCFullYear();
  const m = String(npt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(npt.getUTCDate()).padStart(2, "0");
  const hh = String(npt.getUTCHours()).padStart(2, "0");
  const mm = String(npt.getUTCMinutes()).padStart(2, "0");
  return `${y}-${m}-${d} ${hh}:${mm} NPT`;
}

function parseRssItems(xmlText, indexTag) {
  const itemMatches = [...xmlText.matchAll(/<item>([\s\S]*?)<\/item>/gi)];
  return itemMatches.map((m, idx) => {
    const block = m[1];
    const title = decodeXml((block.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || "");
    const link = decodeXml((block.match(/<link>([\s\S]*?)<\/link>/i) || [])[1] || "");
    const pubDateRaw = decodeXml((block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i) || [])[1] || "");
    const desc = decodeXml((block.match(/<description>([\s\S]*?)<\/description>/i) || [])[1] || "");

    const parsedDate = pubDateRaw ? new Date(pubDateRaw) : new Date();
    const validDate = Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate;
    const publishedAt = formatUtc(validDate);
    const publishedAtNpt = formatNpt(validDate);

    const combined = `${title} ${desc}`.toLowerCase();
    const isImportant = IMPORTANT_KEYWORDS.some(kw => combined.includes(kw));

    return {
      id: `${indexTag.toLowerCase().replace(/[^a-z0-9]/g, "")}-${idx}-${Buffer.from(title).toString("base64").slice(0, 8)}`,
      indexTag,
      title,
      source: "Yahoo Finance",
      publishedAt,
      publishedAtNpt,
      summary: desc || title,
      fullText: desc
        ? `${desc}\n\nIndex Focus: ${indexTag}\nPublished: ${publishedAtNpt} (${publishedAt})`
        : `${title}\n\nIndex Focus: ${indexTag}\nPublished: ${publishedAtNpt} (${publishedAt})`,
      url: link,
      _isImportant: isImportant,
      _ts: validDate.getTime()
    };
  });
}

async function run() {
  const collected = [];

  for (const feed of FEEDS) {
    try {
      const res = await fetch(feed.url, {
        headers: { "User-Agent": "Mozilla/5.0 (compatible; IndexNewsBot/1.0)" }
      });
      if (!res.ok) continue;
      const xml = await res.text();
      const items = parseRssItems(xml, feed.indexTag).filter(item => item.title && item._isImportant);
      collected.push(...items);
    } catch (err) {
      console.error(`Failed feed ${feed.indexTag}:`, err.message);
    }
  }

  const seen = new Set();
  const deduped = collected
    .sort((a, b) => b._ts - a._ts)
    .filter(item => {
      const key = item.title.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 60);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 24)
    .map(({ _isImportant, _ts, ...rest }) => rest);

  const now = new Date();
  const payload = {
    generatedAt: `${formatNpt(now)} (${formatUtc(now)})`,
    articles: deduped
  };

  const outPath = path.resolve("news.json");
  fs.writeFileSync(outPath, JSON.stringify(payload, null, 2), "utf8");
  console.log(`Saved ${deduped.length} articles at ${payload.generatedAt}`);
}

run();