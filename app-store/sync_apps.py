#!/usr/bin/env python3
"""
sync_apps.py
Automated App Store / Exhibition Scanner for Itqan Community (متجر ومعرض تطبيقات إتقان).
Scans Itqan Community discussions AND their replies for Quranic apps (Android APK, Google Play,
Apple App Store, Web/PWA, Desktop, Browser Extensions), extracts icons/screenshots/descriptions,
optionally refines metadata via Google Gemini Free API (GEMINI_API_KEY), and writes apps.json.
"""

import json
import os
import re
import ssl
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone

APP_DIR = os.path.dirname(os.path.abspath(__file__))
APPS_JSON = os.path.join(APP_DIR, "apps.json")
BASE_API = "https://community.itqan.dev/api/discussions"
GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY", "").strip()

SSL_CTX = ssl.create_default_context()
HEADERS = {"User-Agent": "ItqanAppStoreBot/1.0 (+https://community.itqan.dev)"}

APP_TAGS = [
    "projects-collabs",
    "inspiring-apps",
    "memorization-review-apps",
    "quran-learning-platforms",
    "quranic-learning-games",
    "daily-ward-reminders",
    "quran-browser-extensions",
]

SEARCH_QUERIES = [
    "apk",
    "play.google.com",
    "apps.apple.com",
    "تطبيق أندرويد",
    "تطبيق آيفون",
]

EXCLUDE_TITLES = [
    "سجل اهتمامك", "مساحة المساهمة", "جديد في المجتمع", "بوصلة إتقان",
    "مقترح:", "استطلاع", "سؤال:", "طلب مشورة", "كيف أعمل", "اشرح المنشور",
    "نبض إتقان", "مقترح تحسين", "هل يمكن بناء", "مراجعة ودعوة", "ملخص ورشة",
]


def fetch_json(url, timeout=15):
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=timeout, context=SSL_CTX) as resp:
        return json.loads(resp.read().decode("utf-8", errors="ignore"))


def strip_html(html_text):
    if not html_text:
        return ""
    text = re.sub(r"<br\s*/?>", "\n", html_text, flags=re.I)
    text = re.sub(r"</p>|</div>|</li>|</h[1-6]>", "\n", text, flags=re.I)
    text = re.sub(r"<[^>]+>", " ", text)
    text = re.sub(r"&nbsp;", " ", text)
    text = re.sub(r"&amp;", "&", text)
    text = re.sub(r"&lt;", "<", text)
    text = re.sub(r"&gt;", ">", text)
    text = re.sub(r"&quot;", '"', text)
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def extract_urls(html_text):
    if not html_text:
        return []
    urls = re.findall(r'https?://[^\s"\'<>()]+', html_text)
    cleaned = []
    seen = set()
    for u in urls:
        u = u.rstrip(".,;:!?])\"'")
        if u not in seen and "community.itqan.dev/assets/" not in u and "w3.org" not in u:
            seen.add(u)
            cleaned.append(u)
    return cleaned


def extract_images(html_text):
    if not html_text:
        return []
    imgs = re.findall(r'<img[^>]+src=["\'](https?://[^"\']+)["\']', html_text, flags=re.I)
    out = []
    for img in imgs:
        if any(skip in img.lower() for skip in ["emoji", "twemoji", "avatar", "logo-hppso2lt", "shields.io", "badge"]):
            continue
        if img not in out:
            out.append(img)
    return out[:4]


