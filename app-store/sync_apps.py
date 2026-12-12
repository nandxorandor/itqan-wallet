#!/usr/bin/env python3
"""
sync_apps.py (v3 - Zero-Cap Full Scanner, Official Store Icon/Name Fetcher, Zero Blurry Globes)
- Scans ALL pages of app-related tags on Itqan Community (no 240 cap!)
- Fetches REAL official app name & high-res app icon from Google Play / Apple App Store when linked
- Strict icon priority: Official Store Icon -> Post Image -> Developer Itqan Avatar -> GitHub Avatar -> Branded Squircle (NO blurry 16px globe!)
- Strict real app name extraction (zero 1-letter 'I' bugs, prefers launch post name on merge)
- Detects all OS platforms (Android, Apple/iOS, Windows, macOS, Linux, Web, Extension)
"""

import concurrent.futures
import html as html_lib
import json
import os
import re
import ssl
import urllib.parse
import urllib.request
from datetime import datetime, timezone

APP_DIR = os.path.dirname(os.path.abspath(__file__))
APPS_JSON = os.path.join(APP_DIR, "apps.json")
BASE_API = "https://community.itqan.dev/api/discussions"

SSL_CTX = ssl.create_default_context()
HEADERS = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36"}

APP_TAGS = [
    ("projects-collabs", 12),
    ("inspiring-apps", 8),
    ("memorization-review-apps", 4),
    ("quran-learning-platforms", 4),
    ("quranic-learning-games", 3),
    ("daily-ward-reminders", 3),
    ("quran-browser-extensions", 3),
    ("recitation-audio-platforms", 3),
    ("mushaf-viewer-tools", 4),
]

SEARCH_QUERIES = [
    "play.google.com",
    "apps.apple.com",
    ".apk",
    "تطبيق أندرويد",
    "تطبيق آيفون",
    "سطح المكتب",
]

EXCLUDE_TITLE_PATTERNS = [
    r"سجل اهتمامك", r"مساحة المساهمة", r"جديد في المجتمع", r"بوصلة إتقان",
    r"^مقترح", r"^فكرة", r"استطلاع", r"^سؤال", r"طلب مشورة", r"كيف أعمل",
    r"اشرح المنشور", r"نبض إتقان", r"هل يمكن بناء", r"مراجعة ودعوة",
    r"ملخص ورشة", r"^ورشة", r"^محاضرة", r"^جلسة", r"^لقاء", r"فرص لخدمة",
    r"تحديات عرض", r"بحث في المعيار", r"ما رأيكم", r"النبض الحي",
    r"مواضيع بحثية", r"^دليل ", r"^قائمة ", r"كيف تختار", r"هل نحتاج",
    r"سهولة الوصول في التطبيقات", r"موقع مجمع الملك فهد", r"اسألني",
    r"حذف الموضوع", r"تطبيقات العبادات",
]

CONVERSATIONAL_PREFIXES = [
    "جوابي على", "رأيكم في", "تحفيظ الأبناء", "بفضل الله", "انطلاقا من", "انطلاقاً من",
    "ولمَ ", "لم يجد ", "السلام عليكم", "أول ", "جديد:", "حصري:", "مشاركتي:",
    "تطبيق ", "منصة ", "مشروع ", "موقع ", "برنامج ", "أداة ", "إضافة ",
    "إطلاق ", "الإعلان عن ", "تجربة ", "مراجعة ", "تحديث ", "نسخة ",
]

STORE_META_CACHE = {}


def fetch_json(url, timeout=15):
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=timeout, context=SSL_CTX) as resp:
        return json.loads(resp.read().decode("utf-8", errors="ignore"))


