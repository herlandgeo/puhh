"""
generate_pdf.py  —  Konversi PANDUAN_QUERY_SIPUHH.sql  →  PDF
Jalankan: python scripts/generate_pdf.py
Output  : scripts/PANDUAN_QUERY_SIPUHH.pdf
"""

from fpdf import FPDF
from fpdf.enums import XPos, YPos
import re, os

# ─── Path ───────────────────────────────────────────────────────────
BASE     = os.path.dirname(os.path.abspath(__file__))
SQL_FILE = os.path.join(BASE, "PANDUAN_QUERY_SIPUHH.sql")
PDF_FILE = os.path.join(BASE, "PANDUAN_QUERY_SIPUHH.pdf")

FONT_DIR    = "C:/Windows/Fonts"
FONT_ARIAL  = os.path.join(FONT_DIR, "arial.ttf")
FONT_ARIALB = os.path.join(FONT_DIR, "arialbd.ttf")
FONT_ARIALI = os.path.join(FONT_DIR, "ariali.ttf")
FONT_COUR   = os.path.join(FONT_DIR, "cour.ttf")
FONT_COURB  = os.path.join(FONT_DIR, "courbd.ttf")

# ─── Warna ──────────────────────────────────────────────────────────
C_TITLE     = (0,   70,  127)
C_SECTION   = (0,   90,  160)
C_COMMENT   = (100, 100, 100)
C_CODE_BG   = (246, 248, 252)
C_CODE_FG   = (30,  30,  30)
C_KEYWORD   = (0,   100, 190)
C_BORDER    = (185, 195, 210)
C_WHITE     = (255, 255, 255)
C_DARK      = (30,  30,  30)

PAGE_W  = 210  # A4

SQL_KEYWORDS = {
    "SELECT","FROM","WHERE","JOIN","LEFT","RIGHT","INNER","OUTER","FULL","CROSS","ON",
    "GROUP","BY","ORDER","HAVING","LIMIT","OFFSET","INSERT","INTO","VALUES",
    "UPDATE","SET","DELETE","CREATE","TABLE","ALTER","DROP","INDEX","VIEW",
    "WITH","AS","UNION","ALL","CASE","WHEN","THEN","ELSE","END","AND","OR",
    "NOT","IN","EXISTS","DISTINCT","COUNT","SUM","ROUND","AVG","MIN","MAX",
    "COALESCE","NULLIF","EXTRACT","DATE_TRUNC","TO_CHAR","NOW","CURRENT_DATE",
    "INTERVAL","BETWEEN","LIKE","ILIKE","IS","NULL","TRUE","FALSE","BEGIN",
    "COMMIT","ROLLBACK","VACUUM","ANALYZE","MAKE_DATE","FILTER",
    "JSONB_ARRAY_LENGTH","ARRAY_LENGTH",
}

# ─── Parser ──────────────────────────────────────────────────────────
def parse_blocks(lines):
    blocks = []
    i = 0; n = len(lines)

    while i < n:
        line = lines[i]
        s    = line.strip()

        if s == "":
            blocks.append({"type": "blank"})
            i += 1; continue

        # section  =====...=====
        if re.match(r"^--\s*={10,}", s):
            j = i + 1; parts = []
            while j < n and not re.match(r"^--\s*={10,}", lines[j].strip()):
                t = lines[j].strip().lstrip("-").strip()
                if t: parts.append(t)
                j += 1
            title = " | ".join(parts)
            label = ""
            m = re.search(r"BAGIAN\s+\d+", title, re.I)
            if m: label = m.group(0)
            blocks.append({"type": "section", "text": title, "label": label})
            i = j + 1; continue

        # block comment /* ... */
        if s.startswith("/*"):
            parts = []
            if "*/" in s:
                parts.append(s[2:s.index("*/")].strip())
                i += 1
            else:
                parts.append(s[2:].strip())
                i += 1
                while i < n:
                    sub = lines[i].strip()
                    if "*/" in sub:
                        parts.append(sub[:sub.index("*/")].strip())
                        i += 1; break
                    parts.append(sub)
                    i += 1
            blocks.append({"type": "comment_block",
                           "text": "\n".join(p for p in parts if p)})
            continue

        # subsection  ----...----
        if re.match(r"^--\s*-{10,}", s):
            j = i + 1; parts = []
            while j < n and not re.match(r"^--\s*-{10,}", lines[j].strip()):
                t = lines[j].strip().lstrip("-").strip()
                if t: parts.append(t)
                j += 1
            blocks.append({"type": "subsection",
                           "text": " | ".join(parts)})
            i = j + 1; continue

        # single-line comment
        if s.startswith("--"):
            blocks.append({"type": "comment_line",
                           "text": s.lstrip("-").strip()})
            i += 1; continue

        # code
        code = []
        while i < n:
            l2 = lines[i].strip()
            if l2 == "": break
            code.append(lines[i].rstrip())
            i += 1
        blocks.append({"type": "code", "text": "\n".join(code)})

    return blocks


