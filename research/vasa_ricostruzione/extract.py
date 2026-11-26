import sys, pymupdf
doc = pymupdf.open(sys.argv[1]); out=sys.argv[2]
print("pages", doc.page_count, doc.metadata)
for i,p in enumerate(doc):
    print(f"=== PAGE {i+1} size={p.rect} imgs={len(p.get_images())} drawings={len(p.get_drawings())}")
    print(p.get_text()[:3000])
    p.get_pixmap(dpi=110).save(f"{out}/p{i+1}.png")
