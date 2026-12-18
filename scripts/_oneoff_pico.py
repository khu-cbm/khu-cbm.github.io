"""일회용: 보유 장비에 Pico EMG 등록 (사진 포함)."""
import time, requests, supa
supa.require()
path = f"equipment/pico-emg-{int(time.time())}.jpg"
h = supa.headers({"Content-Type": "image/jpeg", "x-upsert": "false"})
r = requests.post(f"{supa.URL}/storage/v1/object/media/{path}", data=open("_oneoff_pico.jpg", "rb").read(), headers=h, timeout=60)
r.raise_for_status()
photo = f"{supa.URL}/storage/v1/object/public/media/{path}"
have = supa.get("equipment", "select=id,name&name=ilike.*pico*")
row = {"name": "Pico EMG", "category": "근전도", "model": "Pico EMG", "maker": "Cometa", "status": "사용 가능",
       "description": "무선 표면 근전도(EMG) 센서로, 동작 중 근육의 활성도를 측정합니다.", "photo_url": photo}
if have:
    r = requests.patch(f"{supa.URL}/rest/v1/equipment?id=eq.{have[0]['id']}", json=row, headers=supa.headers({"Prefer": "return=representation"}), timeout=60)
else:
    r = requests.post(f"{supa.URL}/rest/v1/equipment", json=row, headers=supa.headers({"Prefer": "return=representation"}), timeout=60)
r.raise_for_status()
print("equipment saved", r.json()[0]["id"], photo)
