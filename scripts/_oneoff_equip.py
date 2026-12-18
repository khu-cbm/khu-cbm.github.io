"""일회용: KHU Insole 설명 수정."""
import requests, supa
supa.require()
r = requests.patch(f"{supa.URL}/rest/v1/equipment?name=eq.KHU%20Insole",
                   json={"description": "압력 센서(FSR) 깔창으로, 보행 중 뒤꿈치와 앞발의 접지 시점과 상대적인 힘의 크기를 측정합니다."},
                   headers=supa.headers({"Prefer": "return=representation"}), timeout=60)
r.raise_for_status()
print("desc updated", len(r.json()))