def classify_links(urls):
    links = {
        "google_play": None,
        "app_store": None,
        "apk": None,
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
        elif (".apk" in lu or "/releases" in lu) and not links["apk"]:
            links["apk"] = u
        elif ("chromewebstore.google.com" in lu or "addons.mozilla.org" in lu) and not links["extension"]:
            links["extension"] = u
        elif "github.com/" in lu and not links["github"]:
            links["github"] = u
        elif not any(x in lu for x in ["community.itqan.dev", "youtube.com", "youtu.be", "x.com", "twitter.com", "t.me", "linkedin.com", "facebook.com", "instagram.com", "drive.google.com"]):
            if not links["web"]:
                links["web"] = u
        elif "drive.google.com" in lu and not links["apk"]:
            # Often developers share APK on Google Drive!
            links["apk"] = u
    return links


def detect_category(title, body, tag_slugs):
    blob = f"{title} {body[:400]} {' '.join(tag_slugs)}".lower()
    if any(k in blob for k in ["تسميع", "تجويد", "asr", "مصحح التلاوة", "تلاوة", "تحفيظ"]):
        return "recitation"
    if any(k in blob for k in ["حفظ", "مراجعة", "متشابهات", "حلقات", "memorization", "ورد"]):
        return "hifz"
    if any(k in blob for k in ["لعبة", "ألعاب", "مسابقة", "اختبار", "games", "أطفال"]):
        return "games"
    if any(k in blob for k in ["تفسير", "تدبر", "ترجمة", "بحث", "search"]):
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


def clean_app_name(title):
    # Extract concise app name before : or - or | if available
    t = title.strip()
    for sep in ["—", "–", "|", ":", " - "]:
        if sep in t:
            left = t.split(sep)[0].strip()
            if 2 <= len(left) <= 45:
                return left
    return t[:45] + ("…" if len(t) > 45 else "")


def gemini_enrich(app_obj, raw_text):
    """Optional Tier-1 enrichment via Google Gemini Free API if GEMINI_API_KEY is set."""
    if not GEMINI_API_KEY:
        return app_obj
    try:
        endpoint = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key={GEMINI_API_KEY}"
        prompt = (
            "أنت محرر لمتجر تطبيقات إتقان القرآنية. لخّص هذا المنشور في JSON فقط بالمفاتيح: "
            '{"name": "اسم التطبيق المختصر", "tagline": "وصف قصير جذاب في سطر واحد", "features": ["ميزة 1", "ميزة 2", "ميزة 3"]}.\n'
            f"العنوان: {app_obj['full_title']}\nالنص:\n{raw_text[:1500]}"
        )
        payload = json.dumps({
            "contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {"responseMimeType": "application/json"}
        }).encode("utf-8")
        req = urllib.request.Request(endpoint, data=payload, headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=12, context=SSL_CTX) as resp:
            res = json.loads(resp.read().decode("utf-8"))
            txt = res["candidates"][0]["content"]["parts"][0]["text"]
            parsed = json.loads(txt)
            if parsed.get("name"):
                app_obj["name"] = parsed["name"][:50]
            if parsed.get("tagline"):
                app_obj["tagline"] = parsed["tagline"][:140]
            if isinstance(parsed.get("features"), list) and parsed["features"]:
                app_obj["features"] = [str(f)[:90] for f in parsed["features"][:4]]
    except Exception:
        pass
    return app_obj


def scan_discussions():
    candidates = {}

    for tag in APP_TAGS:
        url = f"{BASE_API}?filter[tag]={urllib.parse.quote(tag)}&page[limit]=25&sort=-commentCount"
        try:
            data = fetch_json(url)
            included = {(x["type"], x["id"]): x for x in data.get("included", [])}
            for d in data.get("data", []):
                did = d["id"]
                if did not in candidates:
                    candidates[did] = (d, included)
        except Exception as e:
            print(f"[warn] tag {tag}: {e}")

    for q in SEARCH_QUERIES:
        url = f"{BASE_API}?filter[q]={urllib.parse.quote(q)}&page[limit]=15"
        try:
            data = fetch_json(url)
            included = {(x["type"], x["id"]): x for x in data.get("included", [])}
            for d in data.get("data", []):
                did = d["id"]
                if did not in candidates:
                    candidates[did] = (d, included)
        except Exception as e:
            print(f"[warn] query {q}: {e}")

    print(f"Collected {len(candidates)} unique candidate discussions. Deep-scanning posts & replies...")

    apps = []
    # Sort candidates by engagement / recency
    sorted_ids = sorted(
        candidates.keys(),
        key=lambda i: (
            candidates[i][0].get("attributes", {}).get("commentCount", 0),
            int(i),
        ),
        reverse=True,
    )

    for did in sorted_ids[:55]:
        d, inc = candidates[did]
        attrs = d.get("attributes", {})
        title = attrs.get("title", "").strip()
        if any(ex in title for ex in EXCLUDE_TITLES):
            continue

        # Fetch full discussion (first post + replies!) so we catch APK/store links posted in comments too
        try:
            full = fetch_json(f"{BASE_API}/{did}")
        except Exception:
            continue

        full_inc = full.get("included", [])
        users = {x["id"]: x["attributes"] for x in full_inc if x["type"] == "users"}
        tags_map = {x["id"]: x["attributes"] for x in full_inc if x["type"] == "tags"}
        posts = [x for x in full_inc if x["type"] == "posts" and x.get("attributes", {}).get("contentType") == "comment"]
        posts.sort(key=lambda p: p.get("attributes", {}).get("number", 9999))

        if not posts:
            continue

        first_post_html = posts[0].get("attributes", {}).get("contentHtml", "")
        # Combine first post + up to 10 replies to detect links shared in comments!
        all_html = first_post_html + "\n" + "\n".join(
            p.get("attributes", {}).get("contentHtml", "") for p in posts[1:12]
        )

        urls = extract_urls(all_html)
        links = classify_links(urls)

        # Must have at least one real app link (Store, APK, Web, Extension, or GitHub app)
        if not any(links.values()):
            continue

        # Check if it looks like an actual app/platform/tool (not just an article linking a paper)
        first_text = strip_html(first_post_html)
        blob = f"{title} {first_text[:500]}".lower()
        app_signals = [
            "تطبيق", "منصة", "مصحف", "apk", "android", "ios", "آيفون", "أندرويد",
            "play.google.com", "apps.apple.com", "extension", "إضافة", "موقع", "لعبة",
            "تسميع", "تلاوة", "حفظ", "تجويد", "مقرأة", "pwa", "app", "quran",
        ]
        if not any(sig in blob for sig in app_signals) and not (links["google_play"] or links["app_store"] or links["apk"]):
            continue

        author_id = d.get("relationships", {}).get("user", {}).get("data", {}).get("id")
        author_info = users.get(author_id, {})
        author_name = author_info.get("displayName") or author_info.get("username") or "مطور في إتقان"
        author_avatar = author_info.get("avatarUrl") or ""

        tag_ids = [t["id"] for t in d.get("relationships", {}).get("tags", {}).get("data", [])]
        tag_slugs = [tags_map[tid].get("slug", "") for tid in tag_ids if tid in tags_map]
        tag_names = [tags_map[tid].get("name", "") for tid in tag_ids if tid in tags_map]

        images = extract_images(first_post_html)
        if not images:
            images = extract_images(all_html)

        # Determine store publication status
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
        elif links["apk"]:
            store_status = "apk_only"
            store_label = "APK مباشر • غير منشور بالمتاجر بعد"
        elif links["web"]:
            store_status = "web_pwa"
            store_label = "تطبيق ويب / PWA مباشر"
        else:
            store_status = "open_source"
            store_label = "مفتوح المصدر (GitHub) • غير منشور بالمتاجر"

        # Clean summary & tagline
        paragraphs = [p.strip() for p in first_text.split("\n") if len(p.strip()) > 25]
        tagline = paragraphs[0][:145] + ("…" if len(paragraphs[0]) > 145 else "") if paragraphs else title
        description = "\n\n".join(paragraphs[:5])[:900]

        # Extract bullet-like features from first post
        feat_lines = [
            re.sub(r"^[\-\*•✅🔹📌\d\.]+\s*", "", line).strip()
            for line in first_text.split("\n")
            if re.match(r"^\s*[\-\*•✅🔹📌]", line) and 12 <= len(line.strip()) <= 110
        ]
        features = feat_lines[:4] if feat_lines else [
            "متاح مباشرة عبر مجتمع إتقان لتقنيات القرآن الكريم",
            f"الحالة: {store_label}",
            f"تفاعل المجتمع: {attrs.get('commentCount', 0)} تعليق ومشاركة",
        ]

        app_obj = {
            "id": str(did),
            "name": clean_app_name(title),
            "full_title": title,
            "tagline": tagline,
            "description": description,
            "features": features,
            "author": author_name,
            "author_avatar": author_avatar,
            "category": detect_category(title, first_text, tag_slugs),
            "tags": tag_names[:3],
            "pricing": detect_pricing(title, first_text, links),
            "store_status": store_status,
            "store_label": store_label,
            "links": links,
            "images": images,
            "itqan_url": f"https://community.itqan.dev/d/{did}",
            "replies": attrs.get("commentCount", 0),
            "created_at": (attrs.get("createdAt") or "")[:10],
        }

        if GEMINI_API_KEY and len(apps) < 20:
            app_obj = gemini_enrich(app_obj, first_text)

        apps.append(app_obj)
        if len(apps) >= 36:
            break

    payload = {
        "updated_at": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "engine": "Gemini Free API + Itqan Live Scanner" if GEMINI_API_KEY else "Itqan Live API Scanner (Gemini-Ready)",
        "total": len(apps),
        "apps": apps,
    }
    with open(APPS_JSON, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)

    print(f"Saved {len(apps)} real Itqan apps to {APPS_JSON}")


if __name__ == "__main__":
    scan_discussions()
