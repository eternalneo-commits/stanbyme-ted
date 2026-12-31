#!/usr/bin/env python3
"""
TED EN+KO bilingual talk collector for StanbyME TED Daily Study.

Rules:
- Strictly includes ONLY talks that have BOTH official English ('en') and Korean ('ko')
  transcripts with timestamped cues.
- Extracts direct MP4 fallback (for native HTML5 <video> playback, speed control,
  A-B loop, and Shadowing mode on LG StanbyME / webOS 6.0) plus HLS URL & embed fallback.
- Aligns EN/KO cues by timestamp and generates structured study summaries & key vocabulary.
- Safe to run daily via GitHub Actions: merges newly translated talks into existing catalog.json.
"""

from __future__ import annotations

import datetime as dt
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from collections import Counter
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
TRANSCRIPTS_DIR = DATA_DIR / "transcripts"
CATALOG_PATH = DATA_DIR / "catalog.json"

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)

# Curated evergreen popular TED talks that reliably have both EN and KO transcripts.
SEED_SLUGS = [
    "sir_ken_robinson_do_schools_kill_creativity",
    "amy_cuddy_your_body_language_may_shape_who_you_are",
    "simon_sinek_how_great_leaders_inspire_action",
    "brene_brown_the_power_of_vulnerability",
    "julian_treasure_how_to_speak_so_that_people_want_to_listen",
    "shawn_achor_the_happy_secret_to_better_work",
    "tim_urban_inside_the_mind_of_a_master_procrastinator",
    "angela_lee_duckworth_grit_the_power_of_passion_and_perseverance",
    "dan_pink_the_puzzle_of_motivation",
    "kelly_mcgonigal_how_to_make_stress_your_friend",
    "susan_cain_the_power_of_introverts",
    "matt_cutts_try_something_new_for_30_days",
    "richard_st_john_8_secrets_of_success",
    "celeste_headlee_10_ways_to_have_a_better_conversation",
    "robert_waldinger_what_makes_a_good_life_lessons_from_the_longest_study_on_happiness",
    "chimamanda_ngozi_adichie_the_danger_of_a_single_story",
    "pamela_meyer_how_to_spot_a_liar",
    "dan_gilbert_the_surprising_science_of_happiness",
]

# Common English stopwords to skip when extracting study vocabulary.
STOPWORDS = {
    "the", "and", "that", "have", "for", "not", "with", "you", "this", "but",
    "his", "from", "they", "say", "her", "she", "will", "one", "all", "would",
    "there", "their", "what", "out", "about", "who", "get", "which", "when",
    "make", "can", "like", "time", "just", "him", "know", "take", "people",
    "into", "year", "your", "good", "some", "could", "them", "see", "other",
    "than", "then", "now", "look", "only", "come", "its", "over", "think",
    "also", "back", "after", "use", "two", "how", "our", "work", "first",
    "well", "way", "even", "new", "want", "because", "any", "these", "give",
    "most", "very", "were", "been", "being", "more", "very", "was", "are",
    "had", "has", "did", "does", "done", "got", "going", "went", "came",
    "said", "told", "don", "didn", "doesn", "isn", "aren", "wasn", "weren",
    "won", "can", "cannot", "couldn", "wouldn", "shouldn", "isn", "aren",
    "really", "actually", "literally", "basically", "thing", "things", "something",
    "anything", "nothing", "everything", "someone", "anyone", "everyone",
    "much", "many", "lot", "lots", "kind", "sort", "little", "big", "great",
    "right", "here", "where", "why", "still", "always", "never", "ever",
    "every", "each", "both", "through", "between", "under", "again", "same",
    "those", "while", "before", "around", "another", "might", "must", "should",
    "need", "feel", "felt", "mean", "means", "call", "called", "turn", "put",
    "let", "talk", "talking", "said", "says", "tell", "telling", "asked",
    "applause", "laughter", "music", "sighs", "cheers", "chuckles",
}

TOPIC_KO_MAP = {
    "AI": "AI",
    "technology": "테크",
    "science": "과학",
    "psychology": "심리",
    "business": "비즈니스",
    "education": "교육",
    "communication": "소통",
    "creativity": "창의성",
    "leadership": "리더십",
    "health": "건강",
    "happiness": "행복",
    "motivation": "동기부여",
    "productivity": "생산성",
    "culture": "문화",
    "society": "사회",
    "design": "디자인",
    "future": "미래",
    "brain": "뇌과학",
    "self": "자기계발",
    "work": "일·커리어",
    "relationships": "관계",
    "mental health": "멘탈",
    "personal growth": "성장",
    "mind": "마음",
    "writing": "글쓰기",
    "storytelling": "스토리텔링",
}