def sanitize(text):
    """Ganti karakter Unicode yang tidak ada di font Courier New dengan ASCII."""
    replacements = {
        "\u2190": "<-",   # ←
        "\u2192": "->",   # →
        "\u2014": "--",   # em dash
        "\u2013": "-",    # en dash
        "\u00D8": "O",    # Ø (diameter)
        "\u00F8": "o",    # ø
        "\u2264": "<=",   # ≤
        "\u2265": ">=",   # ≥
        "\u2260": "!=",   # ≠
        "\u00B0": "deg",  # °
        "\u2022": "-",    # bullet •
        "\u25B6": ">",    # ▶
        "\u2500": "-",    # box draw ─
        "\u2502": "|",    # box draw │
        "\u251C": "+",    # ├
        "\u2514": "\\",   # └
        "\u2588": "#",    # █
    }
    for src, dst in replacements.items():
        text = text.replace(src, dst)
    # Hapus sisa karakter di luar Latin-1 agar tidak crash
    return text.encode("latin-1", errors="replace").decode("latin-1")


def tokenize(line):
    """Pecah satu baris SQL -> list (str, is_kw, is_comment)."""
    s = line.lstrip()
    if s.startswith("--"):
        return [(line, False, True)]
    toks = []
    for part in re.split(r"(\b\w+\b)", line):
        is_kw = part.upper() in SQL_KEYWORDS
        toks.append((part, is_kw, False))
    return toks


