"""일회용: 보유 장비에 Bertec 지면반력계 등록 (사진 포함)."""
import time, requests, supa
supa.require()
path = f"equipment/bertec-forceplate-{int(time.time())}.jpg"
r = requests.post(f"{supa.URL}/storage/v1/object/media/{path}", data=open("_oneoff_equip.jpg", "rb").read(),
                  headers=supa.headers({"Content-Type": "image/jpeg", "x-upsert": "false"}), timeout=60)
r.raise_for_status()
photo = f"{supa.URL}/storage/v1/object/public/media/{path}"
have = supa.get("equipment", "select=id,name&name=ilike.*bertec*")
row = {"name": "Bertec Force Plate", "category": "힘·압력 측정", "model": "", "maker": "Bertec",
       "description": "지면반력계로, 동작 중 지면반력과 압력중심(COP)을 측정합니다.", "photo_url": photo}
H = supa.headers({"Prefer": "return=representation"})
r = (requests.patch(f"{supa.URL}/rest/v1/equipment?id=eq.{have[0]['id']}", json=row, headers=H, timeout=60) if have
     else requests.post(f"{supa.URL}/rest/v1/equipment", json=row, headers=H, timeout=60))
r.raise_for_status()
print("equipment saved", r.json()[0]["id"])