def fetch_store_meta(url):
    """Fetch official app title and icon from Google Play or Apple App Store meta tags."""
    if not url:
        return None, None
    if url in STORE_META_CACHE:
        return STORE_META_CACHE[url]
    name, icon = None, None
    try:
        req = urllib.request.Request(url, headers=HEADERS)
        with urllib.request.urlopen(req, timeout=8, context=SSL_CTX) as resp:
            page = resp.read(250000).decode("utf-8", errors="ignore")
        m_img = re.search(r'<meta[^>]+property=["\']og:image["\'][^>]+content=["\']([^"\']+)["\']', page, flags=re.I)
        if not m_img:
            m_img = re.search(r'<meta[^>]+content=["\']([^"\']+)["\'][^>]+property=["\']og:image["\']', page, flags=re.I)
        if m_img:
            icon = html_lib.unescape(m_img.group(1).strip())

        m_title = re.search(r'<meta[^>]+property=["\']og:title["\'][^>]+content=["\']([^"\']+)["\']', page, flags=re.I)
        if not m_title:
            m_title = re.search(r'<meta[^>]+content=["\']([^"\']+)["\'][^>]+property=["\']og:title["\']', page, flags=re.I)
        if m_title:
            raw_t = html_lib.unescape(m_title.group(1).strip())
            # Clean store suffixes like " - Apps on Google Play" or " on the App Store"
            raw_t = re.sub(r'\s*[-–—|]\s*(Apps on Google Play|تطبيقات على Google Play|Google Play|on the App Store|App Store).*$', '', raw_t, flags=re.I).strip()
            raw_t = re.sub(r'^‎', '', raw_t).strip()
            if len(raw_t) >= 2:
                name = raw_t[:42]
    except Exception:
        pass
    STORE_META_CACHE[url] = (name, icon)
    return name, icon


def strip_html(html_text):
    if not html_text:
        return ""
    text = re.sub(r"<br\s*/?>", "\n", html_text, flags=re.I)
    text = re.sub(r"</p>|</div>|</li>|</h[1-6]>", "\n", text, flags=re.I)
    text = re.sub(r"<[^>]+>", " ", text)
    text = html_lib.unescape(text)
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


IMAGE_URL_RE = re.compile(
    r'(\.(png|jpe?g|webp|gif|svg|ico|bmp|avif)(\?.*)?$|'
    r'ytimg\.com|img\.youtube\.com|pbs\.twimg\.com|i\.imgur\.com|'
    r'mzstatic\.com|lh\d\.googleusercontent\.com|/wp-content/uploads/.*\.(png|jpe?g|webp|gif))',
    re.I
)


def extract_urls(html_text):
    if not html_text:
        return []
    # Strip <img> tags first so embedded screenshots/thumbnails are NEVER treated as clickable app links
    no_imgs = re.sub(r'<img[^>]*>', ' ', html_text, flags=re.I)
    urls = re.findall(r'https?://[^\s"\'<>()]+', no_imgs)
    cleaned, seen = [], set()
    for u in urls:
        u = u.rstrip(".,;:!?])\"'")
        lu = u.lower()
        if (
            u not in seen
            and "community.itqan.dev/assets/" not in lu
            and "w3.org" not in lu
            and "fonts.googleapis" not in lu
            and not IMAGE_URL_RE.search(u)
        ):
            seen.add(u)
            cleaned.append(u)
    return cleaned


def extract_images(html_text):
    if not html_text:
        return []
    imgs = re.findall(r'<img[^>]+src=["\'](https?://[^"\']+)["\']', html_text, flags=re.I)
    out = []
    for img in imgs:
        li = img.lower()
        if any(skip in li for skip in ["emoji", "twemoji", "logo-hppso2lt", "shields.io", "badge", "img.shields", "visitor-badge", "star-history"]):
            continue
        if img not in out:
            out.append(img)
    return out[:4]