def fetch_html(url: str, retries: int = 2) -> Optional[str]:
    for attempt in range(retries + 1):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(req, timeout=20) as resp:
                return resp.read().decode("utf-8", "ignore")
        except Exception as exc:
            if attempt >= retries:
                print(f"  [warn] fetch failed {url}: {exc}", file=sys.stderr)
                return None
            time.sleep(1.2 * (attempt + 1))
    return None


def extract_next_data(html: str) -> Optional[Dict[str, Any]]:
    m = re.search(
        r'<script id="__NEXT_DATA__" type="application/json">(.*?)</script>',
        html,
        re.S,
    )
    if not m:
        return None
    try:
        return json.loads(m.group(1))
    except json.JSONDecodeError:
        return None


def discover_latest_slugs(pages: int = 2) -> List[str]:
    slugs: List[str] = []
    seen = set()
    urls = [
        "https://www.ted.com/talks?language=ko&sort=newest",
        "https://www.ted.com/talks?language=ko&sort=popular",
    ]
    if pages > 1:
        urls.append("https://www.ted.com/talks?language=ko&sort=newest&page=2")
    for url in urls:
        html = fetch_html(url)
        if not html:
            continue
        nd = extract_next_data(html)
        if not nd:
            continue
        pp = (nd.get("props") or {}).get("pageProps") or {}
        for key in ("initialNewest", "initial"):
            items = pp.get(key)
            if isinstance(items, list):
                for item in items:
                    if isinstance(item, dict) and item.get("slug"):
                        s = item["slug"]
                        if s not in seen:
                            seen.add(s)
                            slugs.append(s)
            elif isinstance(items, dict):
                nodes = items.get("nodes") or items.get("results") or []
                for item in nodes:
                    if isinstance(item, dict) and item.get("slug"):
                        s = item["slug"]
                        if s not in seen:
                            seen.add(s)
                            slugs.append(s)
    return slugs


def clean_cue_text(text: str) -> str:
    text = text.replace("\r", " ").replace("\n", " ")
    text = re.sub(r"\s+", " ", text).strip()
    return text


def flatten_cues(translation: Dict[str, Any]) -> List[Dict[str, Any]]:
    cues: List[Dict[str, Any]] = []
    for para in translation.get("paragraphs") or []:
        for cue in para.get("cues") or []:
            txt = clean_cue_text(str(cue.get("text") or ""))
            t_ms = int(cue.get("time") or 0)
            if txt:
                cues.append({"time": t_ms, "text": txt})
    cues.sort(key=lambda c: c["time"])
    return cues


def align_bilingual_cues(
    en_cues: List[Dict[str, Any]],
    ko_cues: List[Dict[str, Any]],
    duration_sec: int,
) -> List[Dict[str, Any]]:
    """
    Align English and Korean cues into study-friendly segments anchored to EN cue times.
    For each EN segment [start, end), collect all KO cues whose timestamp falls near it.
    """
    if not en_cues or not ko_cues:
        return []

    duration_ms = max(duration_sec * 1000, en_cues[-1]["time"] + 5000)
    segments: List[Dict[str, Any]] = []
    ko_idx = 0
    ko_len = len(ko_cues)

    for i, ec in enumerate(en_cues):
        start_ms = ec["time"]
        next_start = en_cues[i + 1]["time"] if i + 1 < len(en_cues) else duration_ms
        end_ms = max(start_ms + 1200, next_start)

        matched_ko: List[str] = []
        # Small tolerance so cues slightly earlier than EN anchor still attach cleanly
        while ko_idx < ko_len and ko_cues[ko_idx]["time"] < start_ms - 800:
            if segments:
                segments[-1]["ko"] = clean_cue_text(
                    segments[-1]["ko"] + " " + ko_cues[ko_idx]["text"]
                )
            else:
                matched_ko.append(ko_cues[ko_idx]["text"])
            ko_idx += 1

        while ko_idx < ko_len and ko_cues[ko_idx]["time"] < next_start - 400:
            matched_ko.append(ko_cues[ko_idx]["text"])
            ko_idx += 1

        ko_text = clean_cue_text(" ".join(matched_ko))
        if not ko_text and ko_idx < ko_len and i == len(en_cues) - 1:
            tail = " ".join(c["text"] for c in ko_cues[ko_idx:])
            ko_text = clean_cue_text(tail)
            ko_idx = ko_len

        segments.append(
            {
                "id": i + 1,
                "startMs": start_ms,
                "endMs": end_ms,
                "en": ec["text"],
                "ko": ko_text,
            }
        )

    # Second pass: backfill any empty KO line with its neighbor's reference note?
    # Better: merge ultra-short segments with no KO into the previous segment so every
    # learning card has BOTH English and Korean visible!
    merged: List[Dict[str, Any]] = []
    for seg in segments:
        if not seg["ko"] and merged and len(merged[-1]["en"]) + len(seg["en"]) < 240:
            merged[-1]["en"] = clean_cue_text(merged[-1]["en"] + " " + seg["en"])
            merged[-1]["endMs"] = seg["endMs"]
        elif not seg["ko"] and not merged:
            merged.append(seg)
        else:
            merged.append(seg)

    # Re-index cleanly
    for idx, seg in enumerate(merged, start=1):
        seg["id"] = idx
    return merged