# ─── PDF ─────────────────────────────────────────────────────────────
class PDF(FPDF):
    def __init__(self):
        super().__init__(orientation="P", unit="mm", format="A4")
        self.set_auto_page_break(True, margin=20)
        self.set_margins(18, 18, 18)
        self._toc = []

        # Daftar font Unicode
        self.add_font("Arial",  style="",  fname=FONT_ARIAL)
        self.add_font("Arial",  style="B", fname=FONT_ARIALB)
        self.add_font("Arial",  style="I", fname=FONT_ARIALI)
        self.add_font("Mono",   style="",  fname=FONT_COUR)
        self.add_font("Mono",   style="B", fname=FONT_COURB)

    # -- header/footer ------------------------------------------------
    def header(self):
        if self.page_no() <= 2: return
        self.set_font("Arial", "I", 7)
        self.set_text_color(*C_COMMENT)
        self.set_y(8)
        self.cell(0, 4,
            "PANDUAN QUERY SIPUHH v2  \u2014  PT. ITCI Kartika Utama",
            align="L", new_x=XPos.LMARGIN, new_y=YPos.NEXT)
        self.set_draw_color(*C_BORDER)
        self.line(self.l_margin, 13, PAGE_W - self.r_margin, 13)
        self.ln(2)

    def footer(self):
        if self.page_no() <= 2: return
        self.set_y(-12)
        self.set_draw_color(*C_BORDER)
        self.line(self.l_margin, self.get_y(), PAGE_W - self.r_margin, self.get_y())
        self.set_font("Arial", "I", 7)
        self.set_text_color(*C_COMMENT)
        self.cell(0, 4, f"Halaman {self.page_no() - 2}", align="C")

    # -- cover --------------------------------------------------------
    def cover(self):
        self.add_page()

        # strip atas
        self.set_fill_color(*C_TITLE)
        self.rect(0, 0, PAGE_W, 58, "F")

        self.set_y(14)
        self.set_text_color(*C_WHITE)
        self.set_font("Arial", "B", 26)
        self.cell(0, 12, "SIPUHH v2", align="C",
                  new_x=XPos.LMARGIN, new_y=YPos.NEXT)
        self.set_font("Arial", "", 11)
        self.cell(0, 7, "Sistem Penatausahaan Hasil Hutan", align="C",
                  new_x=XPos.LMARGIN, new_y=YPos.NEXT)
        self.set_font("Arial", "", 9)
        self.cell(0, 6, "PT. ITCI Kartika Utama", align="C",
                  new_x=XPos.LMARGIN, new_y=YPos.NEXT)

        # judul
        self.set_y(76)
        self.set_text_color(*C_TITLE)
        self.set_font("Arial", "B", 18)
        self.cell(0, 10, "PANDUAN QUERY DATABASE", align="C",
                  new_x=XPos.LMARGIN, new_y=YPos.NEXT)
        self.set_font("Arial", "", 11)
        self.set_text_color(60, 60, 60)
        self.cell(0, 7, "PostgreSQL 16  |  Skema: public", align="C",
                  new_x=XPos.LMARGIN, new_y=YPos.NEXT)

        self.ln(5)
        self.set_draw_color(*C_TITLE)
        self.set_line_width(0.5)
        self.line(30, self.get_y(), PAGE_W - 30, self.get_y())
        self.ln(5)

        self.set_font("Arial", "", 10)
        self.set_text_color(50, 50, 50)
        self.multi_cell(0, 6,
            "Dokumen ini berisi kumpulan query SQL siap pakai untuk monitoring, "
            "eksplorasi, analitik, dan pemeliharaan database SIPUHH v2. "
            "Semua query dikelompokkan per modul dan dilengkapi keterangan "
            "penggunaan serta tips keamanan data.",
            align="J")

        self.ln(7)
        bx = self.l_margin
        bw = PAGE_W - self.l_margin - self.r_margin
        box_y = self.get_y()
        self.set_fill_color(*C_CODE_BG)
        self.set_draw_color(*C_BORDER)
        self.set_line_width(0.3)
        self.rect(bx, box_y, bw, 36, "FD")

        rows = [
            ("Database",  "PostgreSQL 16"),
            ("Container", "sipuhh_db"),
            ("User",      "sipuhh_user"),
            ("Tanggal",   "April 2026"),
            ("Versi Dok", "2.0"),
        ]
        self.set_font("Arial", "", 9)
        self.set_xy(bx + 5, box_y + 4)
        for lbl, val in rows:
            self.set_text_color(*C_SECTION)
            self.cell(35, 6, lbl + ":", new_x=XPos.RIGHT, new_y=YPos.LAST)
            self.set_text_color(*C_DARK)
            self.cell(0, 6, val, new_x=XPos.LMARGIN, new_y=YPos.NEXT)
            self.set_x(bx + 5)

        # strip bawah
        self.set_y(-22)
        self.set_fill_color(*C_TITLE)
        self.rect(0, self.get_y(), PAGE_W, 22, "F")

    # -- TOC ----------------------------------------------------------
    def toc_page(self, entries):
        self.add_page()
        self.set_font("Arial", "B", 14)
        self.set_text_color(*C_TITLE)
        self.cell(0, 10, "DAFTAR ISI",
                  new_x=XPos.LMARGIN, new_y=YPos.NEXT)
        self.ln(1)
        self.set_draw_color(*C_TITLE)
        self.set_line_width(0.4)
        self.line(self.l_margin, self.get_y(), PAGE_W - self.r_margin, self.get_y())
        self.ln(5)

        for title, label, pg in entries:
            clean = re.sub(r"[-=]+", "", title.replace("|","\u2014")).strip()
            if label:
                self.set_font("Arial", "B", 9.5)
                self.set_text_color(*C_SECTION)
                prefix = label + "  "
            else:
                self.set_font("Arial", "", 9)
                self.set_text_color(50, 50, 50)
                prefix = "    \u2022  "

            text = prefix + clean
            self.cell(0, 6.5, text + f"  {'.' * 60}  {pg}",
                      new_x=XPos.LMARGIN, new_y=YPos.NEXT)

    # -- content helpers ----------------------------------------------
    def section(self, text, label=""):
        self._toc.append((text, label, self.page_no()))
        self.ln(3)
        self.set_fill_color(*C_SECTION)
        self.set_text_color(*C_WHITE)
        self.set_font("Arial", "B", 10)
        clean = re.sub(r"[-=|]+", " ", text).strip()
        self.cell(0, 10, "  " + clean, fill=True,
                  new_x=XPos.LMARGIN, new_y=YPos.NEXT)
        self.ln(2)

    def subsection(self, text):
        self.ln(2)
        clean = re.sub(r"[-|]+", " ", text).strip()
        self.set_font("Arial", "B", 9)
        self.set_text_color(*C_SECTION)
        self.cell(0, 6, clean, new_x=XPos.LMARGIN, new_y=YPos.NEXT)
        y = self.get_y()
        self.set_draw_color(*C_SECTION)
        self.set_line_width(0.2)
        self.line(self.l_margin, y, self.l_margin + 75, y)
        self.ln(2)

    def comment_block(self, text):
        self.set_font("Arial", "I", 8.5)
        self.set_text_color(*C_COMMENT)
        for ln in text.split("\n"):
            self.multi_cell(0, 5, sanitize(ln.strip()),
                            new_x=XPos.LMARGIN, new_y=YPos.NEXT)
        self.ln(1)

    def comment_line(self, text):
        if not text.strip(): return
        self.set_font("Arial", "I", 8.5)
        self.set_text_color(*C_COMMENT)
        self.multi_cell(0, 5, sanitize(text),
                        new_x=XPos.LMARGIN, new_y=YPos.NEXT)

    def code_block(self, text):
        text  = sanitize(text)
        lines = text.split("\n")
        line_h   = 4.5
        pad      = 3.5
        est_h    = len(lines) * line_h + pad * 2

        # Jika blok muat di sisa halaman, jangan pisah; kalau terlalu besar biarkan
        rem = self.page_break_trigger - self.get_y()
        if 0 < est_h <= rem * 0.95:
            pass  # cukup ruang
        elif est_h < 180 and est_h > rem:
            self.add_page()

        x0 = self.l_margin
        y0 = self.get_y()
        w  = PAGE_W - self.l_margin - self.r_margin

        self.set_fill_color(*C_CODE_BG)
        self.set_draw_color(*C_BORDER)
        self.set_line_width(0.2)
        self.rect(x0, y0, w, est_h, "FD")
        self.set_xy(x0 + 3, y0 + pad)

        for line in lines:
            cx = x0 + 3
            self.set_x(cx)
            toks = tokenize(line)
            for tok, is_kw, is_cmt in toks:
                if not tok: continue
                if is_cmt:
                    self.set_text_color(*C_COMMENT)
                    self.set_font("Mono", "", 7.5)
                elif is_kw:
                    self.set_text_color(*C_KEYWORD)
                    self.set_font("Mono", "B", 7.5)
                else:
                    self.set_text_color(*C_CODE_FG)
                    self.set_font("Mono", "", 7.5)
                tw = self.get_string_width(tok)
                self.cell(tw, line_h, tok,
                          new_x=XPos.RIGHT, new_y=YPos.LAST)
            self.ln(line_h)

        self.set_y(y0 + est_h + 1)


