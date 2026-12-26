"""Persist answer impressions and ratings for per-workspace ranking."""

import sqlite3
import uuid
from contextlib import contextmanager
from pathlib import Path


class FeedbackStore:
    def __init__(self, path: str):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self.connection() as db:
            db.execute("""CREATE TABLE IF NOT EXISTS impressions (
                id TEXT PRIMARY KEY, workspace TEXT NOT NULL, source_key TEXT NOT NULL,
                kind TEXT NOT NULL, position INTEGER NOT NULL, rating INTEGER,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)""")
            db.execute(
                "CREATE INDEX IF NOT EXISTS idx_impressions_workspace ON impressions(workspace)"
            )

    @contextmanager
    def connection(self):
        db = sqlite3.connect(self.path)
        try:
            yield db
            db.commit()
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()

    def record(self, workspace: str, options: list[dict]) -> list[dict]:
        result = []
        with self.connection() as db:
            for position, option in enumerate(options):
                identifier = str(uuid.uuid4())
                db.execute(
                    "INSERT INTO impressions(id,workspace,source_key,kind,position) VALUES(?,?,?,?,?)",
                    (
                        identifier,
                        workspace,
                        option["source_key"],
                        option["kind"],
                        position,
                    ),
                )
                result.append({**option, "answer_id": identifier})
        return result

    def rate(self, workspace: str, answer_id: str, rating: int) -> bool:
        if rating not in (1, 2, 3, 4, 5):
            raise ValueError("Rating must be between 1 and 5")
        with self.connection() as db:
            cursor = db.execute(
                "UPDATE impressions SET rating=? WHERE id=? AND workspace=?",
                (rating, answer_id, workspace),
            )
            return cursor.rowcount > 0

    def preferences(self, workspace: str) -> dict:
        with self.connection() as db:
            rows = db.execute(
                """SELECT source_key, kind, rating FROM impressions
                                 WHERE workspace=? AND rating IS NOT NULL""",
                (workspace,),
            ).fetchall()
        groups = {}
        for key, kind, rating in rows:
            for group in ("source:" + key, "kind:" + kind):
                total, count = groups.get(group, (0, 0))
                groups[group] = (total + rating, count + 1)
        # Shrink small samples toward neutral. Each rating has bounded influence.
        return {
            key: ((total + 9) / (count + 3) - 3) / 2
            for key, (total, count) in groups.items()
        }