def extract_vocabulary(segments: List[Dict[str, Any]], limit: int = 10) -> List[Dict[str, Any]]:
    """Extract notable academic/content English words with sample sentence context."""
    counts: Counter[str] = Counter()
    first_example: Dict[str, Tuple[str, str, int]] = {}

    for seg in segments:
        words = re.findall(r"[A-Za-z]{6,}", seg["en"])
        for w in words:
            wl = w.lower()
            if wl in STOPWORDS or wl.endswith("ing") and len(wl) < 7:
                continue
            counts[wl] += 1
            if wl not in first_example:
                first_example[wl] = (seg["en"], seg["ko"], seg["startMs"])

    vocab: List[Dict[str, Any]] = []
    # Prefer words appearing 2..15 times (meaningful topic keywords)
    ranked = sorted(
        counts.items(),
        key=lambda kv: (1 if 2 <= kv[1] <= 12 else 0, kv[1], len(kv[0])),
        reverse=True,
    )
    for word, cnt in ranked:
        if len(vocab) >= limit:
            break
        en_ex, ko_ex, start_ms = first_example[word]
        vocab.append(
            {
                "word": word,
                "count": cnt,
                "en": en_ex,
                "ko": ko_ex,
                "startMs": start_ms,
            }
        )
    return vocab


