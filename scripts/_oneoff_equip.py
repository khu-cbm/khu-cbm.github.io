"""일회용: 장비 이름 변경 KHU FSR Insole -> KHU Insole."""
import requests, supa
supa.require()
r = requests.patch(f"{supa.URL}/rest/v1/equipment?name=eq.KHU%20FSR%20Insole", json={"name": "KHU Insole"},
                   headers=supa.headers({"Prefer": "return=representation"}), timeout=60)
r.raise_for_status()
print("renamed", len(r.json()))
