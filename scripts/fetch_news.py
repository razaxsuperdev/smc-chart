"""Collect instrument-specific news and the economic calendar into data/news.json.

Runs in GitHub Actions (no API keys). Sources: Google News RSS searches, Yahoo Finance
ticker RSS, Federal Reserve and ECB press-release RSS, ForexFactory weekly calendar JSON.
Each headline is kept only if it concerns the instrument, then scored with simple
themes (Fed hawkish/dovish, inflation, jobs, risk-on/off, dollar/euro moves...) mapped
to the instrument's likely price direction.
"""
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from email.utils import parsedate_to_datetime
from datetime import datetime, timezone

UA = "Mozilla/5.0 (compatible; smc-dashboard/1.0)"
NOW = time.time()
MAX_AGE = 3 * 86400


def get(url, timeout=20):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def gnews(q):
    return "https://news.google.com/rss/search?" + urllib.parse.urlencode(
        {"q": q + " when:3d", "hl": "en-US", "gl": "US", "ceid": "US:en"})


def yahoo(sym):
    return "https://feeds.finance.yahoo.com/rss/2.0/headline?" + urllib.parse.urlencode(
        {"s": sym, "region": "US", "lang": "en-US"})


FED = "https://www.federalreserve.gov/feeds/press_all.xml"
ECB = "https://www.ecb.europa.eu/rss/press.html"
FF = "https://nfs.faireconomy.media/ff_calendar_thisweek.json"

MEGA = r"nvidia|apple|microsoft|amazon|alphabet|google|meta|tesla|broadcom"
FEDW = r"\bfed\b|fomc|federal reserve|jerome powell|kevin warsh|\bwarsh\b|fed chair\w*|powell (?:says|said|signals|warns|hints|testif\w*|speech|remarks)"
ECBW = r"european central bank|lagarde|\becb (?:rate|rates|policy|president|hike|hikes|cut|cuts|holds|decision|meeting|officials?|warns?|says|minutes|chief|governing|board member|'s)"
MACRO_US = FEDW + r"|inflation|\bcpi\b|\bpce\b|\bppi\b|payrolls|jobs report|nonfarm|jobless claims|treasury|yields|recession|tariff|\bgdp\b"

INSTR = {
    "SPY": {
        "feeds": [("Yahoo Finance", yahoo("SPY")), ("Yahoo Finance", yahoo("^GSPC")),
                  ("Google News", gnews('"S&P 500" OR "Wall Street" OR "stock market"')),
                  ("Google News", gnews('"Federal Reserve" OR Powell OR "US inflation" OR "jobs report"')),
                  ("Federal Reserve", FED)],
        "kw": r"s&p|\bspx\b|\bspy\b|wall street|stock market|\bstocks\b|equities|\bdow\b|" + MACRO_US,
        "cur": ["USD"],
    },
    "QQQ": {
        "feeds": [("Yahoo Finance", yahoo("QQQ")), ("Yahoo Finance", yahoo("^NDX")),
                  ("Google News", gnews('Nasdaq OR "tech stocks" OR Nvidia OR "Magnificent Seven"')),
                  ("Google News", gnews('"Federal Reserve" OR Powell OR "US inflation" OR "Treasury yields"')),
                  ("Federal Reserve", FED)],
        "kw": r"nasdaq|\bqqq\b|\bndx\b|tech stocks|chipmakers?|semiconductors?|\bai stocks\b|wall street|\bstocks\b|" + MACRO_US + "|" + MEGA,
        "cur": ["USD"],
    },
    "EUR/USD": {
        "feeds": [("Yahoo Finance", yahoo("EURUSD=X")),
                  ("Google News", gnews('"EUR/USD" OR "euro dollar" OR "euro falls" OR "euro rises"')),
                  ("Google News", gnews('ECB OR Lagarde OR "eurozone inflation"')),
                  ("Google News", gnews('"Federal Reserve" OR Powell OR "US dollar" OR "US inflation"')),
                  ("Federal Reserve", FED), ("ECB", ECB)],
        "kw": r"eur/usd|eurusd|\beuro\b|eurozone|euro area|german (?:inflation|cpi|gdp|ifo|zew|pmi|economy)|us dollar|u\.s\. dollar|dollar index|\bdxy\b|greenback|\bdollar\b|" + ECBW + "|" + MACRO_US,
        "cur": ["USD", "EUR"],
    },
}