def build_ai_summary(
    title: str,
    speaker: str,
    description: str,
    takeaways: List[str],
    segments: List[Dict[str, Any]],
    vocab: List[Dict[str, Any]],
) -> Dict[str, Any]:
    """
    Build a structured learning summary from official TED takeaways + transcript highlights.
    (Can be enriched live via /api/summary when an AI API key is configured.)
    """
    key_points = [clean_cue_text(t) for t in takeaways if t and t.strip()][:4]

    # Pick 3 representative bilingual sentences (opening hook, middle core, closing message)
    highlights: List[Dict[str, Any]] = []
    bilingual = [s for s in segments if s.get("en") and s.get("ko") and 35 <= len(s["en"]) <= 180]
    if len(bilingual) >= 3:
        picks = [
            ("도입 핵심", bilingual[min(2, len(bilingual) - 1)]),
            ("중반 메시지", bilingual[len(bilingual) // 2]),
            ("마무리 문장", bilingual[max(0, len(bilingual) - 3)]),
        ]
        for label, seg in picks:
            highlights.append(
                {
                    "label": label,
                    "en": seg["en"],
                    "ko": seg["ko"],
                    "startMs": seg["startMs"],
                }
            )
    elif bilingual:
        for idx, seg in enumerate(bilingual[:3], start=1):
            highlights.append(
                {
                    "label": f"핵심 문장 {idx}",
                    "en": seg["en"],
                    "ko": seg["ko"],
                    "startMs": seg["startMs"],
                }
            )

    keywords = [v["word"] for v in vocab[:6]]
    short_overview = clean_cue_text(description) if description else f"{speaker}의 TED 강연 '{title}'입니다."
    if len(short_overview) > 260:
        short_overview = short_overview[:257].rstrip() + "..."

    return {
        "overviewEn": short_overview,
        "overviewKo": f"{speaker} 연사의 강연으로, 총 {len(segments)}개의 한/영 학습 문장으로 구성되어 있습니다.",
        "keyPoints": key_points,
        "highlights": highlights,
        "keywords": keywords,
        "source": "auto-structured",
    }


def extract_media_urls(html: str, video_data: Dict[str, Any]) -> Tuple[Optional[str], Optional[str]]:
    mp4_matches = re.findall(r'https://py\.tedcdn\.com/[^\s"\']+\.mp4', html)
    mp4_url = None
    for preferred in ("-1200k.mp4", "-950k.mp4", "-600k.mp4", ".mp4"):
        hit = next((u for u in mp4_matches if preferred in u), None)
        if hit:
            mp4_url = hit
            break

    hls_url = video_data.get("hlsUrl")
    if not hls_url:
        m3u8 = re.findall(r'https://hls\.ted\.com/[^\s"\']+\.m3u8', html)
        hls_url = m3u8[0] if m3u8 else None
    return mp4_url, hls_url


def get_hls_intro_ms(hls_url: Optional[str]) -> int:
    """Measure exact TED intro bumper duration (ms) from the HLS EN subtitle playlist."""
    if not hls_url:
        return 0
    m3u8 = fetch_html(hls_url, retries=1)
    if not m3u8:
        return 0
    en_uri = None
    for line in m3u8.splitlines():
        if 'LANGUAGE="en"' in line and "TYPE=SUBTITLES" in line and 'URI="' in line:
            uri = line.split('URI="', 1)[1].split('"', 1)[0]
            en_uri = uri if uri.startswith("http") else "https://hls.ted.com" + uri
            break
    if not en_uri:
        return 0
    sub = fetch_html(en_uri, retries=1)
    if not sub:
        return 0
    intro_s = 0.0
    in_intro = True
    cur_dur = 0.0
    for line in sub.splitlines():
        if line.startswith("#EXTINF:"):
            try:
                cur_dur = float(line.split(":", 1)[1].split(",", 1)[0])
            except ValueError:
                cur_dur = 0.0
        elif line.startswith("#EXT-X-DISCONTINUITY"):
            in_intro = False
        elif line and not line.startswith("#"):
            if in_intro and "segment=-" in line:
                intro_s += cur_dur
    return int(round(intro_s * 1000))


def fetch_talk(slug: str) -> Optional[Tuple[Dict[str, Any], Dict[str, Any]]]:
    # 1. Check Korean transcript FIRST (fast filter: skip talks without KO)
    ko_html = fetch_html(f"https://www.ted.com/talks/{slug}/transcript?language=ko")
    if not ko_html:
        return None
    ko_nd = extract_next_data(ko_html)
    if not ko_nd:
        return None
    ko_pp = (ko_nd.get("props") or {}).get("pageProps") or {}
    ko_tr = (ko_pp.get("transcriptData") or {}).get("translation")
    if not ko_tr or not ko_tr.get("paragraphs"):
        return None

    # 2. Check English transcript (strict dual-sub rule)
    en_html = fetch_html(f"https://www.ted.com/talks/{slug}/transcript?language=en")
    if not en_html:
        return None
    en_nd = extract_next_data(en_html)
    if not en_nd:
        return None
    en_pp = (en_nd.get("props") or {}).get("pageProps") or {}
    en_tr = (en_pp.get("transcriptData") or {}).get("translation")
    if not en_tr or not en_tr.get("paragraphs"):
        return None

    en_cues = flatten_cues(en_tr)
    ko_cues = flatten_cues(ko_tr)
    if len(en_cues) < 5 or len(ko_cues) < 5:
        return None

    # 3. Fetch talk main page for MP4/HLS stream & takeaways
    main_html = fetch_html(f"https://www.ted.com/talks/{slug}")
    if not main_html:
        return None
    main_nd = extract_next_data(main_html)
    if not main_nd:
        return None
    main_pp = (main_nd.get("props") or {}).get("pageProps") or {}
    vd = main_pp.get("videoData") or ko_pp.get("videoData") or {}

    mp4_url, hls_url = extract_media_urls(main_html, vd)
    if not mp4_url and not hls_url:
        return None

    duration = int(vd.get("duration") or 0)
    intro_offset_ms = get_hls_intro_ms(hls_url)
    segments = align_bilingual_cues(en_cues, ko_cues, duration)
    if not segments:
        return None
    if intro_offset_ms > 0:
        for seg in segments:
            seg["startMs"] = max(0, int(seg["startMs"]) + intro_offset_ms)
            seg["endMs"] = max(seg["startMs"] + 100, int(seg["endMs"]) + intro_offset_ms)

    title = clean_cue_text(str(vd.get("title") or slug))
    speaker = clean_cue_text(str(vd.get("presenterDisplayName") or "TED Speaker"))
    description = clean_cue_text(str(vd.get("description") or ""))
    published_at = str(vd.get("publishedAt") or "")
    viewed_count = int(vd.get("viewedCount") or 0)

    # Topics
    raw_topics = [
        t.get("name")
        for t in ((vd.get("topics") or {}).get("nodes") or [])
        if isinstance(t, dict) and t.get("name")
    ]
    topics = raw_topics[:4]
    topics_ko = [TOPIC_KO_MAP.get(t, t) for t in topics[:3]]

    # Thumbnail (prefer 16x9)
    thumb = ""
    images = vd.get("primaryImageSet") or []
    for img in images:
        if isinstance(img, dict) and img.get("aspectRatioName") == "16x9" and img.get("url"):
            thumb = img["url"]
            break
    if not thumb and images and isinstance(images[0], dict):
        thumb = images[0].get("url") or ""

    # Official takeaways
    takeaways: List[str] = []
    raw_takeaways = vd.get("takeaways") or []
    if isinstance(raw_takeaways, list):
        for tw in raw_takeaways:
            if isinstance(tw, str):
                takeaways.append(tw)
            elif isinstance(tw, dict):
                txt = tw.get("text") or tw.get("description") or tw.get("body")
                if txt:
                    takeaways.append(str(txt))

    vocab = extract_vocabulary(segments, limit=10)
    summary = build_ai_summary(title, speaker, description, takeaways, segments, vocab)

    meta = {
        "id": str(vd.get("id") or slug),
        "slug": slug,
        "title": title,
        "speaker": speaker,
        "description": description,
        "duration": duration,
        "publishedAt": published_at,
        "viewedCount": viewed_count,
        "topics": topics,
        "topicsKo": topics_ko,
        "thumbnail": thumb,
        "mp4Url": mp4_url or "",
        "hlsUrl": hls_url or "",
        "introOffsetMs": intro_offset_ms,
        "embedUrl": f"https://embed.ted.com/talks/lang/en/{slug}",
        "tedUrl": f"https://www.ted.com/talks/{slug}",
        "hasEn": True,
        "hasKo": True,
        "segmentCount": len(segments),
        "vocabCount": len(vocab),
        "level": "입문" if duration and duration <= 420 else ("중급" if duration <= 900 else "심화"),
        "syncedAt": dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z"),
    }

    detail = {
        "slug": slug,
        "title": title,
        "speaker": speaker,
        "duration": duration,
        "publishedAt": published_at,
        "mp4Url": mp4_url or "",
        "hlsUrl": hls_url or "",
        "introOffsetMs": intro_offset_ms,
        "embedUrl": f"https://embed.ted.com/talks/lang/en/{slug}",
        "tedUrl": f"https://www.ted.com/talks/{slug}",
        "summary": summary,
        "vocab": vocab,
        "segments": segments,
    }
    return meta, detail


def main() -> None:
    max_new = int(os.environ.get("MAX_TALKS", "18"))
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    TRANSCRIPTS_DIR.mkdir(parents=True, exist_ok=True)

    existing_talks: Dict[str, Dict[str, Any]] = {}
    if CATALOG_PATH.exists():
        try:
            old = json.loads(CATALOG_PATH.read_text(encoding="utf-8"))
            for item in old.get("talks", []):
                if item.get("slug") and (TRANSCRIPTS_DIR / f"{item['slug']}.json").exists():
                    existing_talks[item["slug"]] = item
        except Exception:
            pass

    discovered = discover_latest_slugs(pages=2)
    candidates: List[str] = []
    seen = set()
    for s in SEED_SLUGS + discovered:
        if s not in seen and s not in existing_talks:
            seen.add(s)
            candidates.append(s)

    print(
        f"Existing verified EN+KO talks: {len(existing_talks)}, "
        f"candidates to check: {len(candidates)}, target max: {max_new}"
    )

    added = 0
    for slug in candidates:
        if added >= max_new:
            break
        print(f"Checking: {slug} ...", flush=True)
        result = fetch_talk(slug)
        if not result:
            print("  -> skip (missing en/ko transcript or stream)", flush=True)
            continue
        meta, detail = result
        t_path = TRANSCRIPTS_DIR / f"{slug}.json"
        t_path.write_text(json.dumps(detail, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        existing_talks[slug] = meta
        added += 1
        print(
            f"  -> OK [{added}/{max_new}] {meta['title']} ({meta['speaker']}, "
            f"{meta['segmentCount']} lines, mp4={'Y' if meta['mp4Url'] else 'N'})",
            flush=True,
        )
        time.sleep(0.25)

    talks_list = sorted(
        existing_talks.values(),
        key=lambda x: (x.get("publishedAt") or "", x.get("viewedCount") or 0),
        reverse=True,
    )

    catalog = {
        "updatedAt": dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z"),
        "count": len(talks_list),
        "rule": "en+ko dual transcript required",
        "talks": talks_list,
    }
    CATALOG_PATH.write_text(json.dumps(catalog, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Done! Saved {len(talks_list)} verified EN+KO talks (added {added} new).")


if __name__ == "__main__":
    main()
