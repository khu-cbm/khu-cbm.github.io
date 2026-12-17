"""일회용: 첫 화면 영상 설정 (교수님 운동역학실 소개 영상, 1:10부터)."""
import requests, supa
supa.require()
r = requests.post(f"{supa.URL}/rest/v1/site_pages?on_conflict=key", timeout=60,
                  json=[{"key": "home_video", "title": "첫 화면 영상", "body": "https://youtu.be/f8T75EClozE?t=70"}],
                  headers=supa.headers({"Prefer": "resolution=merge-duplicates,return=representation"}))
r.raise_for_status()
print("home_video set", len(r.json()))
