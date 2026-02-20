"""
SC Web Application - Phase 1 Database
Stores unique usernames only (no passwords in Phase 1).
Database file: phase1_users.db
"""

import sqlite3
import os

DB_PATH = os.path.join(os.path.dirname(__file__), "phase1_users.db")


def get_connection():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    """Create tables if they don't exist."""
    conn = get_connection()
    conn.execute("""
        CREATE TABLE IF NOT EXISTS users (
            id        INTEGER PRIMARY KEY AUTOINCREMENT,
            username  TEXT    NOT NULL UNIQUE COLLATE NOCASE,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    """)
    conn.commit()
    conn.close()
    print("[DB] Phase 1 database initialized → phase1_users.db")


def register_username(username: str) -> dict:
    """
    Register a new unique username.
    Returns {'ok': True, 'id': int} or {'ok': False, 'error': str}
    """
    try:
        conn = get_connection()
        cursor = conn.execute(
            "INSERT INTO users (username) VALUES (?)", (username.strip(),)
        )
        conn.commit()
        user_id = cursor.lastrowid
        conn.close()
        return {"ok": True, "id": user_id}
    except sqlite3.IntegrityError:
        return {"ok": False, "error": f"Username '{username}' is already taken."}


def username_exists(username: str) -> bool:
    """Check if a username already exists (case-insensitive)."""
    conn = get_connection()
    row = conn.execute(
        "SELECT 1 FROM users WHERE username = ? COLLATE NOCASE", (username.strip(),)
    ).fetchone()
    conn.close()
    return row is not None


def get_all_users() -> list:
    """Return all registered usernames."""
    conn = get_connection()
    rows = conn.execute("SELECT id, username, created_at FROM users ORDER BY username").fetchall()
    conn.close()
    return [dict(r) for r in rows]


if __name__ == "__main__":
    init_db()
    print(register_username("alice"))
    print(register_username("bob"))
    print(register_username("alice"))   # Should fail
    print(get_all_users())
