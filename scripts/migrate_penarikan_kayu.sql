-- Migration: Penarikan Kayu
-- Jalankan sekali di database SIPUHH v2

CREATE TABLE IF NOT EXISTS t_penarikan_kayu (
    id               SERIAL PRIMARY KEY,
    kode_blok        VARCHAR(50),
    id_petak         VARCHAR(20),
    tanggal          DATE NOT NULL,
    luas_ha          NUMERIC(10,2),
    jumlah_pohon     INTEGER,
    volume_m3        NUMERIC(12,4),
    keterangan       TEXT,
    no_bap           VARCHAR(50),
    created_by       VARCHAR(50),
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    FOREIGN KEY (kode_blok) REFERENCES m_blok_rkt(kode_blok) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_penarikan_kode_blok  ON t_penarikan_kayu(kode_blok);
CREATE INDEX IF NOT EXISTS idx_penarikan_id_petak   ON t_penarikan_kayu(id_petak);
CREATE INDEX IF NOT EXISTS idx_penarikan_tanggal    ON t_penarikan_kayu(tanggal);