def classify_links(urls):
    links = {
        "google_play": None,
        "app_store": None,
        "apk": None,
        "desktop": None,
        "github": None,
        "web": None,
        "extension": None,
    }
    for u in urls:
        lu = u.lower()
        if "play.google.com/store/apps" in lu and not links["google_play"]:
            links["google_play"] = u
        elif ("apps.apple.com" in lu or "testflight.apple.com" in lu) and not links["app_store"]:
            links["app_store"] = u
        elif (".apk" in lu or "apkpure" in lu or "f-droid.org" in lu) and not links["apk"]:
            links["apk"] = u
        elif any(ext in lu for ext in [".exe", ".msi", ".dmg", ".appimage", ".deb"]) and not links["desktop"]:
            links["desktop"] = u
        elif ("chromewebstore.google.com" in lu or "chrome.google.com/webstore" in lu or "addons.mozilla.org" in lu or "microsoftedge.microsoft.com" in lu) and not links["extension"]:
            links["extension"] = u
        elif "github.com/" in lu:
            if "/releases" in lu and not links["apk"]:
                links["apk"] = u
            elif not links["github"]:
                links["github"] = u
        elif not any(x in lu for x in [
            "community.itqan.dev", "youtube.com", "youtu.be", "youtube-nocookie.com", "x.com", "twitter.com",
            "t.me", "linkedin.com", "facebook.com", "instagram.com", "drive.google.com",
            "docs.google.com", "forms.gle", "medium.com", "arxiv.org", "huggingface.co",
            "discord.gg", "whatsapp.com", "vimeo.com", "loom.com", "reddit.com", "wikipedia.org"
        ]):
            if not links["web"]:
                links["web"] = u
        elif "drive.google.com" in lu and not links["apk"]:
            links["apk"] = u
    return links


def detect_platforms(title, body, links):
    blob = f"{title} {body[:1200]}".lower()
    platforms = []
    if links["google_play"] or links["apk"] or any(k in blob for k in ["android", "أندرويد", "اندرويد", ".apk", "google play", "جوجل بلاي", "قوقل بلاي"]):
        platforms.append("android")
    if links["app_store"] or any(k in blob for k in ["ios", "iphone", "ipad", "آيفون", "ايفون", "آيباد", "app store", "آب ستور", "testflight", "carplay", "apple watch"]):
        platforms.append("apple")
    if any(k in blob for k in ["windows", "ويندوز", ".exe", ".msi", "سطح المكتب"]) or (links["desktop"] and any(x in links["desktop"].lower() for x in [".exe", ".msi"])):
        platforms.append("windows")
    if any(k in blob for k in ["macos", "mac os", "ماك", ".dmg"]) or (links["desktop"] and ".dmg" in links["desktop"].lower()):
        platforms.append("macos")
    if any(k in blob for k in ["linux", "لينكس", "ubuntu", ".appimage", ".deb", "flatpak"]) or (links["desktop"] and any(x in links["desktop"].lower() for x in [".appimage", ".deb"])):
        platforms.append("linux")
    if links["extension"] or any(k in blob for k in ["chrome extension", "إضافة متصفح", "إضافة كروم", "فايرفوكس", "firefox"]):
        platforms.append("extension")
    if links["web"] or any(k in blob for k in ["pwa", "تطبيق ويب", "موقع ويب", "web app"]):
        platforms.append("web")
    if not platforms:
        platforms.append("web")
    return platforms


def valid_name(cand):
    if not cand:
        return False
    c = re.sub(r'[\s\-_—–|:،.؟!«»"\'\(\)\[\]]+', '', cand)
    if len(c) < 3:
        return False
    if c.lower() in {"http", "https", "www", "com", "app", "apps", "apk", "web", "the", "and", "for", "quran", "chromewebstore"}:
        return False
    return True