# theme -> regex (lower-case headline). near(): subject followed by the verb within 3 words,
# so "futures fall as yields jump" is not read as "futures ... jump".
def near(subj, verbs, gap=3):
    return r"\b(?:" + subj + r")\b\W+(?:[\w'&/.-]+\W+){0," + str(gap) + r"}?(?:" + verbs + r")\b"


HIGHS = r"|(?:fresh|new|record) [\w-]*\s?highs?|(?:hits?|tests?|reach\w*|at|to|near) (?:a |its |fresh |new )?[\w-]*\s?(?:\d+-\w+\s)?highs?|highest"
LOWS = r"|(?:fresh|new) [\w-]*\s?lows?|(?:hits?|tests?|reach\w*|at|to|near) (?:a |its |fresh |new )?[\w-]*\s?(?:\d+-\w+\s)?lows?|lowest|under pressure"
UP = r"rall(?:y|ies|ied)|surges?|surged|gains?|gained|rises?|rose|climbs?|climbed|records?|jumps?|jumped|rebounds?|rebounded|higher|soars?|soared|advances?|strengthens?|firms?"
DOWN = r"falls?|fell|drops?|dropped|slides?|slid|tumbles?|tumbled|sinks?|sank|plunges?|plunged|sell-?offs?|slumps?|slumped|loses?|lost|lower|retreats?|retreated|declines?|declined|slips?|slipped|weakens?|weakened|sheds?"
CB_US = r"fed|fomc|federal reserve|fed's|fed officials?|fed chair\w*|jerome powell|powell|kevin warsh|warsh"
CB_EU = r"ecb|lagarde|european central bank|ecb's"
HAWK = r"hikes?|hiking|hawkish|higher for longer|raises? rates|rate increases?|tighten\w*|no rush to cut|delay\w* (?:rate )?cuts|fewer cuts|pushes? back on (?:rate )?cuts|holds? rates (?:steady|high)"
DOVE = r"cuts?|cutting|dovish|lower rates|easing|eases|signals? cuts?"
NOCUT = re.compile(r"no rush to cut|delay\w* (?:rate )?cuts|fewer cuts|pushes? back on (?:rate )?cuts|not (?:to )?cut|won't cut|rules? out (?:rate )?cuts")
THEMES = {
    "fed_hawkish": near(CB_US, HAWK, 6) + r"|(?:rate )?hike (?:expectations|bets)|hike bets|bets on (?:a )?(?:fed )?hike" + r"|hawkish\W+(?:\w+\W+){0,3}?(?:fed|powell)\b",
    "fed_dovish": near(CB_US, DOVE, 6) + r"|dovish\W+(?:\w+\W+){0,3}?(?:fed|powell)\b",
    "ecb_hawkish": near(CB_EU, HAWK, 6),
    "ecb_dovish": near(CB_EU, DOVE, 6),
    "infl_hot": near(r"inflation|cpi|pce|ppi|consumer prices", r"hotter|accelerat\w*|jumps?|surges?|rises? more|tops|beats|sticky|heats? up|higher than expected|above (?:forecasts?|expectations)", 5) + r"|\b(?:hot|hotter)\W+(?:\w+\W+)?(?:inflation|cpi)\b",
    "infl_cool": near(r"inflation|cpi|pce|ppi|consumer prices", r"cools?|cooled|slows?|slowed|eases?|eased|easing|falls?|fell|softer|decelerat\w*|lower than expected|below (?:forecasts?|expectations)", 5) + r"|\b(?:cool|cooler|soft|softer)\W+(?:\w+\W+)?(?:inflation|cpi)\b",
    "jobs_strong": near(r"payrolls|jobs report|nonfarm|hiring|labor market|job growth|employers", r"beats?|strong|surges?|jumps?|robust|tops|blowout|adds?|added", 4) + r"|\b(?:strong|robust|hot|blowout)\W+(?:\w+\W+)?(?:jobs|payrolls|hiring)\b|unemployment (?:rate )?(?:falls|drops|declines)|jobless claims (?:\w+ )?(?:fall|falls|fell|drop|drops|plunge|plunges|decline|declines|lowest)",
    "jobs_weak": near(r"payrolls|jobs report|nonfarm|hiring|labor market|job growth", r"miss\w*|weak\w*|slows?|cools?|falls?|disappoint\w*|stall\w*", 4) + r"|\b(?:weak|soft|disappointing|tepid)\W+(?:\w+\W+)?(?:jobs|payrolls|hiring)\b|unemployment (?:rate )?(?:rises|jumps|climbs)|jobless claims (?:\w+ )?(?:rise|rises|jump|jumps|climb|climbs|surge|surges|highest)|\blayoffs\b",
    "stocks_up": near(r"stocks|wall street|s&p 500|s&p|nasdaq|dow|equities|futures|index", UP + HIGHS),
    "stocks_down": near(r"stocks|wall street|s&p 500|s&p|nasdaq|dow|equities|futures|index", DOWN + LOWS),
    "tech_up": near(MEGA + r"|chipmakers?|chips?|semiconductors?|tech|tech stocks", UP + r"|beats?|tops"),
    "tech_down": near(MEGA + r"|chipmakers?|chips?|semiconductors?|tech|tech stocks", DOWN + r"|miss\w*"),
    "usd_strong": near(r"dollar|greenback|(?<!/)usd(?!/)|dollar index|dxy", UP + HIGHS + r"|propel\w* (?:the )?(?:us )?dollar"),
    "usd_weak": near(r"dollar|greenback|(?<!/)usd(?!/)|dollar index|dxy", DOWN + LOWS),
    "eur_strong": near(r"euro|eur/usd|eurusd", UP + HIGHS + r"|upside target"),
    "eur_weak": near(r"euro|eur/usd|eurusd", DOWN + LOWS + r"|downside"),
    "yields_up": near(r"yields?|treasury yields|10-year", r"rises?|rose|climbs?|jumps?|surges?|spikes?|higher"),
    "yields_down": near(r"yields?|treasury yields|10-year", r"falls?|fell|drops?|slides?|retreats?|declines?|lower"),
    "risk_event": r"\btariffs?\b|trade war|\bshutdown\b|\bsanctions?\b|geopolitic\w*|recession fears|\bwar\b|\bdefault\b",
}
PAIRS = [("stocks_up", "stocks_down"), ("tech_up", "tech_down"), ("usd_strong", "usd_weak"), ("eur_strong", "eur_weak"),
         ("yields_up", "yields_down"), ("infl_hot", "infl_cool"), ("jobs_strong", "jobs_weak")]
