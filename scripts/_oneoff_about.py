"""일회용: 연구실 소개·모집 문구를 컴팩트하게 교체 (영어는 직접 쓴 번역으로 고정: tr_hash = null)."""
import json, requests, supa
supa.require()
for key, v in json.load(open("_oneoff_about.json", encoding="utf-8")).items():
    r = requests.patch(f"{supa.URL}/rest/v1/site_pages?key=eq.{key}", timeout=60,
                       json={"body": v["body"], "body_en": v["body_en"], "tr_hash": None},
                       headers=supa.headers({"Prefer": "return=representation"}))
    r.raise_for_status()
    print(key, "updated", len(r.json()))
