/** Nilai data untuk disisipkan ke teks HTML (popup/tooltip Leaflet menerima HTML mentah). */
export const escHtml = (v: unknown): string =>
  String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)

/** CSP untuk HTML yang dibuka di tab baru: tanpa skrip, tanpa jaringan, tanpa kirim formulir. */
const CSP_HTML = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; form-action 'none'; base-uri 'none'">`

/** CSP selalu di byte pertama: mencari `<head` di teks bisa dikelabui (mis. `<!--<head>-->`). */
export const sisipkanCsp = (html: string): string => '<!doctype html>' + CSP_HTML + html.replace(/^\uFEFF/, '')
