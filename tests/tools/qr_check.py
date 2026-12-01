import sys, subprocess, cv2
texts = ["A", "https://willnvest.github.io/vtc-direct/#/d/K7M2QXP",
 "https://willnvest.github.io/vtc-direct/#/d/ABCDEFG?src=qr&utm=chauffeur-karim-benali-paris",
 "Léa Martin – réservation été €", "x"*120, "y"*200, "z"*213]
subprocess.run(["node", "tests/tools/qr_render.mjs", *texts], check=True)
det = cv2.QRCodeDetector(); ok = 0
for i, t in enumerate(texts):
    img = cv2.imread(f"/tmp/qr_{i}.png"); val, *_ = det.detectAndDecode(img)
    good = val == t; ok += good
    print(("OK " if good else "KO ") + f"longueur {len(t.encode())} -> {val[:40]!r}")
print(f"QR : {ok}/{len(texts)} décodés correctement"); sys.exit(0 if ok == len(texts) else 1)
