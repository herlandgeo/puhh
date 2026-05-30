"""
migrations/env.py — Alembic environment untuk SIPUHH v2.
Pakai raw SQL via op.execute() — tidak butuh SQLAlchemy ORM / model.
DATABASE_URL diambil dari environment variable.
"""

import os
from logging.config import fileConfig
from sqlalchemy import engine_from_config, pool
from alembic import context
from dotenv import load_dotenv

load_dotenv(os.path.join(os.path.dirname(__file__), "..", ".env"))

config = context.config

if config.config_file_name is not None:
    fileConfig(config.config_file_name)

# Ambil DATABASE_URL dari env (bukan dari alembic.ini agar secret tidak masuk repo)
database_url = os.environ.get("DATABASE_URL")
if not database_url:
    raise RuntimeError("DATABASE_URL tidak di-set di .env")

# Escape % untuk configparser interpolation (URL-encoded password sering punya %)
config.set_main_option("sqlalchemy.url", database_url.replace("%", "%%"))

# Tidak ada SQLAlchemy metadata — semua migrasi ditulis sebagai raw SQL
target_metadata = None


def run_migrations_offline() -> None:
    url = config.get_main_option("sqlalchemy.url")
    context.configure(
        url=url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
    )
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    connectable = engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )
    with connectable.connect() as connection:
        context.configure(
            connection=connection,
            target_metadata=target_metadata,
        )
        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