LABEL = {
    "fed_hawkish": "Fed hawkish", "fed_dovish": "Fed dovish", "ecb_hawkish": "BCE hawkish",
    "ecb_dovish": "BCE dovish", "infl_hot": "inflație peste așteptări", "infl_cool": "inflație în scădere",
    "jobs_strong": "piața muncii puternică", "jobs_weak": "piața muncii slabă", "stocks_up": "acțiuni în creștere",
    "stocks_down": "acțiuni în scădere", "tech_up": "tech în creștere", "tech_down": "tech în scădere",
    "usd_strong": "dolar mai puternic", "usd_weak": "dolar mai slab", "eur_strong": "euro mai puternic",
    "eur_weak": "euro mai slab", "yields_up": "randamente în creștere", "yields_down": "randamente în scădere",
    "risk_event": "risc geopolitic / comercial",
}
# expected effect on each instrument's price
IMPACT = {
    "SPY": {"fed_hawkish": -1, "fed_dovish": 1, "infl_hot": -1, "infl_cool": 1, "jobs_strong": .3, "jobs_weak": -.3,
            "stocks_up": 1, "stocks_down": -1, "tech_up": .5, "tech_down": -.5, "yields_up": -.7, "yields_down": .7,
            "risk_event": -.5},
    "QQQ": {"fed_hawkish": -1, "fed_dovish": 1, "infl_hot": -1, "infl_cool": 1, "jobs_strong": .2, "jobs_weak": -.3,
            "stocks_up": .8, "stocks_down": -.8, "tech_up": 1, "tech_down": -1, "yields_up": -.8, "yields_down": .8,
            "risk_event": -.5},
    "EUR/USD": {"fed_hawkish": -1, "fed_dovish": 1, "ecb_hawkish": 1, "ecb_dovish": -1, "infl_hot": -.6,
                "infl_cool": .6, "jobs_strong": -.7, "jobs_weak": .7, "usd_strong": -1, "usd_weak": 1,
                "eur_strong": 1, "eur_weak": -1, "yields_up": -.5, "yields_down": .5, "risk_event": -.3},
}
EZ = re.compile(r"euro(zone| area)|german|france|italy|\becb\b|lagarde")


