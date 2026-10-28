"""Zoom untuk halaman pratinjau (HTML buatan backend): penggeser 50–200 %, seperti Portal Industri.

Satu modul untuk keempat templat pratinjau (cetak_html_service, bap_preview_service,
office_pdf_service ×2). `tambah_zoom(html)` menyisipkan kontrol di `.bar`, CSS, dan skripnya.
Pengaturan memakai kunci localStorage yang sama dengan aplikasi (`sipuhh_portal_zoom`),
jadi zoom pilihan pengguna ikut terbawa. Cetak selalu 100 %.
"""
import re

KUNCI = "sipuhh_portal_zoom"

_CSS = """
  .bar .zm { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; }
  .bar .zm button { padding: 2px 8px; min-width: 24px; line-height: 1.2; }
  .bar .zm button:disabled { opacity: .4; cursor: default; }
  .bar .zm input[type=range] { width: 110px; height: 3px; accent-color: #fff; }
  @media print { #lembar, body > .kertas, body > .lembar { zoom: 1 !important; } }
"""

_KONTROL = (
    '<span class="zm" title="Ctrl + roda tetikus juga mengubah zoom">'
    '<button type="button" id="zm-kecil" aria-label="Perkecil">−</button>'
    '<input type="range" id="zm-rng" min="50" max="200" step="10" value="100" aria-label="Zoom">'
    '<button type="button" id="zm-besar" aria-label="Perbesar">+</button>'
    '<button type="button" id="zm-lab" title="Kembalikan ke 100 %">100%</button>'
    '</span>'
)

_JS = """
<script>
(function () {
  var K = '__KUNCI__', MIN = 50, MAX = 200, z = 100;
  try { z = Math.min(MAX, Math.max(MIN, Number(localStorage.getItem(K)) || 100)); } catch (e) {}
  var area = document.querySelectorAll('#lembar, body > .kertas, body > .lembar');
  var rng = document.getElementById('zm-rng'), lab = document.getElementById('zm-lab');
  var kecil = document.getElementById('zm-kecil'), besar = document.getElementById('zm-besar');
  function set(v, simpan) {
    z = Math.min(MAX, Math.max(MIN, Math.round(v)));
    for (var i = 0; i < area.length; i++) area[i].style.zoom = (z === 100 ? '' : String(z / 100));
    if (rng) rng.value = String(z);
    if (lab) lab.textContent = z + '%';
    if (kecil) kecil.disabled = z <= MIN;
    if (besar) besar.disabled = z >= MAX;
    if (simpan) { try { localStorage.setItem(K, String(z)); } catch (e) {} }
  }
  if (kecil) kecil.addEventListener('click', function () { set(z - 10, true); });
  if (besar) besar.addEventListener('click', function () { set(z + 10, true); });
  if (lab)   lab.addEventListener('click', function () { set(100, true); });
  if (rng)   rng.addEventListener('input', function () { set(Number(rng.value), true); });
  window.addEventListener('wheel', function (e) {
    if (!e.ctrlKey) return;
    e.preventDefault();
    set(z + (e.deltaY < 0 ? 10 : -10), true);
  }, { passive: false });
  set(z, false);
})();
</script>
""".replace("__KUNCI__", KUNCI)


def tambah_zoom(html: str) -> str:
    """Sisipkan kontrol zoom ke halaman pratinjau. Aman dipanggil dua kali."""
    if 'id="zm-rng"' in html:
        return html
    kepala = html.find("</head>")
    if kepala >= 0:
        html = html[:kepala] + "<style>" + _CSS + "</style>" + html[kepala:]
    html = re.sub(r'(<div class="bar"[^>]*>\s*<b>.*?</b>)',
                  lambda m: m.group(1) + _KONTROL, html, count=1, flags=re.S)
    badan = html.rfind("</body>")
    if badan >= 0:
        html = html[:badan] + _JS + html[badan:]
    return html
