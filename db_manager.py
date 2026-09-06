import sqlite3
import psycopg2
from psycopg2 import pool
import os
import json
from config_loader import config, sys_config
from utils.logger import get_logger

logger = get_logger(__name__)

runtime_password = None

class DatabaseManager:
    def __init__(self):
        self._pg_pool = None
        self._db_mode = os.environ.get("IVS_DB_MODE", config.current.database.get('mode', 'postgres'))
        self._sqlite_path = os.path.join(os.getcwd(), config.current.database.get('path', 'ivs_local.db'))

    def reload_config(self):
        """Resets the connection pools and updates config references based on the active profile."""
        if self._pg_pool:
            try:
                self._pg_pool.closeall()
            except Exception as e:
                logger.error(f"Error closing PG pool during config reload: {e}")
            self._pg_pool = None

        self._db_mode = os.environ.get("IVS_DB_MODE", config.current.database.get('mode', 'postgres'))
        self._sqlite_path = os.path.join(os.getcwd(), config.current.database.get('path', 'ivs_local.db'))
        logger.info(f"DatabaseManager config reloaded. Target mode: {self._db_mode}")

    @property
    def p(self):
        """Returns the appropriate parameter placeholder."""
        return '?' if self._db_mode == 'sqlite' else '%s'

    def get_accessible_pg_dbs(self, password):
        """Returns a list of accessible postgres database names, excluding ones in config."""
        dbs = []
        temp_conn = None
        try:
            temp_conn = psycopg2.connect(
                host=config.current.database.host,
                user=config.current.database.user,
                password=password,
                dbname='postgres'
            )
            temp_conn.autocommit = True
            cur = temp_conn.cursor()
            cur.execute("SELECT datname FROM pg_database WHERE datistemplate = false;")
            dbs = [row[0] for row in cur.fetchall()]
            cur.close()
        except Exception as e:
            logger.error(f"Failed to fetch pg DBs: {e}")
        finally:
            if temp_conn: temp_conn.close()

        # Filter out existing profiles
        existing_pg = set()
        profiles = config.get('profiles', {})
        for p in profiles.values():
            db_cfg = p.get('database', {})
            if db_cfg.get('mode', 'postgres') == 'postgres':
                existing_pg.add(db_cfg.get('name'))

        return [db for db in dbs if db not in existing_pg]

    def get_accessible_sqlite_dbs(self):
        """Returns a list of sqlite files in the current directory, excluding ones in config."""
        dbs = []
        import glob
        for file in glob.glob("*.db") + glob.glob("*.sqlite"):
            dbs.append(file)

        existing_sqlite = set()
        profiles = config.get('profiles', {})
        for p in profiles.values():
            db_cfg = p.get('database', {})
            if db_cfg.get('mode') == 'sqlite':
                existing_sqlite.add(db_cfg.get('path', 'ivs_local.db'))

        return [db for db in dbs if db not in existing_sqlite]

    def _get_pg_config(self):
        global runtime_password
        return {
            "host": config.current.database.get('host', 'localhost'),
            "database": config.current.database.get('name', 'imagevibeseeker'),
            "user": config.current.database.get('user', 'postgres'),
            "password": runtime_password or os.environ.get("IVS_DB_PASS")
        }

    def get_conn(self):
        if self._db_mode == 'sqlite':
            conn = sqlite3.connect(self._sqlite_path, timeout=30.0)
            conn.row_factory = sqlite3.Row
            # Load sqlite-vec extension if available
            try:
                import sqlite_vec
                conn.enable_load_extension(True)
                sqlite_vec.load(conn)
                conn.enable_load_extension(False)
            except Exception as e:
                logger.warning(f"Could not load sqlite-vec: {e}. Vector search will use slow fallback.")
            return conn
        else:
            if not self._pg_pool:
                cfg = self._get_pg_config()
                self._pg_pool = pool.ThreadedConnectionPool(1, 32, **cfg)
            return self._pg_pool.getconn()

    def put_conn(self, conn):
        if self._db_mode == 'sqlite':
            conn.close()
        else:
            if self._pg_pool:
                self._pg_pool.putconn(conn)

    def check_database_exists(self, password):
        """Checks if the PostgreSQL database exists."""
        temp_conn = None
        try:
            temp_conn = psycopg2.connect(
                host=config.current.database.host,
                user=config.current.database.user,
                password=password,
                dbname='postgres'
            )
            temp_conn.autocommit = True
            cur = temp_conn.cursor()
            cur.execute("SELECT 1 FROM pg_database WHERE datname = %s", (config.current.database.name,))
            exists = cur.fetchone() is not None
            cur.close()
            return exists
        except Exception as e:
            logger.error(f"DB Check error: {e}")
            return False
        finally:
            if temp_conn: temp_conn.close()

    def ensure_ready(self, password):
        """Creates DB if missing and initializes schema."""
        global runtime_password
        runtime_password = password

        if self._db_mode == 'sqlite':
            self.init_db()
            return True

        temp_conn = None
        try:
            temp_conn = psycopg2.connect(
                host=config.current.database.host,
                user=config.current.database.user,
                password=password,
                dbname='postgres'
            )
            temp_conn.autocommit = True
            cur = temp_conn.cursor()
            if not self.check_database_exists(password):
                cur.execute(f'CREATE DATABASE "{config.current.database.name}"')
            cur.close()
            self.init_db()
            return True
        except Exception as e:
            logger.error(f"Ensure Ready error: {e}")
            return False
        finally:
            if temp_conn: temp_conn.close()

    def init_db(self):
        conn = self.get_conn()
        try:
            cur = conn.cursor()
            dim = sys_config.get('available_models', {}).get(config.current.clip.get('current_model_label'), {}).get('dimension', 768)

            if self._db_mode == 'sqlite':
                cur.execute("""
                    CREATE TABLE IF NOT EXISTS images (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        file_name TEXT,
                        file_path TEXT UNIQUE,
                        embedding BLOB,
                        min_distance REAL,
                        density REAL,
                        score INTEGER,
                        tags TEXT,
                        sidecar_mtime BIGINT,
                        affected INTEGER DEFAULT 0,
                        predicted_score REAL,
                        avg_dist2scored REAL,
                        nearest_path_1 TEXT, nearest_path_2 TEXT, nearest_path_3 TEXT,
                        nearest_path_4 TEXT, nearest_path_5 TEXT, nearest_path_6 TEXT,
                        nearest_path_7 TEXT, nearest_path_8 TEXT, nearest_path_9 TEXT,
                        nearest_path_10 TEXT
                    )
                """)
                # Auto-migration: check if tags and sidecar_mtime columns exist in SQLite
                cur.execute("PRAGMA table_info(images)")
                columns = [row[1] for row in cur.fetchall()]
                if 'tags' not in columns:
                    logger.info("Auto-migration: Adding missing 'tags' column to SQLite images table.")
                    cur.execute("ALTER TABLE images ADD COLUMN tags TEXT")
                if 'sidecar_mtime' not in columns:
                    logger.info("Auto-migration: Adding missing 'sidecar_mtime' column to SQLite images table.")
                    cur.execute("ALTER TABLE images ADD COLUMN sidecar_mtime BIGINT")
                if 'predicted_score' not in columns:
                    logger.info("Auto-migration: Adding missing 'predicted_score' column to SQLite images table.")
                    cur.execute("ALTER TABLE images ADD COLUMN predicted_score REAL")
                if 'avg_dist2scored' not in columns:
                    logger.info("Auto-migration: Adding missing 'avg_dist2scored' column to SQLite images table.")
                    cur.execute("ALTER TABLE images ADD COLUMN avg_dist2scored REAL")
            else:
                cur.execute("CREATE EXTENSION IF NOT EXISTS vector")
                cur.execute(f"""
                    CREATE TABLE IF NOT EXISTS images (
                        id SERIAL PRIMARY KEY,
                        file_name TEXT,
                        file_path TEXT UNIQUE,
                        embedding vector({dim}),
                        min_distance FLOAT,
                        density FLOAT,
                        score INTEGER,
                        tags TEXT,
                        sidecar_mtime BIGINT,
                        affected INTEGER DEFAULT 0,
                        predicted_score FLOAT,
                        avg_dist2scored FLOAT,
                        nearest_path_1 TEXT, nearest_path_2 TEXT, nearest_path_3 TEXT,
                        nearest_path_4 TEXT, nearest_path_5 TEXT, nearest_path_6 TEXT,
                        nearest_path_7 TEXT, nearest_path_8 TEXT, nearest_path_9 TEXT,
                        nearest_path_10 TEXT
                    )
                """)
                # Auto-migration: check if tags column exists in PostgreSQL
                cur.execute("""
                    SELECT column_name
                    FROM information_schema.columns
                    WHERE table_name = 'images' AND column_name = 'tags'
                """)
                if not cur.fetchone():
                    logger.info("Auto-migration: Adding missing 'tags' column to PostgreSQL images table.")
                    cur.execute("ALTER TABLE images ADD COLUMN tags TEXT")

                # Auto-migration: check if sidecar_mtime column exists in PostgreSQL
                cur.execute("""
                    SELECT column_name
                    FROM information_schema.columns
                    WHERE table_name = 'images' AND column_name = 'sidecar_mtime'
                """)
                if not cur.fetchone():
                    logger.info("Auto-migration: Adding missing 'sidecar_mtime' column to PostgreSQL images table.")
                    cur.execute("ALTER TABLE images ADD COLUMN sidecar_mtime BIGINT")

                # Auto-migration: check if predicted_score column exists in PostgreSQL
                cur.execute("""
                    SELECT column_name
                    FROM information_schema.columns
                    WHERE table_name = 'images' AND column_name = 'predicted_score'
                """)
                if not cur.fetchone():
                    logger.info("Auto-migration: Adding missing 'predicted_score' column to PostgreSQL images table.")
                    cur.execute("ALTER TABLE images ADD COLUMN predicted_score FLOAT")

                # Auto-migration: check if avg_dist2scored column exists in PostgreSQL
                cur.execute("""
                    SELECT column_name
                    FROM information_schema.columns
                    WHERE table_name = 'images' AND column_name = 'avg_dist2scored'
                """)
                if not cur.fetchone():
                    logger.info("Auto-migration: Adding missing 'avg_dist2scored' column to PostgreSQL images table.")
                    cur.execute("ALTER TABLE images ADD COLUMN avg_dist2scored FLOAT")
            conn.commit()
        finally:
            self.put_conn(conn)

    def initialize_schema(self, dimension):
        """Legacy support for database_sync.py"""
        self.init_db()
        return True

db_manager = DatabaseManager()