# ─── main ────────────────────────────────────────────────────────────
def build(pdf: PDF, blocks):
    for blk in blocks:
        t = blk["type"]
        if   t == "blank":         pdf.ln(1.5)
        elif t == "section":       pdf.section(blk["text"], blk.get("label",""))
        elif t == "subsection":    pdf.subsection(blk["text"])
        elif t == "comment_block": pdf.comment_block(blk["text"])
        elif t == "comment_line":  pdf.comment_line(blk["text"])
        elif t == "code":          pdf.code_block(blk["text"])


def main():
    with open(SQL_FILE, encoding="utf-8") as f:
        raw = f.read().splitlines()

    blocks = parse_blocks(raw)

    # Pass 1: dapatkan nomor halaman TOC
    p1 = PDF()
    p1.cover()
    p1.add_page()      # placeholder TOC
    p1.add_page()      # mulai konten
    build(p1, blocks)
    toc_entries = [(t, l, pg + 1) for t, l, pg in p1._toc]  # +1 karena toc jadi hal 2

    # Pass 2: render final
    p2 = PDF()
    p2.cover()
    p2.toc_page(toc_entries)
    p2.add_page()
    build(p2, blocks)

    p2.output(PDF_FILE)
    total = p2.page
    print(f"\n  PDF berhasil dibuat:")
    print(f"  {PDF_FILE}")
    print(f"  Total halaman: {total}")
    print(f"  Entri TOC    : {len(toc_entries)}")


if __name__ == "__main__":
    main()
