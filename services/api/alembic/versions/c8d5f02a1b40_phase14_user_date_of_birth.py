"""Phase 14: add nullable date_of_birth column to users table.

Revision ID: c8d5f02a1b40
Revises: b7c4e91f2a30
Create Date: 2026-12-19 00:20:00.000000
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "c8d5f02a1b40"
down_revision: Union[str, None] = "b7c4e91f2a30"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("users", sa.Column("date_of_birth", sa.Date(), nullable=True))


def downgrade() -> None:
    op.drop_column("users", "date_of_birth")
