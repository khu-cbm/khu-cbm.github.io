"""일회용: KHU Insole 사진을 흰 배경으로 교체."""
import time, requests, supa
supa.require()
path = f"equipment/khu-insole-{int(time.time())}.jpg"
r = requests.post(f"{supa.URL}/storage/v1/object/media/{path}", data=open("_oneoff_equip.jpg", "rb").read(),
                  headers=supa.headers({"Content-Type": "image/jpeg", "x-upsert": "false"}), timeout=60)
r.raise_for_status()
r = requests.patch(f"{supa.URL}/rest/v1/equipment?name=eq.KHU%20Insole",
                   json={"photo_url": f"{supa.URL}/storage/v1/object/public/media/{path}", "maker": "자체 제작"},
                   headers=supa.headers({"Prefer": "return=representation"}), timeout=60)
r.raise_for_status()
print("photo updated", len(r.json()))
