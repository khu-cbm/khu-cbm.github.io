#!/usr/bin/env python3
"""구성원의 ORCID / Semantic Scholar / OpenAlex ID로 논문을 모아 Supabase publications 표에 반영합니다.

- 구성원이 직접 등록한 논문(source=manual)은 건드리지 않고, 같은 논문이면 연구실 저자만 합칩니다.
- 관리자가 숨긴 논문(hidden)은 계속 숨긴 채로 둡니다 (다시 나타나지 않음).
- 구성원별 연도 제한: 관리자 페이지의 '논문 표시 시작/끝 연도'.
- API가 일시적으로 실패하면 그 구성원의 기존 자동 논문은 그대로 둡니다.
- OpenAlex(키: OPENALEX_API_KEY): ORCID가 있으면 OpenAlex 저자를 자동 연결하고,
  없으면 영문 이름·소속(경희대)으로 후보를 찾아 관리자 페이지에 보여 줍니다(관리자가 "맞음"을 눌러야 연결).
"""
import html
import os
import re
import sys
import time
from pathlib import Path

import requests
import supa

UA = {"User-Agent": "lab-website-publication-bot (GitHub Actions)"}
S2_KEY = os.environ.get("S2_API_KEY", "").strip()
MAX_AUTHORS = 10
OA_KEY = os.environ.get("OPENALEX_API_KEY", "").strip()
OA = "https://api.openalex.org"
OA_INSTITUTION = "Kyung Hee University"


def http_get(url, params=None, headers=None, tries=4):
    h = dict(UA, **(headers or {}))
    for i in range(tries):
        try:
            r = requests.get(url, params=params, headers=h, timeout=40)
            if r.status_code == 429 or r.status_code >= 500:
                time.sleep(5 * (i + 1))
                continue
            r.raise_for_status()
            return r.json()
        except requests.RequestException:
            if i == tries - 1:
                raise
            time.sleep(5 * (i + 1))
    raise RuntimeError(f"요청 실패: {url}")


CONF_WORDS = re.compile(r"conference|proceedings|congress|symposium|meeting|workshop|annual\s+conf|학술대회|학회\s*발표", re.I)


THESIS_WORDS = re.compile(r"thesis|dissertation|학위논문|석사|박사", re.I)


def guess_type(raw_type="", venue=""):
    t = (raw_type or "").lower()
    if t in ("dissertation-thesis", "dissertation", "thesis"):
        return "thesis"
    if t == "patent":
        return "patent"
    if t.startswith("conference") or t in ("proceedings-article", "conference"):
        return "conference"
    if t in ("journal-article", "journalarticle", "journal"):
        return "journal"
    if THESIS_WORDS.search(venue or "") and not t:
        return "thesis"
    return "conference" if CONF_WORDS.search(venue or "") else "journal"


def clean_title(t):
    t = re.sub(r"<[^>]+>", "", t or "")
    return html.unescape(re.sub(r"\s+", " ", t)).strip()


def norm_title(t):
    return re.sub(r"[^0-9a-z가-힣]+", "", (t or "").lower())


def key_of(p):
    doi = (p.get("doi") or "").lower().strip()
    return f"doi:{doi}" if doi else f"t:{norm_title(p.get('title'))}"


def to_year(v):
    try:
        return int(str(v)[:4])
    except (TypeError, ValueError):
        return None