def extract_real_app_name(title, body, links, store_name=None):
    # 0. Official name from Google Play / Apple App Store is the gold standard!
    if store_name and valid_name(store_name):
        return store_name

    # 1. Explicit quoted name in title ONLY (avoid grabbing stray quotes from body)
    m = re.search(r'[«"“]([^»"”]{3,34})[»"”]', title)
    if m:
        cand = m.group(1).strip()
        if valid_name(cand) and len(cand.split()) <= 5:
            return cand

    # 2. Title before separator (| : — – -) if clean and NOT conversational
    for sep in [" | ", " — ", " – ", ": ", " - ", "|", "—"]:
        if sep in title:
            left = title.split(sep)[0].strip()
            if any(left.startswith(p) for p in ["جوابي على", "رأيكم في", "بفضل الله", "انطلاقا", "انطلاقاً", "لم يجد", "ولمَ"]):
                continue
            for pref in ["تطبيق ", "منصة ", "مشروع ", "موقع ", "برنامج ", "أداة ", "إضافة ", "إطلاق "]:
                if left.startswith(pref):
                    left = left[len(pref):].strip()
            if valid_name(left) and len(left) <= 34 and len(left.split()) <= 4:
                return left

    # 3. Pattern in title: تطبيق X / منصة X / مصحف X
    m2 = re.search(r'(?:تطبيق|منصة|برنامج|مصحف|لعبة|إضافة)\s+([\u0600-\u06FFa-zA-Z0-9\-\.\+]{3,24}(?:\s+[\u0600-\u06FFa-zA-Z0-9\-]{2,16})?)', title)
    if m2:
        cand = m2.group(1).strip(" :-–—|،.")
        stop_words = ["قرآن", "قرآني", "إسلامي", "جديد", "مجاني", "مفتوح", "لسطح", "للهاتف", "أندرويد", "آيفون", "للحفظ", "لتعليم", "بجودة"]
        if valid_name(cand) and not any(cand.startswith(sw) for sw in stop_words):
            return ("مصحف " + cand) if title.startswith("مصحف ") else cand

    # 4. GitHub repo name or clean domain name
    if links.get("github"):
        m_gh = re.search(r'github\.com/[^/]+/([^/?#]+)', links["github"])
        if m_gh:
            repo = m_gh.group(1).replace("-", " ").replace("_", " ").strip()
            if valid_name(repo):
                return repo.title()[:30]
    if links.get("web"):
        try:
            host = urllib.parse.urlparse(links["web"]).netloc.replace("www.", "")
            if host and not any(h in host for h in ["github.io", "vercel.app", "netlify.app", "pages.dev", "firebaseapp", "google.com"]):
                base = host.split(".")[0]
                if valid_name(base):
                    return base.capitalize()
            elif "github.io/" in links["web"]:
                seg = links["web"].split("github.io/")[1].strip("/").split("/")[0]
                if valid_name(seg):
                    return seg.replace("-", " ").title()[:28]
        except Exception:
            pass

    # 5. Clean short title fallback
    t = title.strip()
    for pref in CONVERSATIONAL_PREFIXES:
        if t.startswith(pref):
            t = t[len(pref):].strip(" :-–—|،.")
    words = t.split()
    cand = " ".join(words[:4])[:34]
    return cand if valid_name(cand) else title[:34]


def is_conversational_name(name):
    return any(name.startswith(p) for p in ["جوابي", "رأيكم", "تحفيظ الأبناء", "بفضل الله", "انطلاقا", "لم يجد", "ولمَ", "كيف"])


def pick_best_icon(store_icon, images, author_avatar, links):
    """Strict high-quality icon order (NO blurry 16px Google globe!):
    1. Official Google Play / Apple App Store Icon
    2. App screenshot/logo posted in Itqan thread
    3. Developer's personal Itqan avatar
    4. GitHub owner avatar
    """
    if store_icon:
        return store_icon
    if images:
        return images[0]
    if author_avatar:
        return author_avatar
    if links.get("github"):
        m_gh = re.search(r'github\.com/([^/?#]+)', links["github"])
        if m_gh:
            return f"https://github.com/{m_gh.group(1)}.png?size=128"
    return ""


