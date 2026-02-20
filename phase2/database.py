"""
SC Web Application - Phase 2 Database
Stores users with hashed passwords + encrypted messages.
Database file: phase2_users.db
"""

import sqlite3
import hashlib
import os

DB_PATH = os.path.join(os.path.dirname(__file__), "phase2_users.db")


def get_connection():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def hash_password(password: str) -> str:
    """SHA-256 hash of the password."""
    return hashlib.sha256(password.encode()).hexdigest()


def init_db():
    conn = get_connection()
    conn.executescript("""
        CREATE TABLE IF NOT EXISTS users (
            id           INTEGER PRIMARY KEY AUTOINCREMENT,
            username     TEXT    NOT NULL UNIQUE COLLATE NOCASE,
            password_hash TEXT   NOT NULL,
            created_at   DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS messages (
            id               INTEGER PRIMARY KEY AUTOINCREMENT,
            from_user        TEXT    NOT NULL,
            to_user          TEXT    NOT NULL,
            encrypted_content TEXT   NOT NULL,
            iv               TEXT    NOT NULL,
            timestamp        DATETIME DEFAULT CURRENT_TIMESTAMP
        );
    """)
    conn.commit()
    conn.close()
    print("[DB] Phase 2 database initialized → phase2_users.db")


def register_user(username: str, password: str) -> dict:
    try:
        conn = get_connection()
        conn.execute(
            "INSERT INTO users (username, password_hash) VALUES (?, ?)",
            (username.strip(), hash_password(password))
        )
        conn.commit()
        conn.close()
        return {"ok": True}
    except sqlite3.IntegrityError:
        return {"ok": False, "error": f"Username '{username}' already exists."}


def login_user(username: str, password: str) -> dict:
    conn = get_connection()
    row = conn.execute(
        "SELECT id, username FROM users WHERE username = ? COLLATE NOCASE AND password_hash = ?",
        (username.strip(), hash_password(password))
    ).fetchone()
    conn.close()
    if row:
        return {"ok": True, "id": row["id"], "username": row["username"]}
    return {"ok": False, "error": "Invalid username or password."}


def store_message(from_user: str, to_user: str, encrypted_content: str, iv: str) -> dict:
    """Store an encrypted message in the database."""
    conn = get_connection()
    conn.execute(
        "INSERT INTO messages (from_user, to_user, encrypted_content, iv) VALUES (?, ?, ?, ?)",
        (from_user, to_user, encrypted_content, iv)
    )
    conn.commit()
    conn.close()
    return {"ok": True}


def get_messages(user_a: str, user_b: str) -> list:
    """Retrieve encrypted message history between two users."""
    conn = get_connection()
    rows = conn.execute("""
        SELECT from_user, to_user, encrypted_content, iv, timestamp
        FROM messages
        WHERE (from_user = ? AND to_user = ?) OR (from_user = ? AND to_user = ?)
        ORDER BY timestamp ASC
    """, (user_a, user_b, user_b, user_a)).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def username_exists(username: str) -> bool:
    conn = get_connection()
    row = conn.execute(
        "SELECT 1 FROM users WHERE username = ? COLLATE NOCASE", (username.strip(),)
    ).fetchone()
    conn.close()
    return row is not None
