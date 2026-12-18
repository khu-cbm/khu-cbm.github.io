"""일회용: 보유 장비에 KHU FSR Insole 등록 (사진 포함)."""
import time, requests, supa
supa.require()
path = f"equipment/khu-fsr-insole-{int(time.time())}.jpg"
r = requests.post(f"{supa.URL}/storage/v1/object/media/{path}", data=open("_oneoff_equip.jpg", "rb").read(),
                  headers=supa.headers({"Content-Type": "image/jpeg", "x-upsert": "false"}), timeout=60)
r.raise_for_status()
photo = f"{supa.URL}/storage/v1/object/public/media/{path}"
have = supa.get("equipment", "select=id,name&name=ilike.*insole*")
row = {"name": "KHU FSR Insole", "category": "힘·압력 측정", "model": "", "maker": "자체 제작",
       "description": "연구실에서 직접 제작한 압력 센서(FSR) 깔창으로, 보행 중 뒤꿈치와 앞발의 접지 시점과 압력 변화를 측정합니다.", "photo_url": photo}
H = supa.headers({"Prefer": "return=representation"})
r = (requests.patch(f"{supa.URL}/rest/v1/equipment?id=eq.{have[0]['id']}", json=row, headers=H, timeout=60) if have
     else requests.post(f"{supa.URL}/rest/v1/equipment", json=row, headers=H, timeout=60))
r.raise_for_status()
print("equipment saved", r.json()[0]["id"])
