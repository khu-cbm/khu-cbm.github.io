"""일회용: 보유 장비에 OptiTrack Prime 13W 등록 (사진 포함)."""
import time, requests, supa
supa.require()
path = f"equipment/optitrack-prime13w-{int(time.time())}.jpg"
r = requests.post(f"{supa.URL}/storage/v1/object/media/{path}", data=open("_oneoff_equip.jpg", "rb").read(),
                  headers=supa.headers({"Content-Type": "image/jpeg", "x-upsert": "false"}), timeout=60)
r.raise_for_status()
photo = f"{supa.URL}/storage/v1/object/public/media/{path}"
have = supa.get("equipment", "select=id,name&name=ilike.*prime*13w*")
row = {"name": "OptiTrack Prime 13W", "category": "모션캡처", "model": "Prime 13W", "maker": "OptiTrack",
       "description": "광학식 모션캡처 카메라로, 반사 마커를 추적해 인체 움직임을 3차원으로 측정합니다.", "photo_url": photo}
H = supa.headers({"Prefer": "return=representation"})
r = (requests.patch(f"{supa.URL}/rest/v1/equipment?id=eq.{have[0]['id']}", json=row, headers=H, timeout=60) if have
     else requests.post(f"{supa.URL}/rest/v1/equipment", json=row, headers=H, timeout=60))
r.raise_for_status()
print("equipment saved", r.json()[0]["id"])