# ---------------------------------------------------------------- sources
def fetch_orcid(orcid):
    data = http_get(f"https://pub.orcid.org/v3.0/{orcid}/works", headers={"Accept": "application/json"})
    pubs = []
    for g in data.get("group", []):
        s = (g.get("work-summary") or [{}])[0]
        title = clean_title(((s.get("title") or {}).get("title") or {}).get("value", ""))
        if not title:
            continue
        year = to_year((((s.get("publication-date") or {}).get("year")) or {}).get("value"))
        venue = ((s.get("journal-title") or {}).get("value")) or ""
        if not venue and (s.get("type") or "").lower() == "dissertation-thesis":
            venue = (((s.get("organization") or {}).get("name")) or "")
        doi = ""
        for eid in ((s.get("external-ids") or {}).get("external-id") or []):
            if (eid.get("external-id-type") or "").lower() == "doi":
                doi = (eid.get("external-id-value") or "").strip()
                doi = re.sub(r"^https?://(dx\.)?doi\.org/", "", doi, flags=re.I)
                break
        url = ((s.get("url") or {}).get("value")) or (f"https://doi.org/{doi}" if doi else "")
        pubs.append({"title": title, "authors": "", "venue": venue, "year": year, "doi": doi, "url": url,
                     "pub_type": guess_type(s.get("type"), venue)})
    return pubs


def s2_headers():
    return {"x-api-key": S2_KEY} if S2_KEY else {}


def fmt_authors(names):
    names = [n for n in names if n]
    if len(names) > MAX_AUTHORS:
        return ", ".join(names[:MAX_AUTHORS]) + ", et al."
    return ", ".join(names)


def fetch_s2(author_id):
    pubs, offset = [], 0
    while True:
        data = http_get(f"https://api.semanticscholar.org/graph/v1/author/{author_id}/papers",
                        params={"fields": "title,year,venue,externalIds,authors,url,publicationTypes", "limit": 500, "offset": offset},
                        headers=s2_headers())
        for p in data.get("data", []):
            title = clean_title(p.get("title"))
            if not title:
                continue
            doi = ((p.get("externalIds") or {}).get("DOI")) or ""
            pubs.append({"title": title,
                         "authors": fmt_authors([a.get("name") for a in p.get("authors") or []]),
                         "venue": p.get("venue") or "", "year": p.get("year"), "doi": doi,
                         "url": (f"https://doi.org/{doi}" if doi else p.get("url") or ""),
                         "pub_type": guess_type("conference" if ("Conference" in (p.get("publicationTypes") or []) and "JournalArticle" not in (p.get("publicationTypes") or [])) else ("journal" if "JournalArticle" in (p.get("publicationTypes") or []) else ""), p.get("venue") or "")})
        if data.get("next") is None:
            break
        offset = data["next"]
        time.sleep(1)
    return pubs


def enrich_authors(pubs):
    """ORCID에는 저자 목록이 없어서, DOI가 있으면 Semantic Scholar에서 저자를 채웁니다 (실패해도 무시)."""
    need = [p for p in pubs if not p.get("authors") and p.get("doi")]
    for i in range(0, len(need), 400):
        chunk = need[i:i + 400]
        try:
            r = requests.post("https://api.semanticscholar.org/graph/v1/paper/batch",
                              params={"fields": "authors,venue"},
                              json={"ids": [f"DOI:{p['doi']}" for p in chunk]},
                              headers=dict(UA, **s2_headers()), timeout=60)
            r.raise_for_status()
            for p, info in zip(chunk, r.json()):
                if info:
                    p["authors"] = fmt_authors([a.get("name") for a in info.get("authors") or []])
                    if not p.get("venue"):
                        p["venue"] = info.get("venue") or ""
        except Exception as e:  # noqa: BLE001
            print(f"[경고] 저자 정보 보강 실패: {e}", file=sys.stderr)
        time.sleep(1)


# ---------------------------------------------------------------- OpenAlex
def oa_get(path, params=None):
    p = dict(params or {})
    p["api_key"] = OA_KEY
    return http_get(OA + path, params=p)


def oa_short(v):
    m = re.search(r"\b(A\d{5,})\b", v or "", re.I)
    return m.group(1).upper() if m else ""


# 논문이 아닌 것·중복되는 사본은 건너뜀
OA_SKIP = {"preprint", "paratext", "erratum", "editorial", "letter", "peer-review", "dataset", "other",
           "supplementary-materials", "retraction", "libguides", "standard", "grant", "report", "review-comment"}


