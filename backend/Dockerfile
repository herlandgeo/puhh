FROM python:3.12-slim

WORKDIR /app

# postgresql-client: pg_dump (endpoint backup)
# libreoffice-writer/calc: ubah .docx/.xlsx -> PDF (tata letak persis Word/Excel)
# poppler-utils (pdftohtml): PDF itu -> HTML berposisi untuk pratinjau di browser
RUN apt-get update && apt-get install -y --no-install-recommends         postgresql-client         libreoffice-writer libreoffice-calc poppler-utils         fonts-dejavu-core fonts-liberation fonts-crosextra-carlito     && rm -rf /var/lib/apt/lists/*

# Font dokumen: FF DIN (dipakai semua template BAP/LMKB) disalin dari backend/fonts/.
# Tanpa font ini LibreOffice mengganti hurufnya dan tata letak PDF bergeser dari Word.
# fonts-crosextra-carlito = pengganti Calibri dengan metrik identik.
COPY fonts/ /usr/share/fonts/opentype/ff-din/
RUN fc-cache -f >/dev/null

# Install Python dependencies
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Copy source
COPY . .

# Create upload dir
RUN mkdir -p /app/uploads

EXPOSE 5000

CMD ["gunicorn", "--bind", "0.0.0.0:5000", "--workers", "4", "--timeout", "120", "app:app"]