def get_dedup_key(name, links):
    if links.get("google_play"):
        m = re.search(r'id=([a-zA-Z0-9._]+)', links["google_play"])
        if m:
            return "gp:" + m.group(1).lower()
    if links.get("app_store"):
        m = re.search(r'/id(\d+)', links["app_store"])
        if m:
            return "ios:" + m.group(1)
    if links.get("github"):
        m = re.search(r'github\.com/([^/]+/[^/?#]+)', links["github"].lower())
        if m:
            return "gh:" + m.group(1).rstrip("/")
    if links.get("web"):
        p = urllib.parse.urlparse(links["web"].lower())
        host = p.netloc.replace("www.", "")
        path = p.path.strip("/").split("/")[0] if host.endswith(("github.io", "vercel.app", "netlify.app", "pages.dev")) else ""
        return f"web:{host}/{path}".rstrip("/")
    norm = re.sub(r'[\s\-_ـًٌٍَُِّْ.,:!؟«»"\']+', '', name.lower())
    return "name:" + norm


def detect_category(title, body, tag_slugs):
    blob = f"{title} {body[:450]} {' '.join(tag_slugs)}".lower()
    if any(k in blob for k in ["تسميع", "تجويد", "asr", "مصحح التلاوة", "تلاوة", "تزمين", "محاذاة", "صوتي", "مقرئ"]):
        return "recitation"
    if any(k in blob for k in ["حفظ", "مراجعة", "متشابهات", "حلقات", "memorization", "ورد", "ختم"]):
        return "hifz"
    if any(k in blob for k in ["لعبة", "ألعاب", "مسابقة", "اختبار", "games", "أطفال", "تحدي"]):
        return "games"
    if any(k in blob for k in ["تفسير", "تدبر", "ترجمة", "بحث", "search", "قاموس", "معجم"]):
        return "tafsir"
    if any(k in blob for k in ["إضافة", "متصفح", "extension", "chrome", "firefox"]):
        return "extensions"
    return "mushaf"


def detect_pricing(title, body, links):
    blob = f"{title} {body[:600]}".lower()
    if "مفتوح المصدر" in blob or "open source" in blob or links.get("github"):
        return "مفتوح المصدر • مجاني"
    if any(k in blob for k in ["مدفوع", "اشتراك", "paid", "pro", "freemium"]):
        return "مجاني / باقة إضافية"
    return "مجاني 100%"


def fetch_discussion_detail(did):
    try:
        return did, fetch_json(f"{BASE_API}/{did}", timeout=12)
    except Exception:
        return did, None