def fetch_openalex(author_id):
    pubs, cursor = [], "*"
    while cursor:
        d = oa_get("/works", {"filter": f"author.id:{author_id}", "per_page": 100, "cursor": cursor,
                              "select": "id,display_name,publication_year,doi,type,primary_location,authorships"})
        res = d.get("results") or []
        for w in res:
            t = (w.get("type") or "").lower()
            if t in OA_SKIP:
                continue
            loc = w.get("primary_location") or {}
            src = loc.get("source") or {}
            stype = (src.get("type") or "").lower()
            doi = re.sub(r"^https?://(dx\.)?doi\.org/", "", w.get("doi") or "", flags=re.I).strip()
            if stype == "repository" and t != "dissertation" and not doi:
                continue                    # 기관 저장소 사본 (원 논문과 중복)
            if doi.lower().startswith(OA_SKIP_DOI):
                continue
            title = clean_title(w.get("display_name"))
            if not title:
                continue
            for au in w.get("authorships") or []:
                a = au.get("author") or {}
                aid = (a.get("id") or "").rsplit("/", 1)[-1]
                if aid and aid != author_id:
                    c = COAUTHORS.setdefault(aid, {"name": a.get("display_name") or "", "n": 0})
                    c["n"] += 1
            venue = src.get("display_name") or ""
            ptype = "thesis" if t == "dissertation" else ("conference" if stype == "conference" else
                                                           ("journal" if stype == "journal" else guess_type("", venue)))
            pubs.append({"title": title, "venue": venue, "year": w.get("publication_year"), "doi": doi,
                         "authors": fmt_authors([(a.get("author") or {}).get("display_name") for a in w.get("authorships") or []]),
                         "url": f"https://doi.org/{doi}" if doi else (loc.get("landing_page_url") or ""),
                         "pub_type": ptype})
        cursor = (d.get("meta") or {}).get("next_cursor") if res else None
        time.sleep(0.2)
    return pubs


def oa_institution():
    try:
        d = oa_get("/institutions", {"search": OA_INSTITUTION, "per_page": 1, "select": "id,display_name"})
        r = (d.get("results") or [{}])[0]
        return (r.get("id") or "").rsplit("/", 1)[-1]
    except Exception as e:  # noqa: BLE001
        print(f"[경고] OpenAlex 기관 찾기 실패: {e}", file=sys.stderr)
        return ""


COAUTHORS = {}          # 연구실 논문(OpenAlex)의 공저자: id -> {"name", "n"}
OA_SKIP_DOI = ("10.37766/",)   # 연구 계획 등록(INPLASY) 등 논문이 아닌 DOI


def name_key(n):
    """'Hee-Jeong Kim' / 'Heejeong Kim' / 'Kim Hee-jeong' 을 같은 이름으로 봅니다."""
    toks = re.sub(r"[\u2010-\u2015\-.'’]", "", (n or "").lower()).split()
    return " ".join(sorted(t for t in toks if t))


def oa_link_by_orcid(members):
    """ORCID가 있으면 OpenAlex 저자를 자동으로 연결합니다 (정확히 일치)."""
    for m in members:
        orcid = (m.get("orcid") or "").strip()
        if oa_short(m.get("openalex")) or not orcid:
            continue
        try:
            d = oa_get(f"/authors/orcid:{orcid}", {"select": "id,display_name"})
        except requests.HTTPError as e:
            if e.response is not None and e.response.status_code == 404:
                print(f"{m.get('name')}: OpenAlex에 ORCID가 아직 없음 → 이름으로 후보 찾기")
                continue
            print(f"[경고] {m.get('name')} OpenAlex 연결 실패: {e}", file=sys.stderr)
            continue
        except Exception as e:  # noqa: BLE001
            print(f"[경고] {m.get('name')} OpenAlex 연결 실패: {e}", file=sys.stderr)
            continue
        aid = (d.get("id") or "").rsplit("/", 1)[-1]
        if aid:
            supa.update("members", m["id"], {"openalex": aid, "openalex_candidates": []})
            m["openalex"] = aid
            print(f"{m.get('name')}: ORCID로 OpenAlex 저자 연결 ({aid})")