def parse_rss(raw, source):
    out = []
    root = ET.fromstring(raw)
    for it in root.iter("item"):
        title = (it.findtext("title") or "").strip()
        link = (it.findtext("link") or "").strip()
        pub = it.findtext("pubDate") or it.findtext("{http://purl.org/dc/elements/1.1/}date")
        src = it.find("source")
        name = src.text.strip() if src is not None and src.text else source
        if source == "Google News" and " - " in title:
            title = title.rsplit(" - ", 1)[0]
        try:
            ts = parsedate_to_datetime(pub).timestamp()
        except Exception:
            try:
                ts = datetime.fromisoformat(pub.replace("Z", "+00:00")).timestamp()
            except Exception:
                continue
        if title and link.startswith("http"):
            out.append({"t": int(ts), "title": title, "source": name, "url": link, "official": source in ("Federal Reserve", "ECB")})
    return out


US_CTX = re.compile(r"\bfed\b|wall street|s&p|nasdaq|stocks|\bus\b|u\.s\.|american|powell|treasury")


def score(sym, title):
    low = title.lower()
    found = {}
    for th, rx in THEMES.items():
        m = re.search(rx, low)
        if m:
            found[th] = m.end()  # where the verb lands: the first verb decides mixed headlines
    if "fed_dovish" in found and ("fed_hawkish" in found or NOCUT.search(low)):
        found.pop("fed_dovish")
        found.setdefault("fed_hawkish", 0)
    if "ecb_dovish" in found and "ecb_hawkish" in found:
        found.pop("ecb_dovish") if NOCUT.search(low) else found.pop("ecb_hawkish")
    for a, b in PAIRS:  # opposite moves on one subject: keep the one named first
        if a in found and b in found:
            found.pop(b if found[a] <= found[b] else a)
    ez = bool(EZ.search(low))
    hits, s = [], 0.0
    for th in sorted(found, key=found.get):
        macro = th in ("infl_hot", "infl_cool", "jobs_strong", "jobs_weak")
        if ez and macro and sym == "EUR/USD":
            w, tag = -IMPACT[sym].get(th, 0), " (zona euro)"
        elif ez and macro:
            continue  # euro-area data does not drive US indices
        else:
            w, tag = IMPACT[sym].get(th, 0), ""
        if w:
            hits.append(LABEL[th] + tag)
            s += w
    return max(-1.0, min(1.0, s)), hits


PROMO = re.compile(r"\bto buy\b|should you (?:buy|sell)|is it time to buy|(?:still )?a buy\??$|prediction:|could turn \$|worth in \d+ years|millionaire|\bquiz\b|unstoppable|which (?:ai |tech )?stock|retirees?|\bvs\.? |dividend stocks?|best stocks?|regains compliance|listing rule|minimum (?:closing )?bid|\(nasdaq:|\(nyse:|nasdaq-listed|price forecast —")
OTHER_FX = re.compile(r"pound|sterling|\bgbp\b|\byen\b|\bjpy\b|yuan|renminbi|\bpeso\b|rupee|\brial|dinar|franc\b|australian dollar|aussie|canadian dollar|loonie|new zealand dollar|kiwi|singapore dollar|hong kong dollar|taiwan dollar|lira|\bwon\b|ringgit|rupiah|stablecoin|bitcoin|crypto")
SINGLE = re.compile(r"\bceo\b|\bshares\b|merger|price target|\$\d+ target|investment bank|joins? (?:the )?s&p|debut|unusual volume|top movers|performed best|mortgage rates|crypto product|scam ads|stockholders")
FX_ONLY = re.compile(r"\bdollar\b|greenback|\bgold\b|bitcoin|crypto|stablecoin|\beuro\b|" + OTHER_FX.pattern)
STOCKW = re.compile(r"stocks|wall street|s&p|nasdaq|\bdow\b|equities|futures")
NOT_FED = re.compile(r"lake powell|powell river|lucy powell|kimberly powell|powell electronics")
NOT_ECB = re.compile(r"cricket|external commercial borrowing|\bt20\b|ecb facility")