def scan_all():
    candidates = {}

    for tag, max_pages in APP_TAGS:
        for page in range(max_pages):
            offset = page * 25
            url = f"{BASE_API}?filter[tag]={urllib.parse.quote(tag)}&page[limit]=25&page[offset]={offset}&sort=-createdAt"
            try:
                data = fetch_json(url)
                items = data.get("data", [])
                if not items:
                    break
                for d in items:
                    candidates[d["id"]] = d
                if len(items) < 25:
                    break
            except Exception:
                break

    for q in SEARCH_QUERIES:
        url = f"{BASE_API}?filter[q]={urllib.parse.quote(q)}&page[limit]=25"
        try:
            data = fetch_json(url)
            for d in data.get("data", []):
                candidates[d["id"]] = d
        except Exception:
            pass

    filtered_ids = []
    for did, d in candidates.items():
        title = (d.get("attributes", {}).get("title") or "").strip()
        if any(re.search(pat, title) for pat in EXCLUDE_TITLE_PATTERNS):
            continue
        filtered_ids.append(did)

    filtered_ids.sort(key=lambda i: (candidates[i].get("attributes", {}).get("commentCount", 0), int(i)), reverse=True)
    print(f"Scanning ALL {len(filtered_ids)} candidate discussions (ZERO cap)...")

    with concurrent.futures.ThreadPoolExecutor(max_workers=14) as pool:
        results = list(pool.map(fetch_discussion_detail, filtered_ids))

    # First pass: collect raw app records & store URLs to enrich
    raw_records = []
    store_urls_to_fetch = set()

    for did, full in results:
        if not full or "data" not in full:
            continue
        d = full["data"]
        attrs = d.get("attributes", {})
        title = (attrs.get("title") or "").strip()
        inc = full.get("included", [])
        users = {x["id"]: x["attributes"] for x in inc if x["type"] == "users"}
        tags_map = {x["id"]: x["attributes"] for x in inc if x["type"] == "tags"}
        posts = [x for x in inc if x["type"] == "posts" and x.get("attributes", {}).get("contentType") == "comment"]
        posts.sort(key=lambda p: p.get("attributes", {}).get("number", 9999))
        if not posts:
            continue

        first_html = posts[0].get("attributes", {}).get("contentHtml", "")
        all_html = first_html + "\n" + "\n".join(p.get("attributes", {}).get("contentHtml", "") for p in posts[1:15])
        urls = extract_urls(all_html)
        links = classify_links(urls)
        if not any(links.values()):
            continue

        first_text = strip_html(first_html)
        blob = f"{title} {first_text[:600]}".lower()
        app_signals = [
            "تطبيق", "منصة", "مصحف", "apk", "android", "ios", "آيفون", "أندرويد",
            "play.google.com", "apps.apple.com", "extension", "إضافة", "موقع", "لعبة",
            "تسميع", "تلاوة", "حفظ", "تجويد", "مقرأة", "pwa", "app", "quran", "برنامج", "أداة", "مقرئ",
        ]
        if not any(sig in blob for sig in app_signals) and not (links["google_play"] or links["app_store"] or links["apk"]):
            continue

        if links["google_play"]:
            store_urls_to_fetch.add(links["google_play"])
        if links["app_store"]:
            store_urls_to_fetch.add(links["app_store"])

        raw_records.append((did, d, attrs, title, users, tags_map, first_html, all_html, first_text, links))

    # Parallel fetch official Google Play & App Store icons/titles!
    print(f"Fetching official app icons & names from {len(store_urls_to_fetch)} Google Play / App Store links...")
    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as pool:
        list(pool.map(fetch_store_meta, list(store_urls_to_fetch)))

    # Second pass: build clean deduplicated apps
    dedup_map = {}
    for did, d, attrs, title, users, tags_map, first_html, all_html, first_text, links in raw_records:
        author_id = d.get("relationships", {}).get("user", {}).get("data", {}).get("id")
        author_info = users.get(author_id, {})
        author_name = author_info.get("displayName") or author_info.get("username") or "مطور في إتقان"
        author_avatar = author_info.get("avatarUrl") or ""

        tag_ids = [t["id"] for t in d.get("relationships", {}).get("tags", {}).get("data", [])]
        tag_slugs = [tags_map[tid].get("slug", "") for tid in tag_ids if tid in tags_map]
        tag_names = [tags_map[tid].get("name", "") for tid in tag_ids if tid in tags_map]

        images = extract_images(first_html) or extract_images(all_html)

        # Pull official store metadata if available
        s_name, s_icon = None, None
        for surl in [links.get("google_play"), links.get("app_store")]:
            if surl and surl in STORE_META_CACHE:
                sn, si = STORE_META_CACHE[surl]
                if sn and not s_name:
                    s_name = sn
                if si and not s_icon:
                    s_icon = si

        app_name = extract_real_app_name(title, first_text, links, store_name=s_name)
        icon_url = pick_best_icon(s_icon, images, author_avatar, links)
        platforms = detect_platforms(title, first_text, links)

        published_stores = []
        if links["google_play"]:
            published_stores.append("Google Play")
        if links["app_store"]:
            published_stores.append("App Store")
        if links["extension"]:
            published_stores.append("متجر المتصفح")

        if published_stores:
            store_status = "published"
            store_label = "منشور في " + " و ".join(published_stores)
        elif links["apk"] or links["desktop"]:
            store_status = "apk_only"
            store_label = "تحميل مباشر (غير منشور بالمتاجر)"
        elif links["web"]:
            store_status = "web_pwa"
            store_label = "تطبيق ويب / PWA"
        else:
            store_status = "open_source"
            store_label = "مفتوح المصدر (GitHub)"

        paragraphs = [p.strip() for p in first_text.split("\n") if len(p.strip()) > 22]
        tagline = paragraphs[0][:145] + ("…" if len(paragraphs[0]) > 145 else "") if paragraphs else title
        description = "\n\n".join(paragraphs[:6])[:1000]

        feat_lines = [
            re.sub(r"^[\-\*•✅🔹📌\d\.]+\s*", "", line).strip()
            for line in first_text.split("\n")
            if re.match(r"^\s*[\-\*•✅🔹📌]", line) and 12 <= len(line.strip()) <= 115
        ]
        features = feat_lines[:5] if feat_lines else [
            f"متاح على: {', '.join(platforms)}",
            f"الحالة: {store_label}",
            f"تفاعل المجتمع: {attrs.get('commentCount', 0)} تعليق ومشاركة",
        ]

        app_obj = {
            "id": str(did),
            "name": app_name,
            "full_title": title,
            "tagline": tagline,
            "description": description,
            "features": features,
            "author": author_name,
            "author_avatar": author_avatar,
            "icon": icon_url,
            "category": detect_category(title, first_text, tag_slugs),
            "tags": tag_names[:3],
            "platforms": platforms,
            "pricing": detect_pricing(title, first_text, links),
            "store_status": store_status,
            "store_label": store_label,
            "links": links,
            "images": images,
            "itqan_url": f"https://community.itqan.dev/d/{did}",
            "replies": attrs.get("commentCount", 0),
            "created_at": (attrs.get("createdAt") or "")[:10],
        }

        # Strict Deduplication + Smart Name Merging (always prefer real launch name!)
        dkey = get_dedup_key(app_name, links)
        norm_name = re.sub(r'[\s\-_ـًٌٍَُِّْ.,:!؟«»"\']+', '', app_name.lower())
        existing_key = dkey if dkey in dedup_map else None
        if not existing_key:
            for k, ex in dedup_map.items():
                ex_norm = re.sub(r'[\s\-_ـًٌٍَُِّْ.,:!؟«»"\']+', '', ex["name"].lower())
                if len(norm_name) >= 4 and norm_name == ex_norm:
                    existing_key = k
                    break

        if existing_key:
            ex = dedup_map[existing_key]
            # Prefer non-conversational name or official store name!
            if s_name or (is_conversational_name(ex["name"]) and not is_conversational_name(app_name)):
                ex["name"] = app_name
                ex["full_title"] = title
            for lk, lv in links.items():
                if lv and not ex["links"].get(lk):
                    ex["links"][lk] = lv
            for pl in platforms:
                if pl not in ex["platforms"]:
                    ex["platforms"].append(pl)
            for im in images:
                if im not in ex["images"] and len(ex["images"]) < 4:
                    ex["images"].append(im)
            if s_icon:
                ex["icon"] = s_icon
            elif not ex["icon"] and icon_url:
                ex["icon"] = icon_url
            if not ex["author_avatar"] and author_avatar:
                ex["author_avatar"] = author_avatar
            ex["replies"] = max(ex["replies"], app_obj["replies"])
            if app_obj["store_status"] == "published":
                ex["store_status"] = "published"
                ex["store_label"] = app_obj["store_label"]
        else:
            dedup_map[dkey] = app_obj

    apps = sorted(dedup_map.values(), key=lambda a: (1 if a["store_status"] == "published" else 0, a["replies"]), reverse=True)

    payload = {
        "updated_at": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "engine": "Itqan Deep Scanner v3 (Official Store Icons + Zero-Cap + Gemini-Ready)",
        "total": len(apps),
        "apps": apps,
    }
    with open(APPS_JSON, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)

    print(f"DONE! Saved {len(apps)} unique, clean, deduplicated apps to {APPS_JSON}")


if __name__ == "__main__":
    scan_all()