def oa_candidates(members):
    """연결 안 된 구성원의 후보: ① 연구실 논문 공저자 중 이름이 같은 사람 ② 이름·경희대 소속 검색 (이름이 같은 사람만)."""
    inst = None
    for m in members:
        if oa_short(m.get("openalex")):
            if m.get("openalex_candidates"):
                supa.update("members", m["id"], {"openalex_candidates": []})
            continue
        name = (m.get("name_en") or "").strip()
        if not name:
            continue
        nk = name_key(name)
        rejected = set(m.get("openalex_rejected") or [])
        try:
            picks = {}
            for aid, c in sorted(COAUTHORS.items(), key=lambda x: -x[1]["n"]):
                if aid not in rejected and name_key(c["name"]) == nk:
                    picks[aid] = f"연구실 논문 공저 {c['n']}편"
            if inst is None:
                inst = oa_institution()
            params = {"search": name, "per_page": 10, "select": "id,display_name,works_count"}
            if inst:
                params["filter"] = f"affiliations.institution.id:{inst}"
            for a in (oa_get("/authors", params).get("results") or []):
                aid = (a.get("id") or "").rsplit("/", 1)[-1]
                if aid and aid not in rejected and aid not in picks and a.get("works_count") and name_key(a.get("display_name")) == nk:
                    picks[aid] = ""
            cands = []
            for aid, note in list(picks.items())[:4]:
                a = oa_get(f"/authors/{aid}", {"select": "id,display_name,works_count,last_known_institutions"})
                ws = oa_get("/works", {"filter": f"author.id:{aid}", "sort": "publication_year:desc", "per_page": 3,
                                       "select": "display_name,publication_year"}).get("results") or []
                cands.append({"id": aid, "name": a.get("display_name") or "", "works": a.get("works_count") or 0, "note": note,
                              "inst": ", ".join(i.get("display_name") or "" for i in (a.get("last_known_institutions") or [])[:2]),
                              "recent": [{"t": clean_title(w.get("display_name"))[:120], "y": w.get("publication_year")} for w in ws]})
            if cands != (m.get("openalex_candidates") or []):
                supa.update("members", m["id"], {"openalex_candidates": cands})
                print(f"{m.get('name')}: OpenAlex 후보 {len(cands)}명" + (" (관리자 확인 필요)" if cands else ""))
        except Exception as e:  # noqa: BLE001
            print(f"[경고] {m.get('name')} OpenAlex 후보 찾기 실패: {e}", file=sys.stderr)


# ---------------------------------------------------------------- merge
def db_key(doi, title):
    """DB 트리거(publications_guard)와 같은 규칙으로 중복 확인 키를 만듭니다."""
    d = re.sub(r"^https?://(dx\.)?doi\.org/", "", (doi or "").strip(), flags=re.I).strip().lower()
    return f"doi:{d}" if d else f"t:{norm_title(title)}"


def in_range(pub, member):
    y = to_year(pub.get("year"))
    lo, hi = to_year(member.get("pub_from")), to_year(member.get("pub_until"))
    if y is None:
        return True
    return (lo is None or y >= lo) and (hi is None or y <= hi)