def relevant(sym, cfg, it):
    low = it["title"].lower()
    if PROMO.search(low) or NOT_FED.search(low) or NOT_ECB.search(low):
        return False
    if sym in ("SPY", "QQQ"):
        if SINGLE.search(low):
            return False
        if FX_ONLY.search(low) and not STOCKW.search(low):
            return False
    if sym == "EUR/USD" and OTHER_FX.search(low) and not re.search(r"\beuro\b|eur/usd|eurusd|\becb\b", low):
        return False
    if it["official"]:
        return sym == "EUR/USD" or "ECB" not in it["source"]
    if not re.search(cfg["kw"], low):
        return False
    if sym in ("SPY", "QQQ") and EZ.search(low) and not US_CTX.search(low):
        return False
    return True


def select(sym, cfg, cand, limit=40):
    """Newest first: keep relevant headlines, drop near-duplicates, at most 4 per mega-cap."""
    items, seen, seen_words, ent_count = [], set(), [], {}
    for it in sorted(cand, key=lambda x: -x["t"]):
        if NOW - it["t"] > MAX_AGE or it["t"] > NOW + 600:
            continue
        low = it["title"].lower()
        key = re.sub(r"\W+", " ", low).strip()[:90]
        if key in seen or not relevant(sym, cfg, it):
            continue
        words = set(re.findall(r"[a-z0-9]{3,}", low))
        if any(len(words & w) / max(1, len(words | w)) >= .55 for w in seen_words):
            continue
        ents = set(re.findall(MEGA, low))
        if any(ent_count.get(e, 0) >= 4 for e in ents):
            continue
        for e in ents:
            ent_count[e] = ent_count.get(e, 0) + 1
        seen.add(key)
        seen_words.append(words)
        sc, why = score(sym, it["title"])
        items.append({**it, "score": round(sc, 2), "why": why})
        if len(items) >= limit:
            break
    return items


def main():
    cache = {}
    report = []
    data = {"updated": int(NOW), "instruments": {}, "calendar": [], "sources": report}
    for sym, cfg in INSTR.items():
        cand = []
        for source, url in cfg["feeds"]:
            if url not in cache:
                try:
                    cache[url] = parse_rss(get(url), source)
                    report.append({"source": source, "url": url, "ok": True, "n": len(cache[url])})
                except Exception as e:
                    cache[url] = []
                    report.append({"source": source, "url": url, "ok": False, "error": str(e)[:120]})
                time.sleep(1)
            cand += cache[url]
        data["instruments"][sym] = select(sym, cfg, cand)
    try:
        cal = json.loads(get(FF))
        for e in cal:
            if e.get("country") not in ("USD", "EUR") or e.get("impact") not in ("High", "Medium"):
                continue
            try:
                ts = datetime.fromisoformat(e["date"]).timestamp()
            except Exception:
                continue
            data["calendar"].append({"t": int(ts), "cur": e["country"], "title": e.get("title", ""),
                                     "impact": e["impact"], "forecast": e.get("forecast", ""),
                                     "previous": e.get("previous", ""), "actual": e.get("actual", "")})
        data["calendar"].sort(key=lambda x: x["t"])
        report.append({"source": "ForexFactory", "url": FF, "ok": True, "n": len(data["calendar"])})
    except Exception as e:
        report.append({"source": "ForexFactory", "url": FF, "ok": False, "error": str(e)[:120]})
        # keep the previous calendar rather than showing none
        try:
            with open("data/news.json") as f:
                data["calendar"] = json.load(f).get("calendar", [])
        except Exception:
            pass
    os.makedirs("data", exist_ok=True)
    with open("data/news.json", "w") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    for r in report:
        print(("OK  " if r["ok"] else "ERR ") + r["source"], r.get("n", r.get("error", "")), file=sys.stderr)


if __name__ == "__main__":
    main()