def main():
    supa.require()
    members = supa.get("members", "select=id,name,name_en,orcid,semantic_scholar,openalex,openalex_candidates,openalex_rejected,pub_from,pub_until")
    if OA_KEY:
        oa_link_by_orcid(members)
    else:
        print("OPENALEX_API_KEY가 없어 OpenAlex는 건너뜁니다.")
    existing = supa.get("publications", "select=*")
    by_key = {p["key"]: p for p in existing}
    by_title = {f"t:{norm_title(p['title'])}": p for p in existing}

    found, failed, fetched_ok, title_alias = {}, set(), set(), {}
    for m in members:
        orcid = (m.get("orcid") or "").strip()
        s2 = str(m.get("semantic_scholar") or "").strip()
        oa = oa_short(m.get("openalex")) if OA_KEY else ""
        if not orcid and not s2 and not oa:
            continue
        got = []
        try:
            if orcid:
                got += fetch_orcid(orcid)
            if s2:
                got += fetch_s2(s2)
            if oa:
                got += fetch_openalex(oa)
            print(f"{m.get('name')}: {len(got)}건")
            fetched_ok.add(m["id"])
        except Exception as e:  # noqa: BLE001
            print(f"[경고] {m.get('name')} 논문 수집 실패 — 기존 목록 유지: {e}", file=sys.stderr)
            failed.add(m["id"])
            continue
        for p in got:
            if not in_range(p, m):
                continue
            k = db_key(p.get("doi"), p.get("title"))
            tk = f"t:{norm_title(p.get('title'))}"
            if k.startswith("doi:") and tk in found and k not in found:
                found[k] = found.pop(tk)          # 같은 논문의 DOI 없는 사본과 합침
            elif not k.startswith("doi:") and tk in title_alias:
                k = title_alias[tk]
            if k.startswith("doi:"):
                title_alias[tk] = k
            cur = found.setdefault(k, {"title": "", "authors": "", "venue": "", "year": None, "doi": "", "url": "", "member_ids": [], "pub_type": ""})
            for f in ("title", "authors", "venue", "year", "doi", "url", "pub_type"):
                if p.get(f) and not cur.get(f):
                    cur[f] = p[f]
            if m["id"] not in cur["member_ids"]:
                cur["member_ids"].append(m["id"])

    if OA_KEY:
        oa_candidates(members)

    enrich_authors(list(found.values()))

    added = changed = removed = 0
    seen_ids = set()
    for k, p in found.items():
        ex = by_key.get(k) or by_title.get(f"t:{norm_title(p['title'])}")
        if ex is None:
            row = {"title": p["title"], "authors": p["authors"] or "", "venue": p["venue"] or "",
                   "year": to_year(p["year"]), "doi": p["doi"] or "", "url": p["url"] or "",
                   "member_ids": p["member_ids"], "source": "auto", "pub_type": p.get("pub_type") or "journal"}
            try:
                supa.insert("publications", row)
                added += 1
            except Exception as e:  # noqa: BLE001
                print(f"[경고] 추가 실패: {p['title'][:60]} — {e}", file=sys.stderr)
            continue
        seen_ids.add(ex["id"])
        patch = {}
        ids = list(dict.fromkeys((ex.get("member_ids") or []) + p["member_ids"]))
        if set(ids) != set(ex.get("member_ids") or []):
            patch["member_ids"] = ids
        if ex.get("source") == "auto":          # 직접 등록한 논문의 내용은 바꾸지 않음
            for f in ("authors", "venue", "url"):
                if p.get(f) and not ex.get(f):
                    patch[f] = p[f]
            if to_year(p.get("year")) and not ex.get("year"):
                patch["year"] = to_year(p["year"])
        if patch:
            supa.update("publications", ex["id"], patch)
            changed += 1

    # 더 이상 수집되지 않는 자동 논문 정리 (숨긴 논문·수집 실패 구성원 논문은 유지)
    for ex in existing:
        if ex.get("source") != "auto" or ex["id"] in seen_ids or ex.get("hidden"):
            continue
        mids = set(ex.get("member_ids") or [])
        if mids & failed:
            continue
        supa.delete("publications", ex["id"])
        removed += 1

    print(f"완료: 추가 {added} · 갱신 {changed} · 정리 {removed}")


if __name__ == "__main__":
    main()
